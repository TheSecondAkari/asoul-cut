//! B 站外部 JSON 到显式应用模型；关键字段漂移报错，可选预览缺失惰性补齐。
use crate::{
    algorithms::{
        planner::{Owner, Part, Quality, Subtitle, Track, Video},
        sidx::ByteRange,
    },
    error::{NativeError, Result},
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashSet;

pub(super) fn schema() -> NativeError {
    NativeError::new("API_SCHEMA", "B 站数据缺少有效字段，请重新解析")
}
pub(super) fn text(v: &Value) -> Result<String> {
    v.as_str().map(str::to_owned).ok_or_else(schema)
}
pub(super) fn integer(v: &Value) -> Result<u64> {
    v.as_u64()
        .filter(|n| *n > 0 && *n <= 9_007_199_254_740_991)
        .ok_or_else(schema)
}
fn number(v: &Value) -> Result<f64> {
    v.as_f64()
        .filter(|n| n.is_finite() && *n >= 0.0)
        .ok_or_else(schema)
}
fn optional_text(v: &Value) -> Option<String> {
    v.as_str().filter(|s| !s.is_empty()).map(str::to_owned)
}
fn string(v: &Value, fallback: &str) -> String {
    optional_text(v).unwrap_or_else(|| fallback.into())
}
fn ensure_supported_video(view: &Value) -> Result<()> {
    // copyright=2 也用于普通转载；download=0 也不是 PGC 专属标识。
    // 只根据 view 明确指向 B 站官方番剧播放页的跳转识别版权节目，不跟随跳转。
    let official_pgc = view["redirect_url"]
        .as_str()
        .and_then(|s| url::Url::parse(s).ok())
        .is_some_and(|url| {
            matches!(url.scheme(), "http" | "https")
                && matches!(url.host_str(), Some("www.bilibili.com" | "bilibili.com"))
                && url.path().starts_with("/bangumi/play/")
        });
    if official_pgc {
        return Err(NativeError::new(
            "UNSUPPORTED_COPYRIGHT_VIDEO",
            "这是B站官方的版权视频，不支持解析。",
        ));
    }
    Ok(())
}
pub fn valid_bvid(v: &str) -> bool {
    v.len() == 12 && v.starts_with("BV") && v[2..].bytes().all(|b| b.is_ascii_alphanumeric())
}
pub fn canonical(bvid: &str, page: u32) -> Result<String> {
    if !valid_bvid(bvid) || page == 0 {
        return Err(NativeError::new("INVALID_SOURCE", "BV 号或分 P 不合法"));
    }
    Ok(format!(
        "https://www.bilibili.com/video/{bvid}{}",
        if page > 1 {
            format!("?p={page}")
        } else {
            String::new()
        }
    ))
}
pub fn reference(source: &str) -> Result<(String, u32)> {
    let value = source.trim();
    let start = value
        .find("BV")
        .ok_or_else(|| NativeError::new("INVALID_SOURCE", "请输入有效的 BV 号或 B 站视频链接"))?;
    let bvid = value
        .get(start..start + 12)
        .filter(|v| valid_bvid(v))
        .ok_or_else(schema)?
        .to_owned();
    let page = if let Ok(url) = url::Url::parse(value) {
        url.query_pairs()
            .find(|(k, _)| k == "p")
            .and_then(|(_, v)| v.parse::<u32>().ok())
            .filter(|n| *n > 0)
            .unwrap_or(1)
    } else {
        value
            .get(start + 12..)
            .and_then(|s| {
                let mut chars = s.chars();
                if !matches!(chars.next(), Some('-' | '_' | '/'))
                    || !matches!(chars.next(), Some('p' | 'P'))
                {
                    return None;
                }
                chars.as_str().parse::<u32>().ok().filter(|n| *n > 0)
            })
            .unwrap_or(1)
    };
    Ok((bvid, page))
}
pub fn resource(value: &str, domains: &[&str]) -> Result<String> {
    let mut url = url::Url::parse(&if value.starts_with("//") {
        format!("https:{value}")
    } else {
        value.into()
    })
    .map_err(|_| schema())?;
    if url.scheme() == "http" {
        url.set_scheme("https").map_err(|_| schema())?;
    }
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || !url.host_str().is_some_and(|h| {
            domains
                .iter()
                .any(|d| h == *d || h.ends_with(&format!(".{d}")))
        })
    {
        return Err(schema());
    }
    Ok(url.into())
}
// Gregorian civil-date conversion avoids platform-local time in persisted models.
pub(crate) fn iso_date(seconds: u64) -> Option<String> {
    if seconds > 253402300799 {
        return None;
    }
    let z = (seconds / 86400) as i64 + 719468;
    let era = z / 146097;
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let mut year = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = mp + if mp < 10 { 3 } else { -9 };
    year += i64::from(month <= 2);
    Some(format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.000Z",
        seconds / 3600 % 24,
        seconds / 60 % 60,
        seconds % 60
    ))
}
fn parts(view: &Value, title: &str) -> Result<Vec<Part>> {
    if let Some(pages) = view["pages"].as_array().filter(|a| !a.is_empty()) {
        pages
            .iter()
            .map(|p| {
                let page = u32::try_from(integer(&p["page"])?).map_err(|_| schema())?;
                Ok(Part {
                    cid: integer(&p["cid"])?,
                    page,
                    title: string(&p["part"], &format!("P{page}")),
                    duration_seconds: number(&p["duration"])?,
                })
            })
            .collect()
    } else {
        Ok(vec![Part {
            cid: integer(&view["cid"])?,
            page: 1,
            title: title.into(),
            duration_seconds: number(&view["duration"])?,
        }])
    }
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub aid: u64,
    pub parts: Vec<Part>,
    pub cover_url: String,
    pub owner: Owner,
    pub description: Option<String>,
    pub published_at: Option<u64>,
    pub duration_seconds: f64,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Entry {
    pub bvid: String,
    pub title: String,
    pub section: String,
    pub order: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preview: Option<Preview>,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Collection {
    pub id: u64,
    pub mid: u64,
    pub title: String,
    pub total: Option<u64>,
    pub complete: bool,
    pub entries: Vec<Entry>,
}
fn preview(episode: &Value, title: &str) -> Result<Preview> {
    let arc = &episode["arc"];
    ensure_supported_video(episode)?;
    ensure_supported_video(arc)?;
    let mut raw = episode.clone();
    if raw["duration"].is_null() {
        raw["duration"] = arc["duration"].clone();
    }
    let parts = parts(&raw, title)?;
    let duration_seconds = arc["duration"]
        .as_f64()
        .filter(|n| *n > 0.0)
        .unwrap_or_else(|| parts.iter().map(|p| p.duration_seconds).sum());
    Ok(Preview {
        aid: integer(episode.get("aid").unwrap_or(&arc["aid"]))?,
        parts,
        cover_url: optional_text(&arc["pic"])
            .map(|s| resource(&s, &["hdslb.com", "biliimg.com"]))
            .transpose()?
            .unwrap_or_default(),
        owner: Owner {
            mid: integer(&arc["author"]["mid"])?,
            name: text(&arc["author"]["name"])?,
        },
        description: optional_text(&arc["desc"]),
        published_at: arc["pubdate"].as_u64().filter(|n| *n > 0),
        duration_seconds,
    })
}
pub fn collection(season: &Value) -> Result<Collection> {
    let mut entries = Vec::new();
    let mut seen = HashSet::new();
    let mut received = 0;
    let mut invalid = false;
    for section in season["sections"].as_array().into_iter().flatten() {
        for episode in section["episodes"].as_array().into_iter().flatten() {
            received += 1;
            let Some(bvid) = episode["bvid"].as_str().filter(|s| valid_bvid(s)) else {
                invalid = true;
                continue;
            };
            if !seen.insert(bvid.to_owned()) {
                continue;
            }
            let title = string(&episode["title"], bvid);
            entries.push(Entry {
                bvid: bvid.into(),
                section: string(&section["title"], ""),
                order: entries.len() + 1,
                preview: preview(episode, &title).ok(),
                title,
            });
        }
    }
    let total = season["ep_count"].as_u64().filter(|n| *n > 0);
    Ok(Collection {
        id: integer(&season["id"])?,
        mid: integer(&season["mid"])?,
        title: string(&season["title"], "视频合集"),
        total,
        complete: !invalid && total == Some(received),
        entries,
    })
}
pub fn video(view: &Value, bvid: &str, page: u32) -> Result<Video> {
    ensure_supported_video(view)?;
    let title = text(&view["title"])?;
    let parts = parts(view, &title)?;
    let initial = parts
        .iter()
        .find(|p| p.page == page)
        .ok_or_else(|| NativeError::new("INVALID_SOURCE", format!("视频不存在第 {page} 个分 P")))?;
    let (collection, collection_error) = match view.get("ugc_season").filter(|v| !v.is_null()) {
        Some(raw) => match collection(raw) {
            Ok(c) => (Some(c), None),
            Err(_) => (None, Some("合集信息不完整，仍可下载当前视频".into())),
        },
        None => (None, None),
    };
    Ok(Video {
        aid: integer(&view["aid"])?,
        bvid: bvid.into(),
        canonical_url: canonical(bvid, 1)?,
        title,
        cover_url: resource(&text(&view["pic"])?, &["hdslb.com", "biliimg.com"])?,
        owner: Owner {
            mid: integer(&view["owner"]["mid"])?,
            name: text(&view["owner"]["name"])?,
        },
        description: optional_text(&view["desc"]),
        published_at: view["pubdate"]
            .as_u64()
            .filter(|n| *n > 0)
            .and_then(iso_date),
        duration_seconds: view["duration"]
            .as_f64()
            .filter(|n| *n > 0.0)
            .unwrap_or_else(|| parts.iter().map(|p| p.duration_seconds).sum()),
        initial_part_cid: initial.cid,
        parts,
        danmaku_count: view["stat"]["danmaku"].as_u64(),
        collection,
        collection_error,
    })
}
pub fn codec(value: &str) -> Option<&'static str> {
    let v = value.to_lowercase();
    if v.starts_with("avc1") {
        Some("h264")
    } else if v.starts_with("hev1") || v.starts_with("hvc1") {
        Some("hevc")
    } else if v.starts_with("av01") {
        Some("av1")
    } else if v.contains("flac") {
        Some("flac")
    } else if v.starts_with("ec-3") {
        Some("ec3")
    } else if v.starts_with("mp4a") {
        Some("aac")
    } else {
        None
    }
}
fn range(v: &Value) -> Result<ByteRange> {
    let s = v.as_str().ok_or_else(schema)?;
    let (a, b) = s.split_once('-').ok_or_else(schema)?;
    let start = a.parse::<u64>().map_err(|_| schema())?;
    let end = b.parse::<u64>().map_err(|_| schema())?;
    if start > end || end > 9_007_199_254_740_991 {
        return Err(schema());
    }
    Ok(ByteRange { start, end })
}
/// 媒体地址只做与下载层一致的协议与公网校验，域名不设白名单：
/// B 站签名 playurl 会轮换 CDN（含第三方 PCDN），逐个白名单会导致整轨失败。
fn media_url(value: &str) -> Result<String> {
    let value = if value.starts_with("//") {
        format!("https:{value}")
    } else {
        value.to_owned()
    };
    let mut url = url::Url::parse(&value).map_err(|_| schema())?;
    if url.scheme() == "http" {
        url.set_scheme("https").map_err(|_| schema())?;
    }
    crate::http::policy::media(url.as_str()).map_err(|_| schema())?;
    Ok(url.into())
}
pub fn track(v: &Value) -> Result<Track> {
    let codecs = text(&v["codecs"])?;
    let family = codec(&codecs)
        .ok_or_else(|| NativeError::new("UNSUPPORTED_CODEC", "暂不支持该媒体编码"))?;
    let base = v.get("segment_base").unwrap_or(&v["SegmentBase"]);
    let initialization_range = range(
        base.get("initialization")
            .unwrap_or(&base["Initialization"]),
    )?;
    let index_range = range(base.get("index_range").unwrap_or(&base["indexRange"]))?;
    if initialization_range.start != 0 || initialization_range.end >= index_range.start {
        return Err(NativeError::new(
            "API_SCHEMA",
            "暂不支持非连续的 DASH 初始化段与索引",
        ));
    }
    let mut urls = Vec::new();
    for raw in v
        .get("base_url")
        .or_else(|| v.get("baseUrl"))
        .into_iter()
        .chain(
            v.get("backup_url")
                .or_else(|| v.get("backupUrl"))
                .and_then(Value::as_array)
                .into_iter()
                .flatten(),
        )
    {
        let Some(raw) = raw.as_str().filter(|s| !s.is_empty()) else {
            continue;
        };
        // 候选地址可能指向会变化的 CDN（含第三方 PCDN）；单个地址不合法时只跳过
        // 该候选，不能整条轨道失败，否则整个视频都会报“缺少有效字段”。
        let Ok(url) = media_url(raw) else {
            continue;
        };
        if !urls.contains(&url) {
            urls.push(url);
        }
    }
    if urls.is_empty() {
        return Err(schema());
    }
    Ok(Track {
        id: u32::try_from(integer(&v["id"])?).map_err(|_| schema())?,
        urls,
        bandwidth: number(&v["bandwidth"])?,
        codecs,
        codec_family: family.into(),
        width: v["width"].as_u64().and_then(|n| n.try_into().ok()),
        height: v["height"].as_u64().and_then(|n| n.try_into().ok()),
        frame_rate: v
            .get("frame_rate")
            .or_else(|| v.get("frameRate"))
            .and_then(|n| {
                n.as_f64()
                    .or_else(|| n.as_str().and_then(|s| s.parse().ok()))
            })
            .filter(|n| n.is_finite()),
        initialization_range,
        index_range,
    })
}
pub fn track_key(t: &Track) -> String {
    format!(
        "{}:{}:{}:{}:{}:{}:{}",
        t.id,
        t.codec_family,
        t.codecs.to_lowercase(),
        t.bandwidth,
        t.width.map(|n| n.to_string()).unwrap_or_default(),
        t.height.map(|n| n.to_string()).unwrap_or_default(),
        t.frame_rate.map(|n| n.to_string()).unwrap_or_default()
    )
}
fn quality_label(id: u32) -> Option<&'static str> {
    Some(match id {
        127 => "8K 超高清",
        126 => "杜比视界",
        125 => "HDR 真彩",
        120 => "4K 超清",
        116 => "1080P 60帧",
        112 => "1080P 高码率",
        80 => "1080P 高清",
        74 => "720P 60帧",
        64 => "720P 准高清",
        32 => "480P 标清",
        16 => "360P 流畅",
        6 => "240P 极速",
        _ => return None,
    })
}
pub fn subtitles(player: &Value) -> Vec<Subtitle> {
    player["subtitle"]["subtitles"]
        .as_array()
        .into_iter()
        .flatten()
        .enumerate()
        .filter_map(|(i, s)| {
            let url = resource(s["subtitle_url"].as_str()?, &["hdslb.com", "biliapi.net"]).ok()?;
            let ai = s["subtitle_type"].as_u64() == Some(3)
                || (s["subtitle_type"].as_u64() != Some(1)
                    && url.starts_with("https://aisubtitle.hdslb.com/"));
            Some(Subtitle {
                id: optional_text(&s["id_str"])
                    .or_else(|| s["id"].as_u64().map(|n| n.to_string()))
                    .or_else(|| optional_text(&s["lan"]))
                    .unwrap_or_else(|| i.to_string()),
                language: string(&s["lan"], "unknown"),
                label: optional_text(&s["lan_doc"])
                    .or_else(|| optional_text(&s["lan"]))
                    .unwrap_or_else(|| "字幕".into()),
                url,
                source_kind: if s["subtitle_type"].as_u64() == Some(1) {
                    "user"
                } else if ai {
                    if s["ai_type"].as_u64() == Some(1) {
                        "ai-translate"
                    } else {
                        "ai-transcribe"
                    }
                } else {
                    "unknown"
                }
                .into(),
            })
        })
        .collect()
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Playable {
    pub video: Video,
    pub part: Part,
    pub qualities: Vec<Quality>,
    pub audio_tracks: Vec<Track>,
    pub subtitles: Vec<Subtitle>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subtitle_error: Option<String>,
}
impl Playable {
    /// 弹幕只依赖分 P 元数据；不请求播放地址或字幕清单。
    pub fn metadata_only(video: Video, part: Part) -> Self {
        Self {
            video,
            part,
            qualities: Vec::new(),
            audio_tracks: Vec::new(),
            subtitles: Vec::new(),
            subtitle_error: None,
        }
    }
}
pub fn playable(
    video: Video,
    part: Part,
    play: &Value,
    player: &Value,
    subtitle_error: Option<String>,
    allow_empty: bool,
) -> Result<Playable> {
    let mut qualities = Vec::new();
    for raw in play["dash"]["video"].as_array().into_iter().flatten() {
        if !matches!(
            raw["codecs"].as_str().and_then(codec),
            Some("h264" | "hevc" | "av1")
        ) {
            continue;
        }
        let video = track(raw)?;
        let label = play["support_formats"]
            .as_array()
            .into_iter()
            .flatten()
            .find(|f| f["quality"].as_u64() == Some(video.id as u64))
            .and_then(|f| {
                optional_text(&f["new_description"]).or_else(|| optional_text(&f["display_desc"]))
            })
            .unwrap_or_else(|| {
                quality_label(video.id)
                    .map(str::to_owned)
                    .unwrap_or_else(|| {
                        format!(
                            "{}P",
                            video
                                .height
                                .map(|n| n.to_string())
                                .unwrap_or_else(|| "?".into())
                        )
                    })
            });
        qualities.push(Quality {
            key: track_key(&video),
            id: video.id,
            label,
            access: if video.id >= 112 {
                "vip"
            } else if video.id >= 64 {
                "login"
            } else {
                "free"
            }
            .into(),
            video,
        });
    }
    qualities.sort_by(|a, b| {
        b.id.cmp(&a.id)
            .then_with(|| b.video.bandwidth.total_cmp(&a.video.bandwidth))
    });
    if qualities.is_empty() && !allow_empty {
        return Err(NativeError::new(
            "NO_VIDEO_TRACK",
            "该分 P 没有当前版本支持的视频轨道",
        ));
    }
    let mut raw_audio: Vec<&Value> = play["dash"]["audio"]
        .as_array()
        .into_iter()
        .flatten()
        .collect();
    if let Some(raw) = play["dash"]["flac"].get("audio").filter(|v| !v.is_null()) {
        raw_audio.push(raw);
    }
    if let Some(raw) = play["dash"]["dolby"].get("audio").filter(|v| !v.is_null()) {
        if let Some(array) = raw.as_array() {
            raw_audio.extend(array);
        } else {
            raw_audio.push(raw);
        }
    }
    let mut audio_tracks = raw_audio
        .into_iter()
        .filter(|v| {
            matches!(
                v["codecs"].as_str().and_then(codec),
                Some("aac" | "flac" | "ec3")
            )
        })
        .map(track)
        .collect::<Result<Vec<_>>>()?;
    audio_tracks.sort_by(|a, b| b.bandwidth.total_cmp(&a.bandwidth));
    if audio_tracks.is_empty() {
        return Err(NativeError::new(
            "NO_AUDIO_TRACK",
            "该视频没有当前版本支持的 AAC、FLAC 或杜比音轨",
        ));
    }
    Ok(Playable {
        video,
        part,
        qualities,
        audio_tracks,
        subtitles: subtitles(player),
        subtitle_error,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn official_pgc_is_rejected_without_blocking_normal_reposts() {
        // BV1utJk6XEsw 的 view 实际返回这个官方剧集跳转。
        let pgc = json!({
            "redirect_url": "https://www.bilibili.com/bangumi/play/ep6859754",
            "copyright": 2,
            "rights": {"download": 0}
        });
        let error = video(&pgc, "BV1utJk6XEsw", 1).err().unwrap();
        assert_eq!(error.code, "UNSUPPORTED_COPYRIGHT_VIDEO");
        assert_eq!(error.message, "这是B站官方的版权视频，不支持解析。");
        // 合集预览中的同一标识不可成为绕过 view 校验的有效缓存。
        assert_eq!(
            preview(&json!({"arc": pgc}), "PGC").err().unwrap().code,
            "UNSUPPORTED_COPYRIGHT_VIDEO"
        );
        // copyright=2 单独不是版权节目标识；关闭下载权限也不能误拦 UGC。
        let mut ugc = json!({
            "aid": 170001, "title": "字幕君交流场所", "cid": 1, "duration": 10,
            "pic": "https://i1.hdslb.com/bfs/archive/test.jpg",
            "owner": {"mid": 2, "name": "碧诗"},
            "copyright": 2, "rights": {"download": 0}
        });
        assert!(video(&ugc, "BV1xx411c7mD", 1).is_ok());
        for redirect in [
            "",
            "invalid-url",
            "https://www.bilibili.com/video/BV1xx411c7mD",
            "https://example.com/bangumi/play/ep6859754",
            "https://www.bilibili.com.evil.test/bangumi/play/ep6859754",
        ] {
            ugc["redirect_url"] = json!(redirect);
            assert!(video(&ugc, "BV1xx411c7mD", 1).is_ok(), "{redirect}");
        }
        ugc["redirect_url"] = json!("http://www.bilibili.com/bangumi/play/ep6859754?from=test");
        assert_eq!(
            video(&ugc, "BV1xx411c7mD", 1).err().unwrap().code,
            "UNSUPPORTED_COPYRIGHT_VIDEO"
        );
    }
    #[test]
    fn reference_codec_and_track_contracts() {
        assert_eq!(
            reference("BV1xx411c7mD-P2").unwrap(),
            ("BV1xx411c7mD".into(), 2)
        );
        assert_eq!(
            reference("https://www.bilibili.com/video/BV1xx411c7mD?p=3")
                .unwrap()
                .1,
            3
        );
        assert_eq!(iso_date(0).unwrap(), "1970-01-01T00:00:00.000Z");
        assert_eq!(iso_date(1704067200).unwrap(), "2024-01-01T00:00:00.000Z");
        let raw = json!({"id":80,"codecs":"avc1.640028","bandwidth":1000,"baseUrl":"https://a.bilivideo.com/test","SegmentBase":{"Initialization":"0-99","indexRange":"100-199"}});
        let t = track(&raw).unwrap();
        assert_eq!(track_key(&t), "80:h264:avc1.640028:1000:::");
        // 媒体域名不再按后缀白名单收窄：未知公网 CDN 放行，内网与回环仍拒绝。
        let seg = |url: &str| {
            json!({"id":80,"codecs":"avc1.640028","bandwidth":1000,"base_url":url,
                "segment_base":{"initialization":"0-99","index_range":"100-199"}})
        };
        assert!(track(&seg("https://edge.mountaintoys.cn/media")).is_ok());
        assert!(track(&seg("https://127.0.0.1/media")).is_err());
        assert!(track(&seg("https://192.168.1.10/media")).is_err());
        assert_eq!(subtitles(&json!({"subtitle":{"subtitles":[{"subtitle_url":"//aisubtitle.hdslb.com/x","lan":"zh","ai_type":1}]}}))[0].source_kind,"ai-translate");
    }
    #[test]
    fn dash_segment_variants_are_distinguishable() {
        let base = |seg: serde_json::Value| {
            json!({"id":80,"codecs":"avc1.640028","bandwidth":1000,
                "base_url":"https://a.bilivideo.com/test","segment_base":seg})
        };
        // 驼峰字段与下划线字段等价。
        let camel = track(&base(
            json!({"Initialization":"0-99","indexRange":"100-199"}),
        ))
        .unwrap();
        assert_eq!(camel.initialization_range.end, 99);
        assert_eq!(camel.index_range.start, 100);
        // 初始化段与索引重叠、或初始化不从 0 开始，必须给出明确的 API_SCHEMA。
        let overlap = track(&base(
            json!({"initialization":"0-150","index_range":"100-199"}),
        ))
        .err()
        .unwrap();
        assert_eq!(overlap.code, "API_SCHEMA");
        assert!(overlap.message.contains("非连续"));
        let offset = track(&base(
            json!({"initialization":"100-199","index_range":"200-299"}),
        ))
        .err()
        .unwrap();
        assert_eq!(offset.code, "API_SCHEMA");
        // 未知编码不落到通用解析错误。
        let codec = track(&base(
            json!({"initialization":"0-99","index_range":"100-199"}),
        ));
        assert!(codec.is_ok());
        let unsupported = track(&json!({"id":80,"codecs":"vp09.00.10.08","bandwidth":1,
            "base_url":"https://a.bilivideo.com/t","segment_base":{"initialization":"0-9","index_range":"10-19"}}))
        .err()
        .unwrap();
        assert_eq!(unsupported.code, "UNSUPPORTED_CODEC");
        // 缺 init 或索引字段属于 schema 错误，而不是 panic 或误判支持。
        assert_eq!(
            track(&base(json!({"initialization":"0-99"})))
                .err()
                .unwrap()
                .code,
            "API_SCHEMA"
        );
    }
}
