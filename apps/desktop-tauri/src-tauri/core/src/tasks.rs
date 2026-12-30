//! 冻结配方与恢复选轨规则。只持久化轨道身份，恢复时重新解析签名地址。
pub mod gui;
pub mod spec;
pub mod workspace;
use crate::{
    algorithms::{
        planner::{self, ExportPlan, Input},
        space::{OutputKind, Scope},
    },
    bilibili::{normalize, Bilibili},
    error::{NativeError, Result},
    export::preview,
    files::paths::Paths,
    http::Http,
    jobs::Job,
};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SubtitleIdentity {
    pub id: Option<String>,
    pub language: Option<String>,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Range {
    pub start_seconds: f64,
    pub end_seconds: f64,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Recipe {
    pub version: u32,
    pub bvid: String,
    pub cid: u64,
    pub page: u32,
    pub scope: Scope,
    pub output_kind: OutputKind,
    pub quality_id: Option<u32>,
    pub video_track_key: Option<String>,
    pub audio_id: Option<u32>,
    pub audio_track_key: Option<String>,
    /// 视频任务显式选择“不要音频”时随卡片冻结，恢复时不重新挑音轨。
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub no_audio: bool,
    pub subtitle_id: Option<String>,
    pub subtitle_language: Option<String>,
    pub companion_subtitle: Option<SubtitleIdentity>,
    pub companion_danmaku: Option<planner::CompanionDanmaku>,
    pub range: Option<Range>,
    pub output_directory: String,
    pub output_filename: String,
    pub workspace_root: String,
    pub context: Option<serde_json::Value>,
}
impl Recipe {
    pub fn validate(&self) -> Result<()> {
        let invalid = || NativeError::new("INVALID_RECIPE", "任务配方不合法或版本不支持");
        let audio_ready = self.audio_id.is_some()
            && self
                .audio_track_key
                .as_ref()
                .is_some_and(|s| !s.is_empty() && s.len() <= 256);
        // 视频任务允许显式不要音频；纯音频任务必须选到音轨；字幕/弹幕不涉及音频。
        let audio_ok = match self.output_kind {
            OutputKind::Audio => audio_ready,
            OutputKind::Video => audio_ready || self.no_audio,
            OutputKind::Subtitle | OutputKind::Danmaku => !self.no_audio,
        };
        if self.version != 3
            || !normalize::valid_bvid(&self.bvid)
            || self.cid == 0
            || self.page == 0
            || self.output_directory.is_empty()
            || self.output_filename.is_empty()
            || self.workspace_root.is_empty()
            || (self.output_kind == OutputKind::Video
                && (self.quality_id.is_none()
                    || self
                        .video_track_key
                        .as_ref()
                        .is_none_or(|s| s.is_empty() || s.len() > 256)))
            || !audio_ok
            || (self.no_audio && (self.audio_id.is_some() || self.audio_track_key.is_some()))
            || (self.output_kind == OutputKind::Subtitle
                && (self.subtitle_id.is_none() && self.subtitle_language.is_none()
                    || self.companion_subtitle.is_some()
                    || self.companion_danmaku.is_some()))
            || (self.output_kind == OutputKind::Danmaku
                && (self.quality_id.is_some()
                    || self.video_track_key.is_some()
                    || self.audio_id.is_some()
                    || self.audio_track_key.is_some()
                    || self.subtitle_id.is_some()
                    || self.subtitle_language.is_some()
                    || self.companion_subtitle.is_some()
                    || self.companion_danmaku.is_some()))
        {
            return Err(invalid());
        }
        if self.scope == Scope::Clip
            && self.range.as_ref().is_none_or(|r| {
                !r.start_seconds.is_finite()
                    || !r.end_seconds.is_finite()
                    || r.start_seconds < 0.0
                    || r.end_seconds <= r.start_seconds
            })
        {
            return Err(invalid());
        }
        if let Some(c) = &self.context {
            if c["version"].as_u64() != Some(1)
                || c["namespace"]
                    .as_str()
                    .is_none_or(|s| s.is_empty() || s.len() > 64)
                || c.get("caseId")
                    .is_some_and(|v| v.as_str().is_none_or(|s| s.is_empty() || s.len() > 64))
            {
                return Err(invalid());
            }
        }
        Ok(())
    }
}
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Restored {
    pub plan: ExportPlan,
    pub output_directory: String,
    pub output_filename: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub context: Option<serde_json::Value>,
}
pub async fn restore(
    job: &Job,
    paths: &Paths,
    http: &Http,
    bilibili: &Bilibili,
    recipe: Recipe,
) -> Result<Restored> {
    recipe.validate()?;
    paths.check(&recipe.workspace_root)?;
    paths.check(&recipe.output_directory)?;
    let video = bilibili
        .resolve_video(http, job, &normalize::canonical(&recipe.bvid, recipe.page)?)
        .await?;
    let part = video
        .parts
        .iter()
        .find(|p| p.cid == recipe.cid && p.page == recipe.page)
        .cloned()
        .ok_or_else(|| NativeError::new("TRACK_GONE", "原视频分 P 已变化，无法恢复任务"))?;
    let p = if recipe.output_kind == OutputKind::Danmaku {
        normalize::Playable::metadata_only(video, part)
    } else {
        bilibili
            .resolve_playable(
                http,
                job,
                video,
                part,
                recipe.output_kind == OutputKind::Subtitle || recipe.companion_subtitle.is_some(),
                recipe.output_kind != OutputKind::Video,
            )
            .await?
    };
    let quality = if recipe.output_kind == OutputKind::Video {
        Some(
            p.qualities
                .iter()
                .find(|q| {
                    Some(q.id) == recipe.quality_id
                        && Some(normalize::track_key(&q.video)).as_ref()
                            == recipe.video_track_key.as_ref()
                })
                .cloned()
                .ok_or_else(|| {
                    NativeError::new("TRACK_GONE", "原视频已不再提供任务所选视频轨道")
                })?,
        )
    } else {
        None
    };
    let audio = if recipe.output_kind.is_media() && !recipe.no_audio {
        Some(
            p.audio_tracks
                .iter()
                .find(|t| {
                    Some(t.id) == recipe.audio_id
                        && Some(normalize::track_key(t)).as_ref() == recipe.audio_track_key.as_ref()
                })
                .cloned()
                .ok_or_else(|| {
                    NativeError::new("TRACK_GONE", "原视频已不再提供任务所选音频轨道")
                })?,
        )
    } else {
        None
    };
    let subtitle = if recipe.output_kind == OutputKind::Subtitle {
        Some(
            p.subtitles
                .iter()
                .find(|s| Some(&s.id) == recipe.subtitle_id.as_ref())
                .or_else(|| {
                    p.subtitles
                        .iter()
                        .find(|s| Some(&s.language) == recipe.subtitle_language.as_ref())
                })
                .cloned()
                .ok_or_else(|| NativeError::new("TRACK_GONE", "原视频已不再提供任务所选字幕"))?,
        )
    } else {
        None
    };
    let companion_subtitle = recipe.companion_subtitle.as_ref().and_then(|identity| {
        p.subtitles
            .iter()
            .find(|s| Some(&s.id) == identity.id.as_ref())
            .or_else(|| {
                p.subtitles
                    .iter()
                    .find(|s| Some(&s.language) == identity.language.as_ref())
            })
            .cloned()
    });
    let clip_boundaries = if recipe.scope == Scope::Clip && recipe.output_kind == OutputKind::Video
    {
        let b = preview::resolve(
            job,
            paths,
            http,
            preview::Request {
                video: p.video.clone(),
                part: p.part.clone(),
                track: quality.as_ref().unwrap().video.clone(),
                kind: "video".into(),
            },
        )
        .await?;
        Some(planner::BoundaryInput {
            start_times: b.start_times,
            end_times: b.end_times,
            index: b.index,
        })
    } else {
        None
    };
    let range = recipe.range.as_ref();
    let plan = planner::create(Input {
        scope: recipe.scope,
        output_kind: recipe.output_kind,
        selection: planner::Selection {
            video: p.video,
            part: p.part,
            quality,
            audio,
            subtitle,
        },
        start_seconds: range.map(|r| r.start_seconds),
        end_seconds: range.map(|r| r.end_seconds),
        duration_seconds: range.map(|r| r.end_seconds - r.start_seconds),
        clip_boundaries,
        companion_subtitle,
        companion_danmaku: recipe.companion_danmaku,
    })?;
    Ok(Restored {
        plan,
        output_directory: recipe.output_directory,
        output_filename: recipe.output_filename,
        context: recipe.context,
    })
}
