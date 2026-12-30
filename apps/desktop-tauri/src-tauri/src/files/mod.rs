//! 小文件与目录能力；媒体大文件由共享内核处理，私有 KV 与授权不经通用文件 IPC 暴露。
pub mod atomic;
pub mod paths;
use crate::error::{NativeError, Result};
use paths::Paths;
use serde::Serialize;
use std::{fs, io::Read, path::PathBuf, time::Duration};
use tauri::State;

const IPC_BYTES_LIMIT: usize = 16 * 1024 * 1024;

fn bounded_read(path: PathBuf) -> Result<Vec<u8>> {
    let file = fs::File::open(path)?;
    let mut bytes = Vec::new();
    file.take((IPC_BYTES_LIMIT + 1) as u64)
        .read_to_end(&mut bytes)?;
    check_size(bytes.len())?;
    Ok(bytes)
}
fn check_size(size: usize) -> Result<()> {
    if size > IPC_BYTES_LIMIT {
        Err(NativeError::new(
            "TOO_LARGE",
            "文件超过 IPC 大小限制，请使用原生流式接口",
        ))
    } else {
        Ok(())
    }
}

#[tauri::command]
pub fn known_directory(kind: String, paths: State<'_, Paths>) -> Result<String> {
    let path = match kind.as_str() {
        "temp" => &paths.temp,
        "cache" => &paths.cache,
        "appdata" => &paths.data,
        "downloads" => &paths.downloads,
        _ => return Err(NativeError::new("INVALID_PATH", "未知目录类型")),
    };
    fs::create_dir_all(paths.check(path)?)?;
    Ok(paths::display(path))
}

#[tauri::command]
pub fn join_path(parts: Vec<String>) -> Result<String> {
    if parts.is_empty() || parts.len() > 64 {
        return Err(NativeError::new("INVALID_PATH", "路径段无效"));
    }
    // 拼接只计算文本，不授予访问权；实际 IO 仍必须 paths.check。
    Ok(parts
        .iter()
        .collect::<PathBuf>()
        .to_string_lossy()
        .into_owned())
}
#[tauri::command]
pub fn parent_directory(path: String) -> Result<String> {
    PathBuf::from(path)
        .parent()
        .map(|p| p.to_string_lossy().into_owned())
        .ok_or_else(|| NativeError::new("INVALID_PATH", "路径没有父目录"))
}
#[tauri::command]
pub fn create_directory(path: String, paths: State<'_, Paths>) -> Result<()> {
    let path = paths.check(path)?;
    fs::create_dir_all(&path)?;
    Ok(())
}
#[tauri::command]
pub fn read_text_file(path: String, paths: State<'_, Paths>) -> Result<String> {
    String::from_utf8(bounded_read(paths.check(path)?)?)
        .map_err(|_| NativeError::new("INVALID_TEXT", "文件不是 UTF-8 文本"))
}
#[tauri::command]
pub fn read_binary_file(path: String, paths: State<'_, Paths>) -> Result<Vec<u8>> {
    bounded_read(paths.check(path)?)
}
#[tauri::command]
pub fn write_text_file(path: String, content: String, paths: State<'_, Paths>) -> Result<()> {
    check_size(content.len())?;
    atomic::write(&paths.mutable(path)?, content.as_bytes())
}
#[tauri::command]
pub fn write_binary_file(path: String, content: Vec<u8>, paths: State<'_, Paths>) -> Result<()> {
    check_size(content.len())?;
    atomic::write(&paths.mutable(path)?, &content)
}
#[tauri::command]
pub fn path_exists(path: String, paths: State<'_, Paths>) -> Result<bool> {
    Ok(paths.check(path)?.try_exists()?)
}
#[tauri::command]
pub fn file_size(path: String, paths: State<'_, Paths>) -> Result<u64> {
    Ok(fs::metadata(paths.check(path)?)?.len())
}
#[tauri::command]
pub fn move_file(source: String, destination: String, paths: State<'_, Paths>) -> Result<()> {
    atomic::rename(&paths.mutable(source)?, &paths.mutable(destination)?, false)
}

#[tauri::command]
pub async fn remove_path(path: String, paths: State<'_, Paths>) -> Result<()> {
    let path = paths.mutable(path)?;
    // 短重试只为释放中的句柄；不从前端接受无限重试或任意等待配置。
    for delay in [0, 200, 500, 1000] {
        if delay > 0 {
            tokio::time::sleep(Duration::from_millis(delay)).await;
        }
        let result = match tokio::fs::symlink_metadata(&path).await {
            Ok(meta) if meta.is_dir() => tokio::fs::remove_dir_all(&path).await,
            Ok(_) => tokio::fs::remove_file(&path).await,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(error) => Err(error),
        };
        match result {
            Ok(()) => return Ok(()),
            Err(error) if delay == 1000 => return Err(error.into()),
            Err(_) => {}
        }
    }
    unreachable!()
}
#[tauri::command]
pub fn restrict_path(path: String, directory: bool, paths: State<'_, Paths>) -> Result<()> {
    paths::restrict(&paths.check(path)?, directory)
}

#[derive(Serialize)]
pub struct DirectoryEntry {
    name: String,
    #[serde(rename = "type")]
    kind: &'static str,
}
#[tauri::command]
pub fn read_directory(path: String, paths: State<'_, Paths>) -> Result<Vec<DirectoryEntry>> {
    let mut entries = Vec::new();
    for entry in fs::read_dir(paths.check(path)?)? {
        let entry = entry?;
        if entries.len() >= 100_000 {
            return Err(NativeError::new("TOO_LARGE", "目录条目过多"));
        }
        // 隐藏越权链接；排序按现有 zh-CN 规则交由 TS 执行。
        if paths.check(entry.path()).is_err() {
            continue;
        }
        entries.push(DirectoryEntry {
            name: entry.file_name().to_string_lossy().into_owned(),
            kind: if entry.path().is_dir() {
                "DIRECTORY"
            } else {
                "FILE"
            },
        });
    }
    Ok(entries)
}

#[tauri::command]
pub async fn select_directory(paths: State<'_, Paths>) -> Result<Option<String>> {
    let selected = rfd::AsyncFileDialog::new()
        .set_title("选择目录")
        .pick_folder()
        .await;
    selected
        .map(|file| paths.grant(file.path()).map(|path| paths::display(&path)))
        .transpose()
}

/// 系统“另存为”直接写入文本：目标由用户在选择器指定，写入不再经前端文件 IPC。
/// 仅供界面导出配置使用，返回实际路径；用户取消返回 None。
#[tauri::command]
pub async fn save_text_file(file_name: String, content: String) -> Result<Option<String>> {
    check_size(content.len())?;
    if file_name.is_empty()
        || file_name.len() > 120
        || file_name.contains(['/', '\\', '\0'])
        || file_name == "."
        || file_name == ".."
    {
        return Err(NativeError::new("INVALID_FILENAME", "文件名不合法"));
    }
    let selected = rfd::AsyncFileDialog::new()
        .set_title("保存文件")
        .set_file_name(&file_name)
        .add_filter("JSON", &["json"])
        .save_file()
        .await;
    let Some(file) = selected else {
        return Ok(None);
    };
    let path = file.path().to_path_buf();
    atomic::write(&path, content.as_bytes())?;
    Ok(Some(paths::display(&path)))
}
