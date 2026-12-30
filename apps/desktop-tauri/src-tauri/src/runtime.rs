//! 只返回非敏感运行时信息；app_root 不构成文件访问授权。
use serde::Serialize;
use std::path::PathBuf;

pub fn app_root() -> Result<PathBuf, String> {
    let source = if cfg!(debug_assertions) {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
    } else {
        std::env::current_exe().map_err(|e| e.to_string())?
    };
    source
        .parent()
        .map(ToOwned::to_owned)
        .ok_or("missing application directory".into())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeInfo {
    os: &'static str,
    arch: &'static str,
    version: String,
    app_root: String,
    frame: &'static str,
}

#[tauri::command]
pub fn get_runtime_info(app: tauri::AppHandle) -> Result<RuntimeInfo, String> {
    Ok(RuntimeInfo {
        os: if cfg!(windows) { "Windows" } else { "Darwin" },
        arch: std::env::consts::ARCH,
        version: app.package_info().version.to_string(),
        app_root: app_root()?.to_string_lossy().into_owned(),
        frame: crate::window::frame(),
    })
}
