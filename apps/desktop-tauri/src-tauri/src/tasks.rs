//! GUI 快照与队列的窄适配；记录契约、恢复与状态规则在共享内核。
use crate::{error::Result, files::paths::Paths};
use asoul_cut_core::tasks::{gui, Restored};
use serde_json::Value;
use tauri::State;

#[tauri::command]
pub fn pick_companion_subtitle(
    subtitles: Vec<asoul_cut_core::algorithms::subtitle_choice::Candidate>,
    preference: String,
) -> Option<String> {
    asoul_cut_core::algorithms::subtitle_choice::pick(&subtitles, &preference)
}
#[tauri::command]
pub fn default_workspace_info(
    paths: State<'_, Paths>,
) -> Result<asoul_cut_core::tasks::workspace::DefaultInfo> {
    let root =
        crate::runtime::app_root().map_err(|e| crate::error::NativeError::new("PATH_ERROR", e))?;
    asoul_cut_core::tasks::workspace::default_info(&paths, &root)
}
#[tauri::command]
pub fn task_workspace_root(custom: Option<String>, paths: State<'_, Paths>) -> Result<String> {
    let root =
        crate::runtime::app_root().map_err(|e| crate::error::NativeError::new("PATH_ERROR", e))?;
    Ok(crate::files::paths::display(
        &asoul_cut_core::tasks::workspace::root(&paths, &root, custom.as_deref())?,
    ))
}
#[tauri::command]
pub fn structural_portable_root() -> Result<Option<String>> {
    let root =
        crate::runtime::app_root().map_err(|e| crate::error::NativeError::new("PATH_ERROR", e))?;
    Ok(asoul_cut_core::tasks::workspace::structural(&root))
}
#[tauri::command]
pub fn prepare_task_directory(
    workspace_root: String,
    task_id: String,
    paths: State<'_, Paths>,
) -> Result<String> {
    asoul_cut_core::tasks::workspace::prepare(
        &paths,
        std::path::Path::new(&workspace_root),
        &task_id,
    )
}

#[tauri::command]
pub fn create_download_task(input: Restored, workspace_root: String) -> Result<Value> {
    gui::create(input, workspace_root)
}
#[tauri::command]
pub fn load_download_history(paths: State<'_, Paths>) -> Result<gui::History> {
    gui::load(&paths)
}
#[tauri::command]
pub fn save_download_history(
    tasks: Vec<Value>,
    drafts: Vec<Value>,
    paths: State<'_, Paths>,
) -> Result<()> {
    gui::save(&paths, tasks, drafts)
}
#[tauri::command]
pub fn next_download_task(tasks: Vec<gui::QueueItem>, excluded: Vec<String>) -> Option<String> {
    gui::next(&tasks, &excluded)
}
#[tauri::command]
pub fn transition_download_task(input: gui::Action) -> Result<Value> {
    gui::transition(input)
}
#[tauri::command]
pub fn validate_task_withdrawal(task: Value, drafts: Vec<Value>) -> Result<()> {
    gui::withdraw(task, drafts)
}

#[tauri::command]
pub async fn remove_task_artifacts(
    workspace_root: String,
    task_id: String,
    paths: State<'_, Paths>,
) -> Result<()> {
    asoul_cut_core::export::remove_artifacts(
        &paths,
        std::path::Path::new(&workspace_root),
        &task_id,
    )
    .await
}
