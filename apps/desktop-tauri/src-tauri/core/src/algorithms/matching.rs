//! 普通 SDR 画质与音质回退顺序，GUI 草稿和 CLI 共用。
use super::planner::{Quality, Track};
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Preferences {
    pub output_kind: super::space::OutputKind,
    pub max_height: u32,
    pub video_codec: VideoCodec,
    pub audio_codec: AudioCodec,
    pub allow_fallback: bool,
}
#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum VideoCodec {
    H264,
    Hevc,
    Av1,
}
#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AudioCodec {
    Aac,
    Flac,
    Ec3,
}
impl VideoCodec {
    pub(crate) fn order(self) -> [&'static str; 3] {
        match self {
            Self::H264 => ["h264", "hevc", "av1"],
            Self::Hevc => ["hevc", "h264", "av1"],
            Self::Av1 => ["av1", "hevc", "h264"],
        }
    }
}
impl AudioCodec {
    pub(crate) fn key(self) -> &'static str {
        match self {
            Self::Aac => "aac",
            Self::Flac => "flac",
            Self::Ec3 => "ec3",
        }
    }
}
fn label(s: &str) -> &str {
    match s {
        "h264" => "H.264",
        "hevc" => "HEVC",
        "av1" => "AV1",
        "aac" => "AAC",
        "flac" => "FLAC",
        "ec3" => "杜比 EC-3",
        _ => s,
    }
}
fn tier(id: u32) -> Option<(u32, u32)> {
    Some(match id {
        6 => (240, 1),
        16 => (360, 2),
        32 => (480, 3),
        64 => (720, 4),
        74 => (720, 5),
        80 => (1080, 6),
        112 => (1080, 7),
        116 => (1080, 8),
        120 => (2160, 9),
        127 => (4320, 10),
        _ => return None,
    })
}
#[derive(Default, Deserialize, Serialize)]
pub struct Override {
    pub quality: Option<Quality>,
    pub audio: Option<Track>,
}
#[derive(Serialize, Default)]
pub struct Match {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub quality: Option<Quality>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub audio: Option<Track>,
    pub reasons: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}
fn fail(mut result: Match, message: String) -> Match {
    result.error = Some(message);
    result
}
pub fn select(
    qualities: &[Quality],
    audio: &[Track],
    p: &Preferences,
    adjusted: Option<Override>,
) -> Match {
    select_inner(qualities, audio, p, adjusted, true)
}
/// 显式音轨将在调用方独立选择时，画质不能因无默认 AAC 而误报失败。
pub fn select_video(qualities: &[Quality], p: &Preferences) -> Match {
    select_inner(qualities, &[], p, None, false)
}
fn select_inner(
    qualities: &[Quality],
    audio: &[Track],
    p: &Preferences,
    adjusted: Option<Override>,
    include_audio: bool,
) -> Match {
    use super::space::OutputKind;
    let mut result = Match::default();
    if let Some(o) = adjusted {
        result.quality = if p.output_kind == OutputKind::Video {
            o.quality
        } else {
            None
        };
        result.audio = o.audio;
        result.reasons.push("已单独调整".into());
        return if result.audio.is_none()
            || (p.output_kind == OutputKind::Video && result.quality.is_none())
        {
            fail(result, "请完成此项轨道选择".into())
        } else {
            result
        };
    }
    if p.output_kind == OutputKind::Video {
        let order = p.video_codec.order();
        let mut candidates: Vec<_> = qualities
            .iter()
            .filter(|q| tier(q.id).is_some_and(|(h, _)| p.max_height == 0 || h <= p.max_height))
            .collect();
        candidates.sort_by(|a, b| {
            tier(b.id)
                .map(|t| t.1)
                .cmp(&tier(a.id).map(|t| t.1))
                .then_with(|| {
                    order
                        .iter()
                        .position(|s| *s == a.video.codec_family)
                        .cmp(&order.iter().position(|s| *s == b.video.codec_family))
                })
                .then_with(|| b.video.bandwidth.total_cmp(&a.video.bandwidth))
                .then_with(|| a.key.cmp(&b.key))
        });
        let Some(q) = candidates.first() else {
            return fail(
                result,
                "没有符合分辨率上限的普通 SDR 视频轨道，请逐项调整".into(),
            );
        };
        let height = tier(q.id).map(|t| t.0).unwrap_or(0);
        if p.max_height > 0 && height < p.max_height {
            if !p.allow_fallback {
                return fail(
                    result,
                    format!("缺少目标 {}P 画质（已禁止回退）", p.max_height),
                );
            }
            result
                .reasons
                .push(format!("目标最高 {}P，实际 {}", p.max_height, q.label));
        }
        if q.video.codec_family != order[0] {
            if !p.allow_fallback {
                return fail(
                    result,
                    format!("目标画质缺少 {}（已禁止回退）", label(order[0])),
                );
            }
            result.reasons.push(format!(
                "该画质缺少 {}，使用 {}",
                label(order[0]),
                label(&q.video.codec_family)
            ));
        }
        result.quality = Some((*q).clone());
    }
    if !include_audio {
        return result;
    }
    let best = |codec: &str| {
        audio
            .iter()
            .filter(|t| t.codec_family == codec)
            .min_by(|a, b| {
                b.bandwidth
                    .total_cmp(&a.bandwidth)
                    .then_with(|| a.codecs.cmp(&b.codecs))
            })
            .cloned()
    };
    result.audio = best(p.audio_codec.key());
    if result.audio.is_none() && p.audio_codec.key() != "aac" && p.allow_fallback {
        result.audio = best("aac");
        if result.audio.is_some() {
            result
                .reasons
                .push(format!("缺少 {}，使用 AAC", label(p.audio_codec.key())));
        }
    }
    if result.audio.is_none() {
        return fail(
            result,
            format!(
                "没有符合偏好的 {} 音轨{}",
                label(p.audio_codec.key()),
                if p.allow_fallback {
                    "或可回退 AAC"
                } else {
                    "（已禁止回退）"
                }
            ),
        );
    }
    result
}
