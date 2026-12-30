//! GUI 诊断适配：IPC 上报、panic hook 与系统“另存为”。
//! 日志格式、轮转与报告由 core 统一实现，CLI 复用同一份数据。
use crate::{
    error::Result,
    files::paths::{self, Paths},
};
pub use asoul_cut_core::diagnostics::Diagnostics;
use serde::Deserialize;
use std::sync::Arc;

/// 单次 IPC 最多接收的行数，防止前端异常风暴瞬间刷盘。
const MAX_ENTRIES: usize = 20;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub level: String,
    pub event: String,
    #[serde(default)]
    pub task_id: Option<String>,
    #[serde(default)]
    pub stage: Option<String>,
    #[serde(default)]
    pub code: Option<String>,
    #[serde(default)]
    pub message: Option<String>,
}

pub fn initialize(paths: &Paths) -> Result<Arc<Diagnostics>> {
    Ok(Arc::new(Diagnostics::initialize(paths)?))
}

/// 原生崩溃也留痕；保留上一次 hook 的默认输出。
pub fn install_panic_hook(diagnostics: Arc<Diagnostics>) {
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let location = info
            .location()
            .map(|value| format!("{}:{}:{}", value.file(), value.line(), value.column()))
            .unwrap_or_else(|| "unknown".to_owned());
        diagnostics.write(
            "ERROR",
            "native.panic",
            None,
            None,
            None,
            Some(&format!("{location} {info}")),
        );
        previous(info);
    }));
}

/// 前端批量上报；诊断日志失败不回传错误，避免影响界面主链路。
#[tauri::command]
pub fn append_diagnostics(entries: Vec<Entry>, diagnostics: tauri::State<'_, Arc<Diagnostics>>) {
    for entry in entries.iter().take(MAX_ENTRIES) {
        diagnostics.write(
            &entry.level,
            &entry.event,
            entry.task_id.as_deref(),
            entry.stage.as_deref(),
            entry.code.as_deref(),
            entry.message.as_deref(),
        );
    }
}

#[tauri::command]
pub async fn export_diagnostics(
    app: tauri::AppHandle,
    diagnostics: tauri::State<'_, Arc<Diagnostics>>,
) -> Result<Option<String>> {
    let ffmpeg = match crate::media::tools::environment(&app) {
        Ok(tools) => format!("随包（{}）", paths::display(&tools.bundled_directory)),
        Err(error) => format!("随包（路径解析失败：{}）", error.message),
    };
    let report = diagnostics.report(env!("CARGO_PKG_VERSION"), &ffmpeg);
    let selected = rfd::AsyncFileDialog::new()
        .set_title("保存诊断日志")
        .set_file_name(Diagnostics::default_file_name())
        .add_filter("文本文件", &["txt"])
        .save_file()
        .await;
    let Some(file) = selected else {
        return Ok(None);
    };
    let path = file.path().to_path_buf();
    crate::files::atomic::write(&path, report.as_bytes())?;
    Ok(Some(paths::display(&path)))
}
