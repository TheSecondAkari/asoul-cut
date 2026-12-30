//! 私有 argv 执行器，仅媒体模块可用。取消时先杀整棵树，再 wait、排空输出和返回。
use crate::{
    error::{NativeError, Result},
    jobs::Job,
};
use serde::Serialize;
use std::{path::Path, process::Stdio, sync::Arc, time::Duration};
use tokio::{
    io::{AsyncRead, AsyncReadExt},
    process::Command,
};

#[cfg(windows)]
mod windows_tree;

#[derive(Clone, Serialize)]
pub struct Output {
    stream: &'static str,
    data: String,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessResult {
    pub exit_code: i32,
    pub stdout: String,
    pub stderr: String,
}

const OUTPUT_LIMIT: usize = 64 * 1024;

/// 失败信息只保留 argv 前缀，避免异常情况下整条命令行过长。
fn summarize(args: &[String]) -> String {
    const LIMIT: usize = 200;
    let text = args.join(" ");
    if text.chars().count() <= LIMIT {
        text
    } else {
        format!("{}…", text.chars().take(LIMIT).collect::<String>())
    }
}
pub type OnOutput = Arc<dyn Fn(Output) + Send + Sync>;

async fn read_output(
    mut reader: impl AsyncRead + Unpin,
    on_output: OnOutput,
    stream: &'static str,
) -> std::io::Result<String> {
    let mut retained = Vec::new();
    let mut buffer = [0; 4096];
    loop {
        let bytes = reader.read(&mut buffer).await?;
        if bytes == 0 {
            break;
        }
        let remaining = OUTPUT_LIMIT.saturating_sub(retained.len());
        // 错误输出只保留有界前缀；持续排空管道，防止子进程因 pipe 填满挂住。
        if remaining > 0 {
            let part = &buffer[..bytes.min(remaining)];
            retained.extend_from_slice(part);
            on_output(Output {
                stream,
                data: String::from_utf8_lossy(part).into_owned(),
            });
        }
    }
    Ok(String::from_utf8_lossy(&retained).into_owned())
}

#[cfg(unix)]
struct ProcessTree(i32);
#[cfg(unix)]
impl Drop for ProcessTree {
    fn drop(&mut self) {
        unsafe {
            libc::kill(-self.0, libc::SIGKILL);
        }
    }
}

pub(crate) async fn run(
    job: &Job,
    executable: &Path,
    cwd: &Path,
    args: &[String],
    on_output: OnOutput,
) -> Result<ProcessResult> {
    job.check()?;
    let mut command = Command::new(executable);
    command
        .args(args)
        .current_dir(cwd)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    #[cfg(unix)]
    command.process_group(0);
    #[cfg(windows)]
    command.creation_flags(0x00000004 | 0x08000000); // CREATE_SUSPENDED | CREATE_NO_WINDOW
    // 启动失败（如可执行文件丢失的 os error 2）必须带路径，否则日志只剩系统文案。
    let mut child = command.spawn().map_err(|error| {
        NativeError::new(
            "PROCESS_ERROR",
            format!(
                "无法启动媒体进程 {} 参数[{}]：{error}",
                executable.display(),
                summarize(args)
            ),
        )
    })?;
    let pid = child
        .id()
        .ok_or_else(|| NativeError::new("PROCESS_ERROR", "无法取得媒体进程 ID"))?;
    #[cfg(unix)]
    let tree = ProcessTree(pid as i32);
    #[cfg(windows)]
    let tree = match windows_tree::ProcessTree::attach_and_resume(pid) {
        Ok(tree) => tree,
        Err(error) => {
            let _ = child.kill().await;
            let _ = child.wait().await;
            return Err(error);
        }
    };
    let stdout = tokio::spawn(read_output(
        child.stdout.take().unwrap(),
        on_output.clone(),
        "stdout",
    ));
    let stderr = tokio::spawn(read_output(
        child.stderr.take().unwrap(),
        on_output,
        "stderr",
    ));
    let inspecting = args.iter().any(|arg| {
        matches!(
            arg.as_str(),
            "-version" | "-demuxers" | "-muxers" | "-encoders"
        )
    });
    let mut timed_out = false;
    let status = tokio::select! {
        _ = tokio::time::sleep(Duration::from_secs(15)), if inspecting => {
            timed_out = true;
            drop(tree);
            let _ = child.kill().await;
            child.wait().await
        },
        _ = job.cancelled() => {
            drop(tree);
            let _ = child.kill().await;
            child.wait().await
        },
        status = child.wait() => { drop(tree); status },
    };
    // 关闭树后读取器才一定到 EOF；取消返回也等待它们退出，不遗留后台输出任务。
    let stdout = stdout
        .await
        .map_err(|e| NativeError::new("PROCESS_ERROR", e.to_string()))??;
    let stderr = stderr
        .await
        .map_err(|e| NativeError::new("PROCESS_ERROR", e.to_string()))??;
    job.check()?;
    if timed_out {
        return Err(NativeError::new("TOOL_INCOMPATIBLE", "FFmpeg 能力检查超时"));
    }
    Ok(ProcessResult {
        exit_code: status?.code().unwrap_or(-1),
        stdout,
        stderr,
    })
}
