//! 只打开 HTTPS 网页，或经调用方校验的目录（open_directory 要求授权根内；
//! cli_task_reveal_directory 要求目录由 CLI 卡片记录溯源）；
//! 不提供 shell、任意协议或可执行文件入口。
//! 下载页和 BV 链接由各自业务入口进一步校验；更新说明保持现版任意 HTTPS 页面语义。
use crate::{
    error::{NativeError, Result},
    files::paths::Paths,
};
use tauri::State;

/// 调系统 Shell 展示目标（HTTPS 网页或已校验目录），不向调用方回读任何内容。
/// CLI 卡片目录的溯源展示（cli_tasks::cli_task_reveal_directory）也复用此入口。
pub(crate) fn open(target: &str) -> Result<()> {
    #[cfg(target_os = "macos")]
    {
        let status = std::process::Command::new("/usr/bin/open")
            .arg("--")
            .arg(target)
            .status()?;
        if !status.success() {
            return Err(NativeError::new("OPEN_FAILED", "无法打开目标"));
        }
        Ok(())
    }
    #[cfg(windows)]
    {
        use windows::{
            core::PCWSTR,
            Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL},
        };
        let operation: Vec<u16> = "open".encode_utf16().chain(Some(0)).collect();
        let target: Vec<u16> = target.encode_utf16().chain(Some(0)).collect();
        let result = unsafe {
            ShellExecuteW(
                None,
                PCWSTR(operation.as_ptr()),
                PCWSTR(target.as_ptr()),
                None,
                None,
                SW_SHOWNORMAL,
            )
        };
        if result.0 as isize <= 32 {
            return Err(NativeError::new("OPEN_FAILED", "无法打开目标"));
        }
        Ok(())
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = target;
        Err(NativeError::new("UNSUPPORTED_OS", "不支持当前平台"))
    }
}

#[tauri::command]
pub async fn open_external_url(url: String) -> Result<()> {
    let target =
        url::Url::parse(&url).map_err(|_| NativeError::new("INVALID_URL", "链接不合法"))?;
    if target.scheme() != "https"
        || !target.username().is_empty()
        || target.password().is_some()
        || target.port().is_some_and(|port| port != 443)
        || target.host_str().is_none()
    {
        return Err(NativeError::new("INVALID_URL", "此链接不在允许范围内"));
    }
    tauri::async_runtime::spawn_blocking(move || open(target.as_str()))
        .await
        .map_err(|_| NativeError::new("OPEN_FAILED", "打开链接失败"))?
}

#[tauri::command]
pub async fn open_directory(path: String, paths: State<'_, Paths>) -> Result<()> {
    let path = paths.check(path)?;
    if !path.is_dir() {
        return Err(NativeError::new("INVALID_PATH", "目标不是目录"));
    }
    tauri::async_runtime::spawn_blocking(move || open(&crate::files::paths::display(&path)))
        .await
        .map_err(|_| NativeError::new("OPEN_FAILED", "打开目录失败"))?
}
