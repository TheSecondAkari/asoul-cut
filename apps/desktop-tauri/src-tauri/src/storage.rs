//! 私有 KV 的 Tauri 适配。
use crate::{error::Result, files::paths::Paths};
use tauri::State;
#[tauri::command]
pub fn read_stored_data(key: String, paths: State<'_, Paths>) -> Result<Option<String>> {
    asoul_cut_core::storage::read_stored_data(key, &paths)
}
#[tauri::command]
pub fn write_stored_data(key: String, value: String, paths: State<'_, Paths>) -> Result<()> {
    asoul_cut_core::storage::write_stored_data(key, value, &paths)
}
