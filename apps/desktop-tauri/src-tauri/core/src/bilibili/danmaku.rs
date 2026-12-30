//! 当前池与历史月份共用 B 站门控；protobuf 最小 wire 解码与 XML/ASS 保持旧版语义。
use super::Bilibili;
use crate::{
    algorithms::planner::TimeRange,
    error::{NativeError, Result},
    http::Http,
    jobs::Job,
};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    pub id: String,
    pub progress_seconds: f64,
    pub mode: i64,
    pub font_size: i64,
    pub color: u32,
    pub mid_hash: String,
    pub content: String,
    pub ctime: i64,
    pub pool: i64,
}
fn invalid() -> NativeError {
    NativeError::new("INVALID_DANMAKU", "弹幕 protobuf 响应格式无效或不完整")
}
struct Reader<'a> {
    bytes: &'a [u8],
    offset: usize,
}
impl<'a> Reader<'a> {
    fn new(bytes: &'a [u8]) -> Self {
        Self { bytes, offset: 0 }
    }
    fn varint(&mut self) -> Result<u64> {
        let mut value = 0;
        for shift in (0..70).step_by(7) {
            let byte = *self.bytes.get(self.offset).ok_or_else(invalid)?;
            self.offset += 1;
            if shift == 63 && byte > 1 {
                return Err(invalid());
            }
            value |= u64::from(byte & 127) << shift;
            if byte & 128 == 0 {
                return Ok(value);
            }
        }
        Err(invalid())
    }
    fn tag(&mut self) -> Result<Option<(u64, u8)>> {
        if self.offset == self.bytes.len() {
            return Ok(None);
        }
        let tag = self.varint()?;
        if tag >> 3 == 0 {
            return Err(invalid());
        }
        Ok(Some((tag >> 3, (tag & 7) as u8)))
    }
    fn data(&mut self) -> Result<&'a [u8]> {
        let len = usize::try_from(self.varint()?).map_err(|_| invalid())?;
        let end = self.offset.checked_add(len).ok_or_else(invalid)?;
        let data = self.bytes.get(self.offset..end).ok_or_else(invalid)?;
        self.offset = end;
        Ok(data)
    }
    fn text(&mut self) -> Result<String> {
        Ok(String::from_utf8_lossy(self.data()?).into_owned())
    }
    fn skip(&mut self, wire: u8) -> Result<()> {
        match wire {
            0 => {
                self.varint()?;
            }
            2 => {
                self.data()?;
            }
            _ => return Err(invalid()),
        }
        Ok(())
    }
}
fn element(bytes: &[u8]) -> Result<Option<Item>> {
    let mut r = Reader::new(bytes);
    let mut item = Item {
        id: String::new(),
        progress_seconds: 0.0,
        mode: 0,
        font_size: 0,
        color: 0,
        mid_hash: String::new(),
        content: String::new(),
        ctime: 0,
        pool: 0,
    };
    let mut numeric_id = 0;
    let mut progress = None;
    while let Some((field, wire)) = r.tag()? {
        match (field, wire) {
            (1, 0) => numeric_id = r.varint()?,
            (2, 0) => progress = Some(r.varint()?),
            (3, 0) => item.mode = r.varint()? as i64,
            (4, 0) => item.font_size = r.varint()? as i64,
            (5, 0) => item.color = r.varint()? as u32,
            (6, 2) => item.mid_hash = r.text()?,
            (7, 2) => item.content = r.text()?,
            (8, 0) => item.ctime = r.varint()? as i64,
            (11, 0) => item.pool = r.varint()? as i64,
            (12, 2) => item.id = r.text()?,
            _ => r.skip(wire)?,
        }
    }
    let Some(progress) = progress.filter(|_| !item.content.is_empty()) else {
        return Ok(None);
    };
    item.progress_seconds = progress as f64 / 1000.0;
    if item.id.is_empty() {
        item.id = if numeric_id != 0 {
            numeric_id.to_string()
        } else {
            format!("{progress}-{}", item.mid_hash)
        };
    }
    Ok(Some(item))
}
pub fn decode(bytes: &[u8]) -> Result<Vec<Item>> {
    let mut r = Reader::new(bytes);
    let mut items = Vec::new();
    while let Some((field, wire)) = r.tag()? {
        if field == 1 && wire == 2 {
            if let Some(item) = element(r.data()?)? {
                items.push(item);
            }
        } else {
            r.skip(wire)?;
        }
    }
    Ok(items)
}
pub struct FetchOptions<'a> {
    pub cid: u64,
    pub duration: f64,
    pub referer: &'a str,
    /// 只抓取与时间区间相交的分段；为空时抓取整条轨道。
    pub range: Option<&'a TimeRange>,
}
impl Bilibili {
    pub async fn danmaku(
        &self,
        http: &Http,
        job: &Job,
        options: FetchOptions<'_>,
        on_progress: impl Fn(usize, usize) + Send + Sync,
    ) -> Result<Vec<Item>> {
        let FetchOptions {
            cid,
            duration,
            referer,
            range,
        } = options;
        if cid == 0 || !duration.is_finite() || duration <= 0.0 || duration > 31.0 * 86400.0 {
            return Err(invalid());
        }
        let segments = ((duration / 360.0).ceil() as usize).max(1);
        let (first, last) = match range {
            Some(range) => {
                let start = range.start_seconds.clamp(0.0, duration);
                let end = range.end_seconds.clamp(start, duration);
                (
                    ((start / 360.0) as usize + 1).min(segments),
                    ((end / 360.0) as usize + 1).min(segments),
                )
            }
            None => (1, segments),
        };
        let total = last - first + 1;
        let urls = (first..=last).map(|n| format!("https://api.bilibili.com/x/v2/dm/web/seg.so?type=1&oid={cid}&segment_index={n}")).collect::<Vec<_>>();
        let mut ids = HashSet::new();
        let mut items = Vec::new();
        for (n, url) in urls.iter().enumerate() {
            let bytes = self.protobuf(http, job, url.clone(), referer).await?;
            for item in decode(&bytes)? {
                if ids.insert(item.id.clone()) {
                    items.push(item);
                }
            }
            on_progress(n + 1, total);
        }
        items.sort_by(|a, b| a.progress_seconds.total_cmp(&b.progress_seconds));
        Ok(items)
    }
}
pub fn select(items: &[Item], range: Option<&TimeRange>) -> Vec<Item> {
    items
        .iter()
        .filter(|i| {
            (1..=6).contains(&i.mode)
                && range.is_none_or(|r| {
                    i.progress_seconds >= r.start_seconds - 0.05
                        && i.progress_seconds <= r.end_seconds + 0.05
                })
        })
        .map(|i| {
            let mut i = i.clone();
            if let Some(r) = range {
                i.progress_seconds = (i.progress_seconds - r.start_seconds).max(0.0);
            }
            i
        })
        .collect()
}
pub fn xml(items: &[Item], range: Option<&TimeRange>) -> String {
    let mut lines = vec![
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>".into(),
        "<i>".into(),
        "<chatid>0</chatid>".into(),
        "<mission>0</mission>".into(),
        "<maxlimit>0</maxlimit>".into(),
        "<state>0</state>".into(),
        "<real_name>0</real_name>".into(),
        "<source>k-v</source>".into(),
    ];
    for i in select(items, range) {
        let content = i
            .content
            .replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;");
        // protobuf 字符串也可能含引号；属性额外转义，正常数据与旧输出一致。
        let attribute = format!(
            "{:.3},{},{},{},{},{},{},{}",
            i.progress_seconds, i.mode, i.font_size, i.color, i.ctime, i.pool, i.mid_hash, i.id
        )
        .replace('&', "&amp;")
        .replace('"', "&quot;")
        .replace('<', "&lt;");
        lines.push(format!("  <d p=\"{attribute}\">{content}</d>"));
    }
    lines.push("</i>".into());
    lines.join("\n")
}
fn width(content: &str, size: f64) -> f64 {
    let units: f64 = content.chars().map(|c| if matches!(c as u32,
        0x1100..=0x115f | 0x2e80..=0x303e | 0x3041..=0x33ff | 0x3400..=0x4dbf | 0x4e00..=0x9fff | 0xa000..=0xa4cf |
        0xac00..=0xd7a3 | 0xf900..=0xfaff | 0xfe30..=0xfe4f | 0xff00..=0xff6f | 0xffe0..=0xffe6) { 1.0 } else { 0.55 }).sum();
    size.max(units * size)
}
fn time(seconds: f64) -> String {
    let cs = (seconds * 100.0).round().max(0.0) as u64;
    format!(
        "{}:{:02}:{:02}.{:02}",
        cs / 360000,
        cs / 6000 % 60,
        cs / 100 % 60,
        cs % 100
    )
}
pub fn ass(items: &[Item], range: Option<&TimeRange>) -> String {
    let mut lanes = vec![(0.0, 0.0); ((480.0_f64 - 24.0) / (31.0 * 1.15)).floor() as usize];
    let mut body = Vec::new();
    for i in select(items, range) {
        let size = (if i.font_size > 0 {
            i.font_size as f64
        } else {
            25.0
        } * 1.25)
            .round();
        let start = i.progress_seconds;
        let fixed = i.mode == 4 || i.mode == 5;
        let order: Vec<_> = if i.mode == 4 {
            (0..lanes.len()).rev().collect()
        } else {
            (0..lanes.len()).collect()
        };
        let Some(n) = order
            .into_iter()
            .find(|n| lanes[*n].0 <= start && lanes[*n].1 <= start)
        else {
            continue;
        };
        let y = 12.0 + 31.0 * 1.15 * (n as f64 + 0.5);
        // 替换连续换行为一个空格，与旧 ASS 相同。
        let mut text = String::new();
        let mut newline = false;
        for ch in i.content.chars() {
            if ch == '\r' || ch == '\n' {
                if !newline {
                    text.push(' ');
                }
                newline = true;
            } else {
                newline = false;
                text.push(match ch {
                    '{' => '(',
                    '}' => ')',
                    _ => ch,
                });
            }
        }
        let tag;
        let end;
        if fixed {
            end = start + 5.0;
            lanes[n].1 = end;
            tag = if i.mode == 5 {
                format!("{{\\an8\\pos(426,{})}}", (y - 15.5).round())
            } else {
                format!("{{\\an2\\pos(426,{})}}", (y + 15.5).round())
            };
        } else {
            let raw_width = width(&i.content, size);
            lanes[n].0 = start + raw_width / ((852.0 + raw_width) / 8.0) + 0.25;
            let rendered_width = width(text.trim(), size);
            end = start + 8.0;
            tag = format!(
                "{{\\an2\\move({},{},{},{},0,8000)}}",
                852.0 + rendered_width / 2.0,
                y.round(),
                -rendered_width / 2.0,
                y.round()
            );
        }
        body.push((
            start,
            format!(
                "Dialogue: 0,{},{},Danmaku,,0,0,0,,{tag}{}",
                time(start),
                time(end),
                text.trim()
            ),
        ));
    }
    body.sort_by(|a, b| a.0.total_cmp(&b.0));
    let header = "[Script Info]\n; 由 asoul-cut 根据 B 站弹幕生成\nScriptType: v4.00+\nPlayResX: 852\nPlayResY: 480\nScaledBorderAndShadow: yes\nWrapStyle: 2\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Danmaku,Microsoft YaHei,31,&H00FFFFFF,&H000000FF,&H00100E0E,&H64000000,0,0,0,0,100,100,0,0,1,1.6,0,2,0,0,0,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text";
    std::iter::once(header.to_owned())
        .chain(body.into_iter().map(|(_, line)| line))
        .collect::<Vec<_>>()
        .join("\n")
}
