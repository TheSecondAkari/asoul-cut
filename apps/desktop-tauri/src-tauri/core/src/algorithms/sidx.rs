//! ISO BMFF sidx 与独立轨道切片计划。保持 JS 安全整数与九位时间精度。
use crate::error::{NativeError, Result};
use serde::{Deserialize, Serialize};
const SAFE: u64 = 9_007_199_254_740_991;

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
pub struct ByteRange {
    pub start: u64,
    pub end: u64,
}
impl ByteRange {
    pub fn bytes(self) -> Result<u64> {
        self.end
            .checked_sub(self.start)
            .and_then(|v| v.checked_add(1))
            .filter(|_| self.end <= SAFE)
            .ok_or_else(|| invalid("字节范围无效"))
    }
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Segment {
    pub start_seconds: f64,
    pub end_seconds: f64,
    pub duration_seconds: f64,
    pub byte_range: ByteRange,
    pub starts_with_sap: bool,
    pub sap_type: u8,
    pub sap_delta_seconds: f64,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SidxIndex {
    pub segments: Vec<Segment>,
    pub head_range: ByteRange,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Boundaries {
    pub start_times: Vec<f64>,
    pub end_times: Vec<f64>,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipTrackPlan {
    pub head_range: ByteRange,
    pub media_range: ByteRange,
    pub ffmpeg_start_seconds: f64,
    pub ffmpeg_duration_seconds: f64,
    pub download_bytes: u64,
}
fn invalid(message: &str) -> NativeError {
    NativeError::new("INVALID_SIDX", message)
}
fn rounded(value: f64) -> f64 {
    (value * 1e9).round() / 1e9
}
fn safe_add(a: u64, b: u64) -> Result<u64> {
    a.checked_add(b)
        .filter(|v| *v <= SAFE)
        .ok_or_else(|| invalid("sidx 数值超出安全范围"))
}
struct Reader<'a> {
    bytes: &'a [u8],
    position: usize,
}
impl Reader<'_> {
    fn read<const N: usize>(&mut self) -> Result<[u8; N]> {
        let end = self
            .position
            .checked_add(N)
            .ok_or_else(|| invalid("sidx 偏移无效"))?;
        let bytes = self
            .bytes
            .get(self.position..end)
            .ok_or_else(|| invalid("sidx 数据不完整"))?;
        self.position = end;
        bytes.try_into().map_err(|_| invalid("sidx 数据不完整"))
    }
    fn u32(&mut self) -> Result<u32> {
        Ok(u32::from_be_bytes(self.read()?))
    }
    fn u64(&mut self) -> Result<u64> {
        let value = u64::from_be_bytes(self.read()?);
        if value > SAFE {
            return Err(invalid("sidx 64 位数值超出安全范围"));
        }
        Ok(value)
    }
}

/// buffer 为从资源第 0 字节开始读取的头部（与现 TS 入口一致）。
pub fn parse(buffer: &[u8], range: ByteRange) -> Result<SidxIndex> {
    range.bytes()?;
    let start = usize::try_from(range.start).map_err(|_| invalid("sidx 偏移无效"))?;
    let mut reader = Reader {
        bytes: buffer,
        position: start,
    };
    let size32 = reader.u32()?;
    if reader.read::<4>()? != *b"sidx" {
        return Err(invalid("预期 sidx box"));
    }
    let size = match size32 {
        0 => range.bytes()?,
        1 => reader.u64()?,
        n => u64::from(n),
    };
    if size < 8 {
        return Err(invalid("sidx box 大小无效"));
    }
    let box_end = safe_add(range.start, size - 1)?;
    if box_end > range.end {
        return Err(invalid("sidx box 大小无效"));
    }
    // 后续读取限于 box 内，不能从 HTTP range 的 padding 偷读引用表。
    let limit = usize::try_from(box_end + 1).map_err(|_| invalid("sidx 偏移无效"))?;
    reader.bytes = buffer
        .get(..limit)
        .ok_or_else(|| invalid("sidx 数据不完整"))?;
    let version = reader.read::<4>()?[0];
    reader.u32()?;
    let timescale = reader.u32()?;
    if timescale == 0 {
        return Err(invalid("sidx timescale 无效"));
    }
    let (earliest, first_offset) = match version {
        0 => (u64::from(reader.u32()?), u64::from(reader.u32()?)),
        1 => (reader.u64()?, reader.u64()?),
        _ => return Err(invalid("不支持的 sidx 版本")),
    };
    reader.read::<2>()?;
    let count = u16::from_be_bytes(reader.read()?);
    let mut time = earliest as f64 / timescale as f64;
    let mut offset = safe_add(safe_add(box_end, 1)?, first_offset)?;
    let mut segments = Vec::with_capacity(count as usize);
    for _ in 0..count {
        let reference = reader.u32()?;
        let size = u64::from(reference & 0x7fff_ffff);
        let duration = reader.u32()?;
        let sap = reader.u32()?;
        if reference >> 31 != 0 || size == 0 || duration == 0 {
            return Err(invalid("暂不支持分层或空 sidx 引用"));
        }
        let next = safe_add(offset, size)?;
        let seconds = duration as f64 / timescale as f64;
        segments.push(Segment {
            start_seconds: rounded(time),
            end_seconds: rounded(time + seconds),
            duration_seconds: rounded(seconds),
            byte_range: ByteRange {
                start: offset,
                end: next - 1,
            },
            starts_with_sap: sap >> 31 != 0,
            sap_type: ((sap >> 28) & 7) as u8,
            sap_delta_seconds: rounded((sap & 0x0fff_ffff) as f64 / timescale as f64),
        });
        time += seconds;
        offset = next;
    }
    if segments.is_empty() {
        return Err(invalid("sidx 不包含媒体分段"));
    }
    Ok(SidxIndex {
        segments,
        head_range: ByteRange {
            start: 0,
            end: range.end,
        },
    })
}
fn validate_index(index: &SidxIndex) -> Result<()> {
    index.head_range.bytes()?;
    if index.segments.is_empty() {
        return Err(invalid("sidx 不包含媒体分段"));
    }
    for (position, segment) in index.segments.iter().enumerate() {
        segment.byte_range.bytes()?;
        if !segment.start_seconds.is_finite()
            || !segment.end_seconds.is_finite()
            || segment.start_seconds < 0.0
            || segment.end_seconds <= segment.start_seconds
            || !segment.duration_seconds.is_finite()
            || segment.duration_seconds <= 0.0
        {
            return Err(invalid("sidx 分段时间无效"));
        }
        if position > 0 {
            let previous = &index.segments[position - 1];
            if safe_add(previous.byte_range.end, 1)? != segment.byte_range.start
                || (previous.end_seconds - segment.start_seconds).abs() > 1e-8
            {
                return Err(invalid("sidx 分段范围不连续"));
            }
        }
    }
    Ok(())
}
pub fn boundaries(index: &SidxIndex) -> Result<Boundaries> {
    validate_index(index)?;
    let mut times: Vec<_> = index
        .segments
        .iter()
        .map(|s| s.start_seconds)
        .chain(index.segments.last().map(|s| s.end_seconds))
        .filter(|t| t.is_finite())
        .collect();
    times.sort_by(f64::total_cmp);
    times.dedup();
    if times.len() < 2 {
        return Err(invalid("sidx 中没有足够的可选时间点"));
    }
    Ok(Boundaries {
        start_times: times[..times.len() - 1].to_vec(),
        end_times: times[1..].to_vec(),
    })
}
pub fn clip(index: &SidxIndex, start: f64, end: f64, video: bool) -> Result<ClipTrackPlan> {
    validate_index(index)?;
    if !start.is_finite() || !end.is_finite() || start < 0.0 || end <= start {
        return Err(invalid("截取时间范围无效"));
    }
    let last = index
        .segments
        .last()
        .ok_or_else(|| invalid("sidx 不包含媒体分段"))?;
    if start < index.segments[0].start_seconds || start >= last.end_seconds {
        return Err(invalid("sidx 中没有覆盖截取起点的媒体分段"));
    }
    let nodes: Vec<_> = index
        .segments
        .iter()
        .map(|s| (s.start_seconds, s.byte_range.start))
        .chain(std::iter::once((
            last.end_seconds,
            safe_add(last.byte_range.end, 1)?,
        )))
        .collect();
    let mut first = nodes
        .iter()
        .position(|n| n.0 > start)
        .unwrap_or(nodes.len() - 1)
        .saturating_sub(1);
    if video {
        first = first.saturating_sub(3);
    }
    let final_index = nodes
        .iter()
        .position(|n| n.0 >= end)
        .unwrap_or(nodes.len() - 1);
    if final_index <= first {
        return Err(invalid("sidx 中没有覆盖截取范围的媒体分段"));
    }
    let media = ByteRange {
        start: nodes[first].1,
        end: nodes[final_index].1 - 1,
    };
    let duration = rounded(end.min(nodes[final_index].0) - start);
    if duration <= 0.0 {
        return Err(invalid("sidx 生成的下载计划无效"));
    }
    Ok(ClipTrackPlan {
        head_range: index.head_range,
        media_range: media,
        ffmpeg_start_seconds: rounded(start - nodes[first].0),
        ffmpeg_duration_seconds: duration,
        download_bytes: safe_add(index.head_range.bytes()?, media.bytes()?)?,
    })
}
pub fn parse_range(value: &str) -> Result<ByteRange> {
    let (start, end) = value
        .split_once('-')
        .ok_or_else(|| invalid("无效字节范围"))?;
    if start.is_empty()
        || end.is_empty()
        || !start.bytes().chain(end.bytes()).all(|b| b.is_ascii_digit())
    {
        return Err(invalid("无效字节范围"));
    }
    let range = ByteRange {
        start: start.parse().map_err(|_| invalid("无效字节范围"))?,
        end: end.parse().map_err(|_| invalid("无效字节范围"))?,
    };
    range.bytes()?;
    Ok(range)
}
