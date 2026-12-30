//! 共享 HTTP 边界规则；调用方只能收窄域名，不能扩展原生白名单。
use crate::error::{NativeError, Result};
use reqwest::header::HeaderMap;
use serde::Deserialize;
use std::net::{IpAddr, Ipv4Addr};
use std::time::{Duration, SystemTime};
use url::Url;

pub const API_HOSTS: &[&str] = &["api.bilibili.com", "passport.bilibili.com"];
pub const UPDATE_HOSTS: &[&str] = &["gitee.com", "raw.giteeusercontent.com"];
pub const IMAGE_SUFFIXES: &[&str] = &["hdslb.com", "biliimg.com"];
/// 内网与保留命名不参与媒体下载，其余公网 https 主机一律放行。
const RESERVED_SUFFIXES: &[&str] = &["localhost", "local", "internal", "lan", "home.arpa"];
pub const MAX_BYTES: u64 = 100 * 1024 * 1024 * 1024;

pub fn invalid(message: &str) -> NativeError {
    NativeError::new("INVALID_HTTP", message)
}

fn has_suffix(host: &str, suffixes: &[&str]) -> bool {
    suffixes
        .iter()
        .any(|suffix| host == *suffix || host.ends_with(&format!(".{suffix}")))
}

pub fn url(value: &str, hosts: Option<&[String]>) -> Result<Url> {
    let url = Url::parse(value).map_err(|_| invalid("HTTP 地址不合法"))?;
    let Some(hosts) = hosts else {
        return media(value);
    };
    let host = url.host_str().unwrap_or("");
    let allowed = hosts.iter().any(|h| h == host)
        && (API_HOSTS.contains(&host)
            || UPDATE_HOSTS.contains(&host)
            || has_suffix(host, IMAGE_SUFFIXES));
    if url.scheme() != "https"
        || url.port_or_known_default() != Some(443)
        || !url.username().is_empty()
        || url.password().is_some()
        || !allowed
    {
        return Err(invalid("HTTP 地址不在允许的 HTTPS 域名内"));
    }
    Ok(url)
}

/// 媒体地址来自 B 站签名 playurl，CDN 域名会随合作方调整（含第三方 PCDN），
/// 因此不按域名后缀收窄；只拒绝非 https、内嵌凭据与内网/保留地址。
pub fn media(value: &str) -> Result<Url> {
    let url = Url::parse(value).map_err(|_| invalid("HTTP 地址不合法"))?;
    let host = url.host_str().unwrap_or("");
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || !public_host(host)
    {
        return Err(invalid("HTTP 地址不在允许的 HTTPS 域名内"));
    }
    Ok(url)
}

fn public_host(host: &str) -> bool {
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    if let Ok(ip) = host.parse::<IpAddr>() {
        return match ip {
            IpAddr::V4(v4) => public_v4(v4),
            IpAddr::V6(v6) => v6.to_ipv4_mapped().map_or_else(
                || {
                    !(v6.is_loopback()
                        || v6.is_unspecified()
                        || v6.is_multicast()
                        || v6.is_unique_local()
                        || v6.is_unicast_link_local())
                },
                public_v4,
            ),
        };
    }
    host.contains('.')
        && !RESERVED_SUFFIXES
            .iter()
            .any(|suffix| host == *suffix || host.ends_with(&format!(".{suffix}")))
}

fn public_v4(ip: Ipv4Addr) -> bool {
    let octets = ip.octets();
    !(ip.is_private()
        || ip.is_loopback()
        || ip.is_link_local()
        || ip.is_broadcast()
        || ip.is_documentation()
        || ip.is_multicast()
        || ip.is_unspecified()
        || octets[0] == 0
        || (octets[0] == 100 && (64..=127).contains(&octets[1])))
}

#[derive(Clone, Copy, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ByteRange {
    pub start: u64,
    pub end: u64,
}
impl ByteRange {
    pub fn bytes(&self) -> Result<u64> {
        self.end
            .checked_sub(self.start)
            .and_then(|n| n.checked_add(1))
            .filter(|n| *n <= MAX_BYTES)
            .ok_or_else(|| invalid("下载字节范围不合法"))
    }
}

pub fn content_range(value: &str) -> Option<(u64, u64, u64)> {
    let (range, total) = value.strip_prefix("bytes ")?.split_once('/')?;
    let (start, end) = range.split_once('-')?;
    let (start, end, total) = (start.parse().ok()?, end.parse().ok()?, total.parse().ok()?);
    (start <= end && end < total).then_some((start, end, total))
}

pub fn validate_range(
    headers: &HeaderMap,
    range: Option<ByteRange>,
    expected: Option<u64>,
) -> Result<Option<u64>> {
    let parsed = headers
        .get("content-range")
        .and_then(|v| v.to_str().ok())
        .and_then(content_range);
    if let Some(range) = range {
        let (start, end, total) = parsed.ok_or_else(|| invalid("服务端缺少有效 Content-Range"))?;
        if start != range.start || end != range.end || expected.is_some_and(|n| n != total) {
            return Err(invalid("服务端未按预期返回字节范围或资源已变化"));
        }
        return Ok(Some(total));
    }
    Ok(parsed.map(|(_, _, total)| total))
}

pub fn retry_after(headers: &HeaderMap) -> Option<u64> {
    let value = headers.get("retry-after")?.to_str().ok()?.trim();
    let duration = value
        .parse::<u64>()
        .ok()
        .map(Duration::from_secs)
        .or_else(|| {
            httpdate::parse_http_date(value)
                .ok()
                .map(|date| date.duration_since(SystemTime::now()).unwrap_or_default())
        })?;
    Some(duration.as_millis().min(u64::MAX as u128) as u64)
}

/// 落盘仅保存续传证据；Set-Cookie 与带签名 Location 只可能返回内存调用方。
pub fn headers_text(status: u16, headers: &HeaderMap, include_cookies: bool) -> String {
    let mut text = format!("HTTP/1.1 {status}\r\n");
    for name in [
        "content-range",
        "content-length",
        "retry-after",
        "content-type",
    ] {
        if let Some(value) = headers.get(name).and_then(|v| v.to_str().ok()) {
            text.push_str(&format!("{name}: {value}\r\n"));
        }
    }
    if include_cookies {
        for value in headers.get_all("set-cookie") {
            if let Ok(value) = value.to_str() {
                text.push_str(&format!("set-cookie: {value}\r\n"));
            }
        }
    }
    text
}
