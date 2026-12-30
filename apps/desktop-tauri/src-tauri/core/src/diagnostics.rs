//! 诊断日志：任务生命周期、前端异常与原生崩溃的本地留痕。
//! 日志只写应用私有目录（不经文件 IPC），追加写跨重启保留，按大小轮转；
//! 报告用于导出，内容仅含排查所需字段，不写 Cookie、Authorization 或签名 URL。
use crate::{
    error::Result,
    files::paths::{self, Paths},
};
use chrono::Local;
use std::{
    fs::{self, OpenOptions},
    io::Write,
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard},
    time::{Duration, Instant},
};

/// 单文件上限；轮转后最多保留 KEEP_FILES 份（总量约 3 MiB）。
const MAX_BYTES: u64 = 1024 * 1024;
const KEEP_FILES: usize = 3;
const CURRENT: &str = "desktop.log";
/// 全局限流：每分钟最多写入行数（原生与前端共用）。
const MAX_LINES_PER_MINUTE: usize = 120;
const MAX_LINE_CHARS: usize = 800;
/// 相同内容在该时间窗内只保留一条。
const DEDUPE_WINDOW: Duration = Duration::from_secs(10);

pub struct Diagnostics {
    directory: PathBuf,
    window: Mutex<Window>,
}

struct Window {
    minute: i64,
    lines: usize,
    /// 上一次写入的内容键（不含时间），用于短时间内的重复刷屏抑制。
    last: Option<(String, Instant)>,
}

/// 中毒锁仍继续写：诊断自身不能被一次 panic 永久关闭。
fn lock<T>(value: &Mutex<T>) -> MutexGuard<'_, T> {
    value
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

impl Diagnostics {
    pub fn initialize(paths: &Paths) -> Result<Self> {
        let directory = paths.private.join("logs");
        fs::create_dir_all(&directory)?;
        paths::restrict(&directory, true)?;
        Ok(Self {
            directory,
            window: Mutex::new(Window {
                minute: -1,
                lines: 0,
                last: None,
            }),
        })
    }

    pub fn directory(&self) -> String {
        paths::display(&self.directory)
    }

    pub fn write(
        &self,
        level: &str,
        event: &str,
        task: Option<&str>,
        stage: Option<&str>,
        code: Option<&str>,
        message: Option<&str>,
    ) {
        let mut window = lock(&self.window);
        let now = Local::now();
        let minute = now.timestamp() / 60;
        if window.minute != minute {
            window.minute = minute;
            window.lines = 0;
        }
        if window.lines >= MAX_LINES_PER_MINUTE {
            return;
        }
        let key = format!(
            "{level}\u{1}{event}\u{1}{}\u{1}{}\u{1}{}\u{1}{}",
            task.unwrap_or_default(),
            stage.unwrap_or_default(),
            code.unwrap_or_default(),
            message.unwrap_or_default()
        );
        if let Some((last, at)) = &window.last {
            if last == &key && at.elapsed() < DEDUPE_WINDOW {
                return;
            }
        }
        window.lines += 1;
        window.last = Some((key, Instant::now()));
        let line = render(now, level, event, task, stage, code, message);
        // 诊断日志失败不能影响业务链路；磁盘满/权限变化时静默跳过。
        let _ = append(&self.directory, line.as_bytes());
    }

    /// 导出报告：概要信息 + 由旧到新的全部保留日志。
    /// `version` 由调用方传入，core 自身版本与桌面应用版本不同。
    pub fn report(&self, version: &str, ffmpeg: &str) -> String {
        let now = Local::now();
        let mut report = String::new();
        report.push_str("A-SOUL Cut 诊断日志\n");
        report.push_str(&format!("导出时间：{}\n", now.format("%Y-%m-%d %H:%M:%S %:z")));
        report.push_str(&format!("应用版本：v{version}\n"));
        report.push_str(&format!(
            "系统：{} {}\n",
            std::env::consts::OS,
            std::env::consts::ARCH
        ));
        report.push_str(&format!("日志目录：{}\n", self.directory()));
        report.push_str(&format!("FFmpeg：{ffmpeg}\n"));
        report.push_str("说明：仅记录任务阶段、错误码/消息与本地路径，不含账号凭据。\n");
        for name in retained_files() {
            let Ok(bytes) = fs::read(self.directory.join(&name)) else {
                continue;
            };
            if bytes.is_empty() {
                continue;
            }
            report.push_str(&format!("\n===== {name} =====\n"));
            report.push_str(&String::from_utf8_lossy(&bytes));
            if !report.ends_with('\n') {
                report.push('\n');
            }
        }
        report
    }

    /// 导出建议文件名；GUI 另存为与 CLI 默认输出共用。
    pub fn default_file_name() -> String {
        format!(
            "asoul-cut-diagnostics-{}.txt",
            Local::now().format("%Y%m%d-%H%M%S")
        )
    }
}

/// 由旧到新的日志文件名：归档最旧在前，当前日志最后。
fn retained_files() -> Vec<String> {
    (1..KEEP_FILES)
        .rev()
        .map(|index| format!("desktop.{index}.log"))
        .chain(std::iter::once(CURRENT.to_owned()))
        .collect()
}

fn render(
    now: chrono::DateTime<Local>,
    level: &str,
    event: &str,
    task: Option<&str>,
    stage: Option<&str>,
    code: Option<&str>,
    message: Option<&str>,
) -> String {
    let mut line = format!(
        "{} {} {}",
        now.format("%Y-%m-%d %H:%M:%S %:z"),
        clean(level, 8),
        clean(event, 64)
    );
    for (key, value) in [
        ("task", task),
        ("stage", stage),
        ("code", code),
        ("msg", message),
    ] {
        let Some(value) = value.map(|value| clean(value, MAX_LINE_CHARS)) else {
            continue;
        };
        if value.is_empty() {
            continue;
        }
        line.push(' ');
        line.push_str(key);
        line.push('=');
        line.push_str(&value);
    }
    truncate(line, MAX_LINE_CHARS)
}

/// 去控制符与换行、去掉 URL 查询串，避免把签名参数写进日志。
fn clean(value: &str, limit: usize) -> String {
    let text: String = value
        .chars()
        .map(|character| if character.is_control() { ' ' } else { character })
        .collect();
    let scrubbed = text
        .split_whitespace()
        .map(|token| match token.find('?') {
            Some(index) if token.contains("://") => &token[..index],
            _ => token,
        })
        .collect::<Vec<_>>()
        .join(" ");
    truncate(scrubbed, limit)
}

fn truncate(value: String, limit: usize) -> String {
    if value.chars().count() <= limit {
        return value;
    }
    let mut result: String = value.chars().take(limit).collect();
    result.push('…');
    result
}

fn append(directory: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let path = directory.join(CURRENT);
    let size = fs::metadata(&path).map(|meta| meta.len()).unwrap_or(0);
    if size > 0 && size + bytes.len() as u64 + 1 > MAX_BYTES {
        rotate(directory)?;
    }
    let mut file = OpenOptions::new().create(true).append(true).open(&path)?;
    file.write_all(bytes)?;
    file.write_all(b"\n")
}

/// desktop.log → desktop.1.log → desktop.2.log，最旧一份丢弃。
fn rotate(directory: &Path) -> std::io::Result<()> {
    let archive = |index: usize| directory.join(format!("desktop.{index}.log"));
    let _ = fs::remove_file(archive(KEEP_FILES - 1));
    for index in (1..KEEP_FILES - 1).rev() {
        let from = archive(index);
        if from.exists() {
            fs::rename(&from, archive(index + 1))?;
        }
    }
    let current = directory.join(CURRENT);
    if current.exists() {
        fs::rename(&current, archive(1))?;
    }
    Ok(())
}
