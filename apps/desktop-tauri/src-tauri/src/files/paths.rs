//! Tauri 只定位系统目录，共享内核负责授权与持久化。
use crate::error::{NativeError, Result};
pub use asoul_cut_core::files::paths::{display, restrict, Paths};
use tauri::Manager;

pub fn initialize(app: &tauri::AppHandle) -> Result<Paths> {
    let map = |error: tauri::Error| NativeError::new("PATH_ERROR", error.to_string());
    Paths::initialize(
        app.path().app_data_dir().map_err(map)?,
        app.path().app_cache_dir().map_err(map)?,
        app.path().download_dir().map_err(map)?,
        crate::runtime::app_root().map_err(|e| NativeError::new("PATH_ERROR", e))?,
    )
}
