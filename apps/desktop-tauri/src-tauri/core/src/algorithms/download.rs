//! download checkpoint v1 的分块布局、UTF-16 FNV 指纹与兼容读取。
use super::sidx::ByteRange;
use crate::error::{NativeError, Result};
use serde::{Deserialize, Serialize};

const MIB: u64 = 1024 * 1024;
const GIB: u64 = 1024 * MIB;
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
pub struct Chunk {
    pub index: usize,
    pub start: u64,
    pub end: u64,
    pub filename: String,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Checkpoint {
    pub version: u32,
    pub fingerprint: String,
    pub resource_bytes: u64,
    pub range: ByteRange,
    pub chunks: Vec<Chunk>,
    pub completed: Vec<usize>,
}
pub fn fingerprint(value: &str) -> String {
    let hash = value.encode_utf16().fold(2166136261u32, |hash, unit| {
        (hash ^ u32::from(unit)).wrapping_mul(16777619)
    });
    format!("{hash:08x}")
}
pub fn chunks(range: ByteRange, prefix: &str) -> Result<Vec<Chunk>> {
    let total = range.bytes()?;
    if total > crate::http::policy::MAX_BYTES
        || prefix.is_empty()
        || !prefix
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
    {
        return Err(NativeError::new(
            "INVALID_CHUNKS",
            "下载分块范围或内部前缀无效",
        ));
    }
    let max_for_min = (total / (128 * MIB)).max(1);
    let parallel = if total >= 256 * MIB {
        4.min(max_for_min)
    } else {
        1
    };
    let count = 128.min(max_for_min).min(
        total
            .div_ceil(GIB)
            .max(total.div_ceil(512 * MIB))
            .max(parallel),
    );
    let base = total / count;
    let remainder = total % count;
    let mut start = range.start;
    let mut result = Vec::with_capacity(count as usize);
    for index in 0..count {
        let bytes = base + u64::from(index < remainder);
        let end = start + bytes - 1;
        result.push(Chunk {
            index: index as usize,
            start,
            end,
            filename: format!("{prefix}-chunk-{index:06}.part"),
        });
        start = end + 1;
    }
    Ok(result)
}
pub fn checkpoint(value: &str, expected: &Checkpoint) -> Option<Checkpoint> {
    let stored: Checkpoint = serde_json::from_str(value).ok()?;
    if stored.version != 1
        || stored.fingerprint != expected.fingerprint
        || stored.resource_bytes != expected.resource_bytes
        || stored.range != expected.range
        || stored.chunks != expected.chunks
    {
        return None;
    }
    let mut seen = std::collections::HashSet::new();
    if !stored
        .completed
        .iter()
        .all(|index| *index < stored.chunks.len() && seen.insert(index))
    {
        return None;
    }
    Some(stored)
}
