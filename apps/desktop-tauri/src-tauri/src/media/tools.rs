//! Tauri 仅定位随包资源并提供编入的信任根，系统来源仅原生 CLI 可选择。
use crate::error::{NativeError, Result};
use asoul_cut_core::media::tools::ToolEnvironment;
use std::path::PathBuf;
use tauri::Manager;

pub fn environment(app: &tauri::AppHandle) -> Result<ToolEnvironment> {
    let triple = if cfg!(windows) {
        "win32-x64"
    } else {
        "darwin-universal"
    };
    let filename = if cfg!(windows) {
        "ffmpeg.exe"
    } else {
        "ffmpeg"
    };
    let manifest: serde_json::Value =
        serde_json::from_str(include_str!("../../../ffmpeg-manifest.json"))?;
    Ok(ToolEnvironment {
        bundled_directory: if cfg!(debug_assertions) {
            PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .join("../../../vendor/ffmpeg")
                .join(triple)
        } else {
            app.path()
                .resource_dir()
                .map_err(|e| NativeError::new("TOOL_MISSING", e.to_string()))?
                .join("tools/ffmpeg")
        },
        bundled_sha256: if cfg!(debug_assertions) {
            manifest[triple][filename].as_str().unwrap_or("").into()
        } else {
            env!("ASOUL_FFMPEG_SHA256").into()
        },
        development_probe_sha256: cfg!(debug_assertions).then(|| {
            manifest[triple][if cfg!(windows) {
                "ffprobe.exe"
            } else {
                "ffprobe"
            }]
            .as_str()
            .unwrap_or("")
            .to_owned()
        }),
        development_tools: cfg!(debug_assertions)
            .then(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.tmp/native-tools")),
    })
}
