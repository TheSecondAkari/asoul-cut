//! 声明式 CLI 配方/旧批次规格→实时选轨→冻结计划。所有业务选择仍在内核。
use super::*;
use crate::algorithms::{matching, naming};
use serde_json::{json, Value};

fn args(message: impl Into<String>) -> NativeError {
    NativeError::new("INVALID_ARGUMENT", message)
}
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Preferences {
    pub output_kind: OutputKind,
    pub height_max: u32,
    pub video_codec: String,
    pub audio_codec: String,
    pub allow_fallback: bool,
    pub quality_id: Option<u32>,
    pub audio_id: Option<u32>,
    /// 视频导出不要音频（纯画面）；音频/字幕/弹幕任务不允许。
    pub no_audio: bool,
    pub subtitle_id: Option<String>,
    pub subtitle_lang: Option<String>,
    pub with_subtitle: bool,
    pub with_danmaku: bool,
}
impl Default for Preferences {
    fn default() -> Self {
        Self {
            output_kind: OutputKind::Video,
            height_max: 0,
            video_codec: "h264".into(),
            audio_codec: "aac".into(),
            allow_fallback: true,
            quality_id: None,
            audio_id: None,
            no_audio: false,
            subtitle_id: None,
            subtitle_lang: None,
            with_subtitle: false,
            with_danmaku: false,
        }
    }
}
fn default_true() -> bool {
    true
}
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Spec {
    pub bvid: String,
    pub page: u32,
    pub scope: Scope,
    pub start_seconds: Option<f64>,
    pub end_seconds: Option<f64>,
    pub prefs: Preferences,
    pub out: Option<String>,
    pub name: Option<String>,
    /// 切片时在显式 name 后追加实际区间；默认开启，可在配方或命令行关闭。
    #[serde(default = "default_true")]
    pub name_with_range: bool,
}
impl Spec {
    pub fn validate(&self) -> Result<()> {
        if !normalize::valid_bvid(&self.bvid) || self.page == 0 {
            return Err(args("配方 bvid/page 无效"));
        }
        let p = &self.prefs;
        if ![0, 2160, 1080, 720, 480, 360].contains(&p.height_max)
            || !["h264", "hevc", "av1"].contains(&p.video_codec.as_str())
            || !["aac", "flac", "ec3"].contains(&p.audio_codec.as_str())
            || p.quality_id == Some(0)
            || p.audio_id == Some(0)
        {
            return Err(args("配方画质/编码/音轨偏好无效"));
        }
        if !p.output_kind.is_media() && (p.with_subtitle || p.with_danmaku) {
            return Err(args("字幕或弹幕独立导出不能附带产物"));
        }
        if p.no_audio && p.output_kind != OutputKind::Video {
            return Err(args("--no-audio 只用于视频导出"));
        }
        match (self.scope, self.start_seconds, self.end_seconds) {
            (Scope::Full, None, None) => {}
            (Scope::Clip, Some(s), Some(e))
                if s.is_finite() && e.is_finite() && s >= 0.0 && e > s =>
            {
                if e - s < 0.1 {
                    return Err(args("片段时长必须至少为 0.1 秒"));
                }
            }
            _ => return Err(args("切片需要合法 start/end；完整导出不能指定时间")),
        }
        Ok(())
    }
    /// Check the original request before snapping, which otherwise hides ranges past the end.
    fn validate_part_duration(&self, duration: f64) -> Result<()> {
        if let (Scope::Clip, Some(start), Some(end)) =
            (self.scope, self.start_seconds, self.end_seconds)
        {
            if !duration.is_finite() || duration <= 0.0 {
                return Err(args("分 P 时长无效"));
            }
            // Keep the planner's existing metadata tolerance; it is not a clipping guarantee.
            if start >= duration || end > duration + 0.05 {
                return Err(args("截取范围超过分 P 时长"));
            }
        }
        Ok(())
    }
}
pub fn time(value: &Value) -> Result<f64> {
    let number = if let Some(n) = value.as_f64() {
        n
    } else if let Some(text) = value.as_str() {
        let parts: Vec<_> = text.trim().split(':').collect();
        if parts.is_empty() || parts.len() > 3 {
            return Err(args("时间支持 SS / MM:SS / HH:MM:SS"));
        }
        let mut total = 0.0;
        for (i, part) in parts.iter().enumerate() {
            let digits = part.split('.').collect::<Vec<_>>();
            if digits.len() > 2
                || digits.len() == 2 && i + 1 != parts.len()
                || digits
                    .iter()
                    .any(|s| s.is_empty() || !s.bytes().all(|b| b.is_ascii_digit()))
                || i > 0 && digits[0].len() > 2
            {
                return Err(args("时间支持 SS / MM:SS / HH:MM:SS，小数仅可在秒数"));
            }
            total = total * 60.0 + part.parse::<f64>().map_err(|_| args("时间无效"))?;
        }
        total
    } else {
        return Err(args("时间必须是秒数或时间文本"));
    };
    if !number.is_finite() || number < 0.0 {
        return Err(args("时间必须是有限非负数"));
    }
    Ok(number)
}
fn clip_suffix(start: f64, end: f64) -> String {
    format!("_{}-{}", clip_time(start), clip_time(end))
}
/// 文件名里的时间：四舍五入到整秒，与界面时间选择器一致，例 `00m30s`、`01m32s`。
fn clip_time(seconds: f64) -> String {
    let total = seconds.max(0.0).round() as u64;
    let (h, m, s) = (total / 3600, (total % 3600) / 60, total % 60);
    if h > 0 {
        format!("{h:02}h{m:02}m{s:02}s")
    } else {
        format!("{m:02}m{s:02}s")
    }
}
/// 名称只做规整；切片由 name_with_range 决定是否追加实际区间，默认名同样适用。
fn explicit_filename(
    name: Option<&str>,
    base: &str,
    scope: Scope,
    name_with_range: bool,
    start: Option<f64>,
    end: Option<f64>,
) -> String {
    let named = match name {
        Some(name) => naming::output_filename(name),
        None => naming::output_filename(base),
    };
    if scope == Scope::Clip && name_with_range {
        if let (Some(s), Some(e)) = (start, end) {
            return naming::with_clip_range(&named, &clip_suffix(s, e));
        }
    }
    named
}
/// 外部 recipe 为普通 camelCase 对象；忽略 resolve 附带的展示/身份字段。
pub fn recipes(content: &str) -> Result<Vec<Spec>> {
    let value: Value =
        serde_json::from_str(content).map_err(|_| args("recipe 文件不是合法 JSON"))?;
    let values = if let Value::Array(values) = value {
        values
    } else {
        vec![value]
    };
    if values.is_empty() || values.len() > 1000 {
        return Err(args("recipe 数量须为 1–1000"));
    }
    values
        .into_iter()
        .map(|v| {
            if !v.is_object() {
                return Err(args("recipe 必须是对象"));
            }
            let positive = |key: &str| -> Result<Option<u32>> {
                match v.get(key) {
                    None => Ok(None),
                    Some(n) => n
                        .as_u64()
                        .filter(|n| *n > 0 && *n <= u32::MAX as u64)
                        .map(|n| Some(n as u32))
                        .ok_or_else(|| args(format!("{key} 必须是正整数"))),
                }
            };
            let text = |key: &str| -> Result<Option<String>> {
                match v.get(key) {
                    None => Ok(None),
                    Some(s) => s
                        .as_str()
                        .filter(|s| !s.trim().is_empty())
                        .map(|s| Some(s.into()))
                        .ok_or_else(|| args(format!("{key} 必须是非空字符串"))),
                }
            };
            let boolean = |key: &str, default| -> Result<bool> {
                v.get(key).map_or(Ok(default), |b| {
                    b.as_bool()
                        .ok_or_else(|| args(format!("{key} 必须是布尔值")))
                })
            };
            let quality = positive("quality")?;
            let quality_id = positive("qualityId")?;
            if quality.is_some() && quality_id.is_some() && quality != quality_id {
                return Err(args("quality 与 qualityId 不一致"));
            }
            let start = v.get("start").map(time).transpose()?;
            let end = v.get("end").map(time).transpose()?;
            let scope = text("scope")?.unwrap_or_else(|| {
                if start.is_some() || end.is_some() {
                    "clip"
                } else {
                    "full"
                }
                .into()
            });
            let spec = Spec {
                bvid: text("bvid")?.ok_or_else(|| args("recipe 缺少 bvid"))?,
                page: positive("page")?.unwrap_or(1),
                scope: serde_json::from_value(json!(scope))
                    .map_err(|_| args("scope 必须是 full/clip"))?,
                start_seconds: start,
                end_seconds: end,
                prefs: Preferences {
                    output_kind: serde_json::from_value(json!(
                        text("kind")?.unwrap_or_else(|| "video".into())
                    ))
                    .map_err(|_| args("kind 必须是 video/audio/subtitle/danmaku"))?,
                    height_max: positive("heightMax")?.unwrap_or(0),
                    video_codec: text("videoCodec")?.unwrap_or_else(|| "h264".into()),
                    audio_codec: text("audioCodec")?.unwrap_or_else(|| "aac".into()),
                    allow_fallback: boolean("allowFallback", true)?,
                    quality_id: quality.or(quality_id),
                    audio_id: positive("audioId")?,
                    no_audio: boolean("noAudio", false)?,
                    subtitle_id: text("subtitleId")?,
                    subtitle_lang: text("subtitleLang")?,
                    with_subtitle: boolean("withSubtitle", false)?,
                    with_danmaku: boolean("withDanmaku", false)?,
                },
                out: text("out")?,
                name: text("name")?,
                name_with_range: boolean("nameWithRange", true)?,
            };
            spec.validate()?;
            Ok(spec)
        })
        .collect()
}
pub struct PrepareContext {
    pub index: usize,
    pub multiple: bool,
    pub strict_boundaries: bool,
    /// 默认字幕语言偏好，来自设置项 `exportCompanions.subtitle.language`。
    pub subtitle_preference: String,
}
pub struct Prepared {
    pub input: Restored,
    pub warnings: Vec<String>,
    pub boundary: Option<Value>,
}
pub async fn prepare(
    job: &Job,
    paths: &Paths,
    http: &Http,
    bili: &Bilibili,
    spec: Spec,
    context: PrepareContext,
) -> Result<Prepared> {
    spec.validate()?;
    let prefs = &spec.prefs;
    let video = bili
        .resolve_video(http, job, &normalize::canonical(&spec.bvid, spec.page)?)
        .await?;
    let part = video
        .parts
        .iter()
        .find(|p| p.page == spec.page)
        .cloned()
        .ok_or_else(|| args("指定分 P 不存在"))?;
    spec.validate_part_duration(part.duration_seconds)?;
    let p = if prefs.output_kind == OutputKind::Danmaku {
        normalize::Playable::metadata_only(video, part)
    } else {
        bili.resolve_playable(
            http,
            job,
            video,
            part,
            prefs.output_kind == OutputKind::Subtitle || prefs.with_subtitle,
            prefs.output_kind != OutputKind::Video,
        )
        .await?
    };
    let base: matching::Preferences = serde_json::from_value(json!({
        "outputKind":prefs.output_kind,"maxHeight":prefs.height_max,"videoCodec":prefs.video_codec,"audioCodec":prefs.audio_codec,"allowFallback":prefs.allow_fallback,
    })).map_err(|_| args("轨道偏好无效"))?;
    let mut warnings = Vec::new();
    let mut quality = None;
    let mut audio = None;
    if prefs.output_kind == OutputKind::Video {
        if let Some(id) = prefs.quality_id {
            let order = base.video_codec.order();
            let mut matches: Vec<_> = p.qualities.iter().filter(|q| q.id == id).collect();
            matches.sort_by(|a, b| {
                order
                    .iter()
                    .position(|s| *s == a.video.codec_family)
                    .cmp(&order.iter().position(|s| *s == b.video.codec_family))
                    .then_with(|| b.video.bandwidth.total_cmp(&a.video.bandwidth))
            });
            quality = matches.first().map(|q| (*q).clone());
            if quality
                .as_ref()
                .is_some_and(|q| q.video.codec_family != order[0])
            {
                if !prefs.allow_fallback {
                    return Err(NativeError::new(
                        "TRACK_UNAVAILABLE",
                        "目标画质缺少指定编码（已禁止回退）",
                    ));
                }
                warnings.push("目标画质使用可用编码回退".into());
            }
            if quality.is_none() {
                if !prefs.allow_fallback {
                    return Err(NativeError::new(
                        "TRACK_UNAVAILABLE",
                        "目标画质不可用（已禁止回退）",
                    ));
                }
                warnings.push("目标画质不可用，已按偏好回退".into());
            }
        }
        if quality.is_none() {
            let matched = matching::select_video(&p.qualities, &base);
            if let Some(e) = matched.error {
                return Err(NativeError::new("TRACK_UNAVAILABLE", e));
            }
            warnings.extend(matched.reasons);
            quality = matched.quality;
        }
    }
    if prefs.output_kind.is_media() && !prefs.no_audio {
        if let Some(id) = prefs.audio_id {
            audio = p.audio_tracks.iter().find(|a| a.id == id).cloned();
            if audio.is_none() {
                if !prefs.allow_fallback {
                    return Err(NativeError::new(
                        "TRACK_UNAVAILABLE",
                        "目标音轨不可用（已禁止回退）",
                    ));
                }
                warnings.push("目标音轨不可用，已按偏好回退".into());
            }
        }
        if audio.is_none() {
            let audio_p = matching::Preferences {
                output_kind: OutputKind::Audio,
                ..base
            };
            let matched = matching::select(&[], &p.audio_tracks, &audio_p, None);
            if let Some(e) = matched.error {
                return Err(NativeError::new("TRACK_UNAVAILABLE", e));
            }
            warnings.extend(matched.reasons);
            audio = matched.audio;
        }
    }
    let explicit_subtitle = p
        .subtitles
        .iter()
        .find(|s| Some(&s.id) == prefs.subtitle_id.as_ref())
        .or_else(|| {
            p.subtitles
                .iter()
                .find(|s| Some(&s.language) == prefs.subtitle_lang.as_ref())
        })
        .cloned();
    let subtitle = if prefs.output_kind == OutputKind::Subtitle {
        Some(explicit_subtitle.clone().ok_or_else(|| {
            NativeError::new(
                "SUBTITLE_UNAVAILABLE",
                "没有目标字幕；请先 resolve --json 并指定 --subtitle-id 或 --subtitle-lang",
            )
        })?)
    } else {
        None
    };
    let companion_subtitle = if prefs.with_subtitle {
        let chosen = if prefs.subtitle_id.is_some() || prefs.subtitle_lang.is_some() {
            explicit_subtitle
        } else {
            let candidates = p
                .subtitles
                .iter()
                .map(|s| crate::algorithms::subtitle_choice::Candidate {
                    id: s.id.clone(),
                    language: s.language.clone(),
                    source_kind: s.source_kind.clone(),
                })
                .collect::<Vec<_>>();
            let id =
                crate::algorithms::subtitle_choice::pick(&candidates, &context.subtitle_preference);
            p.subtitles
                .iter()
                .find(|s| Some(&s.id) == id.as_ref())
                .cloned()
        };
        if chosen.is_none() {
            warnings.push("没有目标附带字幕，已跳过".into());
        }
        chosen
    } else {
        None
    };
    let (mut start, mut end) = (spec.start_seconds, spec.end_seconds);
    let mut boundary = None;
    let clip_boundaries = if spec.scope == Scope::Clip && prefs.output_kind == OutputKind::Video {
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
        let (s, e) = (start.unwrap(), end.unwrap());
        let exact = b.start_times.iter().any(|t| (t - s).abs() < 0.0005)
            && b.end_times.iter().any(|t| (t - e).abs() < 0.0005);
        if !exact && context.strict_boundaries {
            return Err(args("切片时间未落在 sidx 边界；移除 --strict-boundaries 可自动吸附，或 resolve --boundaries 查看"));
        }
        if !exact {
            start = b
                .start_times
                .iter()
                .rev()
                .find(|t| **t <= s + 1e-6)
                .or_else(|| b.start_times.first())
                .copied();
            end = b
                .end_times
                .iter()
                .find(|t| **t >= e - 1e-6)
                .or_else(|| b.end_times.last())
                .copied();
        }
        boundary = Some(
            json!({"requested":{"startSeconds":s,"endSeconds":e},"actual":{"startSeconds":start,"endSeconds":end},"snapped":!exact}),
        );
        Some(planner::BoundaryInput {
            start_times: b.start_times,
            end_times: b.end_times,
            index: b.index,
        })
    } else {
        None
    };
    let base = if context.multiple {
        format!(
            "{:03}_P{:02}_{}{}",
            context.index,
            p.part.page,
            p.video.title,
            if p.video.title != p.part.title {
                format!("_{}", p.part.title)
            } else {
                String::new()
            }
        )
    } else {
        format!("{}_P{}_{}", p.video.title, p.part.page, p.part.title)
    };
    let output_filename = explicit_filename(
        spec.name.as_deref(),
        &base,
        spec.scope,
        spec.name_with_range,
        start,
        end,
    );
    let plan = planner::create(Input {
        scope: spec.scope,
        output_kind: prefs.output_kind,
        selection: planner::Selection {
            video: p.video,
            part: p.part,
            quality,
            audio,
            subtitle,
        },
        start_seconds: start,
        end_seconds: end,
        duration_seconds: start.zip(end).map(|(s, e)| e - s),
        clip_boundaries,
        companion_subtitle,
        companion_danmaku: prefs.with_danmaku.then_some(planner::CompanionDanmaku {}),
    })?;
    Ok(Prepared {
        input: Restored {
            plan,
            output_directory: spec.out.unwrap_or_default(),
            output_filename,
            context: None,
        },
        warnings,
        boundary,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn declarative_recipe_defaults_and_early_validation() {
        let specs =
            recipes(r#"{"bvid":"BV1234567890","kind":"audio","start":"00:01.5","end":3}"#).unwrap();
        assert_eq!(specs[0].start_seconds, Some(1.5));
        assert_eq!(specs[0].prefs.audio_codec, "aac");
        assert!(specs[0].prefs.allow_fallback);
        assert_eq!(specs[0].scope, Scope::Clip);
        for content in [
            "[]",
            r#"{"bvid":"BV1234567890","start":-1,"end":3}"#,
            r#"{"bvid":"BV1234567890","scope":"full","start":1,"end":3}"#,
            r#"{"bvid":"BV1234567890","quality":80,"qualityId":120}"#,
            r#"{"bvid":"BV1234567890","kind":"subtitle","withDanmaku":true}"#,
            r#"{"bvid":"BV1234567890","kind":"danmaku","withSubtitle":true}"#,
            r#"{"bvid":"BV1234567890","kind":"danmaku","withDanmaku":true}"#,
            r#"{"bvid":"BV1234567890","allowFallback":"true"}"#,
            r#"{"bvid":"BV1234567890","nameWithRange":"true"}"#,
            r#"{"bvid":"BV1234567890","kind":"audio","noAudio":true}"#,
            r#"{"bvid":"BV1234567890","kind":"subtitle","noAudio":true}"#,
            r#"{"bvid":"BV1234567890","noAudio":"true"}"#,
        ] {
            assert_eq!(recipes(content).err().unwrap().code, "INVALID_ARGUMENT");
        }
        let silent = recipes(r#"{"bvid":"BV1234567890","noAudio":true}"#)
            .unwrap()
            .remove(0);
        assert!(silent.prefs.no_audio && silent.prefs.output_kind == OutputKind::Video);
        assert!(!specs[0].prefs.no_audio);
        assert!(time(&json!("1:2.3:4")).is_err());
        assert!(time(&json!("0:00:00.25")).is_ok());
        let dm =
            recipes(r#"{"bvid":"BV1234567890","kind":"danmaku","start":1.25,"end":6.25}"#).unwrap();
        assert_eq!(dm[0].prefs.output_kind, OutputKind::Danmaku);
        assert_eq!(dm[0].scope, Scope::Clip);
    }
    #[test]
    fn clip_suffix_keeps_whole_seconds() {
        assert_eq!(clip_suffix(30.0, 92.0), "_00m30s-01m32s");
        assert_eq!(clip_suffix(0.023, 10.023), "_00m00s-00m10s");
        assert_eq!(clip_suffix(3600.0, 3661.5), "_01h00m00s-01h01m02s");
        // 秒级进位不能写成 00m60s。
        assert_eq!(clip_suffix(59.6, 125.4), "_01m00s-02m05s");
    }
    #[test]
    fn explicit_name_range_switch_only_applies_to_clips() {
        let base = "默认名";
        assert_eq!(
            explicit_filename(
                Some("01_开场"),
                base,
                Scope::Clip,
                true,
                Some(30.0),
                Some(92.0)
            ),
            "01_开场_00m30s-01m32s"
        );
        assert_eq!(
            explicit_filename(Some("01_开场"), base, Scope::Full, true, None, None),
            "01_开场"
        );
        assert_eq!(
            explicit_filename(
                Some("01_开场"),
                base,
                Scope::Clip,
                false,
                Some(30.0),
                Some(92.0)
            ),
            "01_开场"
        );
        assert_eq!(
            explicit_filename(None, base, Scope::Clip, false, Some(30.0), Some(92.0)),
            "默认名"
        );
        assert_eq!(
            explicit_filename(None, base, Scope::Clip, true, Some(30.0), Some(92.0)),
            "默认名_00m30s-01m32s"
        );
    }
    #[test]
    fn recipe_reads_name_with_range() {
        let default = recipes(
            r#"{"bvid":"BV1234567890","start":1,"end":2,"name":"片段"}"#,
        )
        .unwrap()
        .remove(0);
        assert!(default.name_with_range);
        assert_eq!(default.scope, Scope::Clip);
        let off = recipes(
            r#"{"bvid":"BV1234567890","start":1,"end":2,"name":"片段","nameWithRange":false}"#,
        )
        .unwrap()
        .remove(0);
        assert!(!off.name_with_range);
        let explicit = recipes(
            r#"{"bvid":"BV1234567890","start":1,"end":2,"name":"片段","nameWithRange":true}"#,
        )
        .unwrap()
        .remove(0);
        assert!(explicit.name_with_range);
    }
    #[test]
    fn clip_request_is_checked_before_boundary_snapping() {
        let request = |start: f64, end: f64| {
            recipes(
                &json!({"bvid":"BV1234567890","scope":"clip","start":start,"end":end}).to_string(),
            )
        };
        // A tiny requested range must not become acceptable merely by expanding to segments.
        assert!(request(1.0, 1.05).is_err());
        assert!(request(0.0, 0.1).is_ok());
        for (start, end) in [(1.0, 100.0), (10.0, 10.2)] {
            let spec = request(start, end).unwrap().remove(0);
            let error = spec.validate_part_duration(10.0).unwrap_err();
            assert_eq!(error.code, "INVALID_ARGUMENT");
            assert_eq!(error.message, "截取范围超过分 P 时长");
        }
        let spec = request(1.0, 10.04).unwrap().remove(0);
        assert!(spec.validate_part_duration(10.0).is_ok());
        assert!(spec.validate_part_duration(f64::NAN).is_err());
        assert!(spec.validate_part_duration(0.0).is_err());
    }
}
