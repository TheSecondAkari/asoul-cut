//! 预检空间峰值；保留文件与最多四路 1 GiB .tail 同时存在。
use crate::error::{NativeError, Result};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Scope {
    Full,
    Clip,
}
#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum OutputKind {
    Video,
    Audio,
    Subtitle,
    Danmaku,
}
impl OutputKind {
    pub fn is_media(self) -> bool {
        matches!(self, Self::Video | Self::Audio)
    }
}
#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Extension {
    Mp4,
    M4a,
    Flac,
    Srt,
    Xml,
}
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpaceInput {
    pub scope: Scope,
    pub output_kind: OutputKind,
    pub output_extension: Extension,
    pub source_video_bytes: f64,
    pub source_audio_bytes: f64,
    pub reusable_bytes: f64,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpaceBudget {
    pub workspace_required_bytes: u64,
    pub output_required_bytes: u64,
}
pub fn calculate(input: &SpaceInput) -> Result<SpaceBudget> {
    if [
        input.source_video_bytes,
        input.source_audio_bytes,
        input.reusable_bytes,
    ]
    .iter()
    .any(|n| !n.is_finite() || n.abs() > 100.0 * 1024.0 * 1024.0 * 1024.0)
    {
        return Err(NativeError::new(
            "INVALID_SIZE",
            "空间计算字节数超出任务限制",
        ));
    }
    let source = if !input.output_kind.is_media() {
        10.0 * 1024.0 * 1024.0
    } else {
        input.source_video_bytes.max(0.0) + input.source_audio_bytes.max(0.0)
    };
    let output = (source
        * if input.output_extension == Extension::Flac {
            2.0
        } else {
            1.1
        })
    .ceil();
    let intermediate = if input.scope != Scope::Clip || !input.output_kind.is_media() {
        0.0
    } else if input.output_kind == OutputKind::Video {
        (source * 1.1).ceil() * 2.0
    } else {
        output
    };
    let retained = source
        * if !input.output_kind.is_media() {
            1.0
        } else {
            2.0
        };
    let peak = (retained + intermediate + output)
        .max(retained + source.min(4.0 * 1024.0 * 1024.0 * 1024.0));
    let reserve = 256 * 1024 * 1024;
    Ok(SpaceBudget {
        workspace_required_bytes: (peak - retained.min(input.reusable_bytes.max(0.0)))
            .max(0.0)
            .ceil() as u64
            + reserve,
        output_required_bytes: output as u64 + reserve,
    })
}

pub fn windows_paths(output: &str, workspace: &str) -> Result<()> {
    if [output, workspace]
        .iter()
        .any(|p| p.starts_with("\\\\") || p.starts_with("//"))
    {
        return Err(NativeError::new(
            "UNSUPPORTED_PATH",
            "暂不支持网络共享（UNC）目录，请选择本地磁盘或映射盘符",
        ));
    }
    let length = |value: &str| value.trim_end_matches(['/', '\\']).encode_utf16().count();
    let working = length(workspace) + 1 + 36 + 1 + 48;
    let published = length(output) + 1 + 95;
    if working > 240 || published > 240 {
        return Err(NativeError::new("PATH_TOO_LONG", format!("Windows 路径过长（任务工作文件约 {working} 字符、最终文件约 {published} 字符），请缩短目录层级")));
    }
    Ok(())
}
