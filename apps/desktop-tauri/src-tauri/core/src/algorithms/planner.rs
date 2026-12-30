//! 导出意图校验与冻结计划；轨道选择由解析层提供，执行器不静默换轨。
use super::{
    sidx::{self, ClipTrackPlan, SidxIndex},
    space::{Extension, OutputKind, Scope},
};
use crate::error::{NativeError, Result};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Part {
    pub cid: u64,
    pub page: u32,
    pub title: String,
    pub duration_seconds: f64,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Track {
    pub id: u32,
    pub urls: Vec<String>,
    pub bandwidth: f64,
    pub codecs: String,
    pub codec_family: String,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub frame_rate: Option<f64>,
    pub initialization_range: sidx::ByteRange,
    pub index_range: sidx::ByteRange,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Owner {
    pub mid: u64,
    pub name: String,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Video {
    pub aid: u64,
    pub bvid: String,
    pub canonical_url: String,
    pub title: String,
    pub cover_url: String,
    pub owner: Owner,
    pub description: Option<String>,
    pub published_at: Option<String>,
    pub duration_seconds: f64,
    pub parts: Vec<Part>,
    pub initial_part_cid: u64,
    pub danmaku_count: Option<u64>,
    pub collection: Option<crate::bilibili::normalize::Collection>,
    pub collection_error: Option<String>,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Quality {
    pub key: String,
    pub id: u32,
    pub label: String,
    pub access: String,
    pub video: Track,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Subtitle {
    pub id: String,
    pub language: String,
    pub label: String,
    pub url: String,
    pub source_kind: String,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Selection {
    pub video: Video,
    pub part: Part,
    pub quality: Option<Quality>,
    pub audio: Option<Track>,
    pub subtitle: Option<Subtitle>,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CompanionSubtitle {
    pub id: String,
    pub language: String,
    pub label: String,
    pub source_kind: String,
}
/// 附带弹幕标记。历史弹幕已移除，保留空结构以兼容旧配方里的对象形态。
#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct CompanionDanmaku {}
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoundaryInput {
    pub start_times: Vec<f64>,
    pub end_times: Vec<f64>,
    pub index: SidxIndex,
}
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Input {
    pub scope: Scope,
    pub output_kind: OutputKind,
    pub selection: Selection,
    pub start_seconds: Option<f64>,
    pub end_seconds: Option<f64>,
    pub duration_seconds: Option<f64>,
    pub clip_boundaries: Option<BoundaryInput>,
    pub companion_subtitle: Option<Subtitle>,
    pub companion_danmaku: Option<CompanionDanmaku>,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TimeRange {
    pub start_seconds: f64,
    pub end_seconds: f64,
    pub duration_seconds: f64,
}
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportPlan {
    pub scope: Scope,
    pub output_kind: OutputKind,
    pub selection: Selection,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub range: Option<TimeRange>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub video_track_plan: Option<ClipTrackPlan>,
    pub planned_duration_seconds: f64,
    pub estimated_bytes: f64,
    pub output_extension: Extension,
    pub source_url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub companion_subtitle: Option<CompanionSubtitle>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub companion_danmaku: Option<CompanionDanmaku>,
}
fn invalid(message: &str) -> NativeError {
    NativeError::new("INVALID_PLAN", message)
}
pub fn create(input: Input) -> Result<ExportPlan> {
    create_internal(input, true)
}
/// 执行前校验意图；视频边界在读取当前轨道头部后由 create 严格校验。
pub fn intent(input: Input) -> Result<ExportPlan> {
    create_internal(input, false)
}
fn create_internal(input: Input, require_boundaries: bool) -> Result<ExportPlan> {
    let selection = &input.selection;
    let bvid = &selection.video.bvid;
    if bvid.len() != 12
        || !bvid.starts_with("BV")
        || !bvid[2..].bytes().all(|b| b.is_ascii_alphanumeric())
        || selection.part.page == 0
    {
        return Err(invalid("BV 号或分 P 格式不合法"));
    }
    let source_url = format!(
        "https://www.bilibili.com/video/{bvid}{}",
        if selection.part.page > 1 {
            format!("?p={}", selection.part.page)
        } else {
            String::new()
        }
    );
    if !selection
        .video
        .parts
        .iter()
        .any(|p| p.cid == selection.part.cid && p.page == selection.part.page)
    {
        return Err(invalid("所选分 P 与视频信息不一致"));
    }
    if !selection.part.duration_seconds.is_finite() || selection.part.duration_seconds <= 0.0 {
        return Err(invalid("分 P 时长无效"));
    }
    // 音频轨道对视频导出是可选的（None 表示用户选择“不要音频”），纯音频导出必须提供。
    let audio_valid = selection
        .audio
        .as_ref()
        .is_some_and(|a| ["aac", "flac", "ec3"].contains(&a.codec_family.as_str()));
    if (selection.audio.is_some() || input.output_kind == OutputKind::Audio) && !audio_valid {
        return Err(invalid("所选音频轨道与当前导出模式不一致"));
    }
    if input.output_kind == OutputKind::Subtitle
        && (selection.subtitle.is_none()
            || input.companion_subtitle.is_some()
            || input.companion_danmaku.is_some())
    {
        return Err(invalid("字幕任务必须选择字幕轨道，且不支持伴随产物"));
    }
    if input.output_kind == OutputKind::Danmaku
        && (selection.quality.is_some()
            || selection.audio.is_some()
            || selection.subtitle.is_some()
            || input.companion_subtitle.is_some()
            || input.companion_danmaku.is_some())
    {
        return Err(invalid("弹幕任务不使用媒体或字幕轨道，且不支持伴随产物"));
    }
    if input.output_kind == OutputKind::Video
        && !selection.quality.as_ref().is_some_and(|q| {
            q.id == q.video.id && ["h264", "hevc", "av1"].contains(&q.video.codec_family.as_str())
        })
    {
        return Err(invalid("视频任务必须选择有效的视频轨道"));
    }
    let mut range = None;
    let mut video_track_plan = None;
    if input.scope == Scope::Clip {
        let start = input
            .start_seconds
            .filter(|n| n.is_finite() && *n >= 0.0)
            .ok_or_else(|| invalid("开始时间必须大于等于 0 秒"))?;
        let end = if input.output_kind == OutputKind::Video {
            input.end_seconds
        } else {
            input.duration_seconds.map(|d| start + d)
        };
        let end = end
            .filter(|n| n.is_finite() && *n > start)
            .ok_or_else(|| invalid("结束时间必须大于开始时间"))?;
        if end - start < 0.1 {
            return Err(invalid("片段时长必须至少为 0.1 秒"));
        }
        if end > selection.part.duration_seconds + 0.05 {
            return Err(invalid("截取范围超过分 P 时长"));
        }
        if input.output_kind == OutputKind::Video && require_boundaries {
            let boundaries = input
                .clip_boundaries
                .as_ref()
                .ok_or_else(|| invalid("视频切片时间必须来自当前轨道的 sidx 边界"))?;
            let includes =
                |times: &[f64], n: f64| times.iter().any(|time| (time - n).abs() < 0.0005);
            // 不信任调用方伪造边界数组；内核从当前 index 再生成一次。
            let actual = sidx::boundaries(&boundaries.index)?;
            if !includes(&actual.start_times, start) || !includes(&actual.end_times, end) {
                return Err(invalid("视频切片时间必须来自当前轨道的 sidx 边界"));
            }
            video_track_plan = Some(sidx::clip(&boundaries.index, start, end, true)?);
        }
        range = Some(TimeRange {
            start_seconds: start,
            end_seconds: end,
            duration_seconds: end - start,
        });
    }
    let duration = range
        .as_ref()
        .map_or(selection.part.duration_seconds, |r| r.duration_seconds);
    let video_bandwidth = if input.output_kind == OutputKind::Video {
        selection
            .quality
            .as_ref()
            .map_or(0.0, |q| q.video.bandwidth)
    } else {
        0.0
    };
    let audio_bandwidth = if !input.output_kind.is_media() {
        0.0
    } else {
        selection.audio.as_ref().map_or(0.0, |a| a.bandwidth)
    };
    if [video_bandwidth, audio_bandwidth]
        .iter()
        .any(|n| !n.is_finite() || *n < 0.0)
    {
        return Err(invalid("媒体轨道码率无效"));
    }
    let estimated_bytes = video_track_plan
        .as_ref()
        .map_or(0.0, |p| p.download_bytes as f64)
        + (if video_track_plan.is_some() {
            0.0
        } else {
            video_bandwidth
        } + audio_bandwidth)
            * duration
            / 8.0;
    let extension = match input.output_kind {
        OutputKind::Video => Extension::Mp4,
        OutputKind::Subtitle => Extension::Srt,
        OutputKind::Danmaku => Extension::Xml,
        OutputKind::Audio
            if selection
                .audio
                .as_ref()
                .is_some_and(|a| a.codec_family == "flac") =>
        {
            Extension::Flac
        }
        OutputKind::Audio => Extension::M4a,
    };
    Ok(ExportPlan {
        scope: input.scope,
        output_kind: input.output_kind,
        source_url,
        selection: input.selection,
        range,
        video_track_plan,
        planned_duration_seconds: duration,
        estimated_bytes,
        output_extension: extension,
        companion_subtitle: input.companion_subtitle.map(|s| CompanionSubtitle {
            id: s.id,
            language: s.language,
            label: s.label,
            source_kind: s.source_kind,
        }),
        companion_danmaku: input.companion_danmaku,
    })
}
