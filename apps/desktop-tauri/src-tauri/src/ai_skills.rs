//! Skill 版本信息与导出 IPC；模板内嵌于共享内核，不管理外部 Agent 的安装目录。
use crate::error::Result;
use crate::shell_path;
use asoul_cut_core::{files::paths, skills};
use serde::Serialize;
use tauri::AppHandle;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillsStatus {
    version: String,
    cli_path: String,
}

#[tauri::command]
pub fn ai_skills_status(app: AppHandle) -> Result<SkillsStatus> {
    Ok(SkillsStatus {
        version: app.package_info().version.to_string(),
        // 固定到当前应用的 CLI，避免 PATH 中另一版本的同名命令造成版本漂移。
        cli_path: paths::display(&shell_path::cli_launcher_path()?),
    })
}

/// 与 CLI 共用 ZIP 字节生成；文件写入仍由授权文件 IPC 完成。
#[tauri::command]
pub fn ai_skills_export_package(app: AppHandle) -> Result<Vec<u8>> {
    let status = ai_skills_status(app)?;
    skills::archive(&status.version, &status.cli_path)
}
