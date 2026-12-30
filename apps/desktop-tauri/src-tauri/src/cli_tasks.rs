//! GUI 只读 CLI 卡片与受控删除；写入/锁管理仅原生 CLI 直接调用内核。
use crate::{
    error::{NativeError, Result},
    files::paths::{display, Paths},
};
use asoul_cut_core::cli_tasks as core;
pub use asoul_cut_core::cli_tasks::{CliTaskCounts, CliTaskDeleteResult, CliTaskPage};
use tauri::State;

#[tauri::command]
pub fn cli_task_read(id: String, paths: State<'_, Paths>) -> Result<String> {
    core::cli_task_snapshot(id, &paths)
}
#[tauri::command]
pub fn cli_task_list(
    status: Option<String>,
    page: Option<u32>,
    limit: Option<u32>,
    paths: State<'_, Paths>,
) -> Result<CliTaskPage> {
    core::cli_task_list(status, page, limit, &paths)
}
#[tauri::command]
pub fn cli_task_counts(paths: State<'_, Paths>) -> Result<CliTaskCounts> {
    core::cli_task_counts(&paths)
}
#[tauri::command]
pub async fn cli_task_delete(
    id: String,
    include_output: Option<bool>,
    paths: State<'_, Paths>,
) -> Result<CliTaskDeleteResult> {
    core::cli_task_delete(id, include_output, &paths).await
}
#[tauri::command]
pub async fn cli_task_reveal_directory(id: String, paths: State<'_, Paths>) -> Result<()> {
    let shown = display(&core::cli_task_output_directory(id, &paths)?);
    tauri::async_runtime::spawn_blocking(move || crate::shell::open(&shown))
        .await
        .map_err(|_| NativeError::new("OPEN_FAILED", "打开目录失败"))?
}
