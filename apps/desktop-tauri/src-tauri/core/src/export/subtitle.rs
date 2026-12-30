//! 字幕归一化、裁剪与 SRT；主字幕与伴随字幕共用。
use crate::{
    algorithms::planner::TimeRange,
    error::{NativeError, Result},
};
use serde_json::Value;

fn timestamp(seconds: f64) -> String {
    let ms = (seconds * 1000.0).floor().max(0.0) as u64;
    format!(
        "{:02}:{:02}:{:02},{:03}",
        ms / 3_600_000,
        ms / 60_000 % 60,
        ms / 1000 % 60,
        ms % 1000
    )
}
pub fn srt(document: &str, range: Option<&TimeRange>) -> Result<String> {
    let value: Value = serde_json::from_str(document)
        .map_err(|_| NativeError::new("INVALID_SUBTITLE", "字幕文件不是有效 JSON"))?;
    let body = value["body"]
        .as_array()
        .ok_or_else(|| NativeError::new("INVALID_SUBTITLE", "字幕文件缺少有效正文"))?;
    let mut lines = Vec::new();
    for cue in body {
        let (Some(mut from), Some(mut to), Some(content)) = (
            cue["from"].as_f64(),
            cue["to"].as_f64(),
            cue["content"].as_str(),
        ) else {
            continue;
        };
        if !from.is_finite() || !to.is_finite() || to <= from {
            continue;
        }
        if let Some(range) = range {
            if to <= range.start_seconds || from >= range.end_seconds {
                continue;
            }
            from = (from - range.start_seconds).max(0.0);
            to = (to - range.start_seconds).min(range.duration_seconds);
            if to <= from {
                continue;
            }
        }
        let content = content.replace("\r\n", "\n").replace('\r', "\n");
        lines.push(format!(
            "{}\n{} --> {}\n{}",
            lines.len() + 1,
            timestamp(from),
            timestamp(to),
            content.trim()
        ));
    }
    if lines.is_empty() {
        return Err(NativeError::new("EMPTY_SUBTITLE", "所选范围内没有字幕内容"));
    }
    Ok(format!("{}\n", lines.join("\n\n")))
}
