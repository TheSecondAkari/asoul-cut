//! 仅适配 Tauri 预约命令；取消与 RAII 生命周期在共享内核。
use crate::error::Result;
pub use asoul_cut_core::jobs::Jobs;
use tauri::State;

#[tauri::command]
pub fn reserve_job(jobs: State<'_, Jobs>) -> Result<String> {
    jobs.reserve()
}
#[tauri::command]
pub fn cancel_job(id: String, jobs: State<'_, Jobs>) {
    jobs.cancel(&id)
}
#[tauri::command]
pub fn release_job(id: String, jobs: State<'_, Jobs>) {
    jobs.release(&id)
}
