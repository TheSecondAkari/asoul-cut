//! 共享原生 HTTPS：系统 TLS/证书、系统/环境代理、显式重定向。
//! 小响应留在内存；媒体字节仅在 stream 中落盘。API 每次调用只发一次请求，
//! 重试由共享业务门控，不允许 reqwest 的协议级自动重试绕过它。
pub mod policy;
mod stream;
pub use stream::Progress as DownloadProgress;
#[cfg(test)]
mod tests;

use crate::{
    error::{NativeError, Result},
    files::paths::Paths,
    jobs::{Job, Jobs},
};
use reqwest::{
    header::{HeaderValue, ACCEPT_ENCODING, COOKIE, RANGE, REFERER},
    Client, Response,
};
use serde::{Deserialize, Serialize};
use std::time::Duration;

pub struct Http {
    client: Client,
    downloads: tokio::sync::Semaphore,
    images: tokio::sync::Semaphore,
}
impl Http {
    pub fn new() -> Result<Self> {
        // native-tls 在 macOS 用 Security.framework，Windows 用 Schannel。
        // system-proxy 使用系统代理；HTTP(S)_PROXY/ALL_PROXY/NO_PROXY 按 reqwest 优先级覆盖。
        // 不带 Cookie jar、不自动解压，避免 Range 字节与落盘长度不同。
        let client = Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .retry(reqwest::retry::never())
            .connect_timeout(Duration::from_secs(15))
            .read_timeout(Duration::from_secs(30))
            .user_agent("Mozilla/5.0 AppleWebKit/537.36 Chrome/124 Safari/537.36")
            .build()
            .map_err(network_error)?;
        Ok(Self {
            client,
            downloads: tokio::sync::Semaphore::new(4),
            images: tokio::sync::Semaphore::new(6),
        })
    }
}

fn network_error(error: reqwest::Error) -> NativeError {
    // reqwest Display 会带完整 URL（包括签名），不能交给日志或 UI。
    let message = if error.is_timeout() {
        "网络请求超时"
    } else if error.is_connect() {
        "网络连接失败，请检查网络、系统证书与代理设置"
    } else {
        "网络传输中断"
    };
    NativeError::new("NETWORK_ERROR", message)
}

fn seconds(value: Option<u64>, default: u64) -> Result<Duration> {
    let seconds = value.unwrap_or(default);
    if !(1..=86400).contains(&seconds) {
        return Err(policy::invalid("下载超时时间不合法"));
    }
    Ok(Duration::from_secs(seconds))
}

struct Request<'a> {
    url: &'a str,
    hosts: Option<&'a [String]>,
    cookie: Option<&'a str>,
    referer: Option<&'a str>,
    range: Option<policy::ByteRange>,
    redirects: bool,
    timeout: Duration,
}

async fn send(http: &Http, job: &Job, request: Request<'_>) -> Result<Response> {
    let mut url = policy::url(request.url, request.hosts)?;
    let cookie = request
        .cookie
        .map(|value| {
            if value.contains(['\0', '\r', '\n']) || value.encode_utf16().count() * 2 > 2560 {
                return Err(policy::invalid("登录凭据格式不合法"));
            }
            let mut header =
                HeaderValue::from_str(value).map_err(|_| policy::invalid("登录凭据格式不合法"))?;
            header.set_sensitive(true);
            Ok(header)
        })
        .transpose()?;
    let referer = request
        .referer
        .map(|value| {
            let parsed = url::Url::parse(value).map_err(|_| policy::invalid("Referer 不合法"))?;
            let host = parsed.host_str().unwrap_or("");
            if parsed.scheme() != "https"
                || !(host == "bilibili.com" || host.ends_with(".bilibili.com"))
            {
                return Err(policy::invalid("Referer 不在 B 站域名内"));
            }
            HeaderValue::from_str(value).map_err(|_| policy::invalid("Referer 不合法"))
        })
        .transpose()?;
    for hop in 0..=3 {
        job.check()?;
        let api = policy::API_HOSTS.contains(&url.host_str().unwrap_or(""));
        if cookie.is_some() && !api {
            return Err(policy::invalid("登录凭据只能发送给 B 站 API"));
        }
        let mut builder = http
            .client
            .get(url.clone())
            .timeout(request.timeout)
            .header(ACCEPT_ENCODING, "identity");
        if let Some(cookie) = &cookie {
            builder = builder.header(COOKIE, cookie);
        }
        if let Some(referer) = &referer {
            builder = builder.header(REFERER, referer);
        }
        if let Some(range) = request.range {
            builder = builder.header(RANGE, format!("bytes={}-{}", range.start, range.end));
        }
        let response = tokio::select! {
            biased;
            _ = job.cancelled() => return Err(NativeError::cancelled()),
            result = builder.send() => result.map_err(network_error)?,
        };
        // API 不跟随重定向：每个请求必须由业务门控调度，也不能转发 Cookie。
        if !response.status().is_redirection() || !request.redirects || api || cookie.is_some() {
            return Ok(response);
        }
        if hop == 3 {
            return Err(policy::invalid("HTTP 重定向次数过多"));
        }
        let location = response
            .headers()
            .get("location")
            .and_then(|v| v.to_str().ok())
            .ok_or_else(|| policy::invalid("HTTP 重定向缺少地址"))?;
        let next = url
            .join(location)
            .map_err(|_| policy::invalid("HTTP 重定向地址不合法"))?;
        url = policy::url(next.as_str(), request.hosts)?;
    }
    unreachable!()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TextResult {
    pub http_status: u16,
    pub body: String,
    pub response_headers: String,
    pub retry_after_ms: Option<u64>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TextRequest {
    pub url: String,
    pub allowed_hosts: Vec<String>,
    pub max_time_seconds: Option<u64>,
    pub cookie_header: Option<String>,
    pub referer: Option<String>,
}
pub async fn fetch_text(
    id: String,
    request: TextRequest,
    jobs: &Jobs,
    http: &Http,
) -> Result<TextResult> {
    let job = jobs.start(&id)?;
    fetch_text_for_job(request, &job, http).await
}

/// 业务用例复用外层取消句柄，避免子请求预约与 Ctrl+C 之间的竞态。
pub(crate) async fn fetch_text_for_job(
    request: TextRequest,
    job: &Job,
    http: &Http,
) -> Result<TextResult> {
    let mut response = send(
        http,
        job,
        Request {
            url: &request.url,
            hosts: Some(&request.allowed_hosts),
            cookie: request.cookie_header.as_deref(),
            referer: request.referer.as_deref(),
            range: None,
            redirects: true,
            timeout: seconds(request.max_time_seconds, 30)?,
        },
    )
    .await?;
    let status = response.status().as_u16();
    let retry_after_ms = policy::retry_after(response.headers());
    let response_headers = policy::headers_text(status, response.headers(), true);
    let limit = if policy::API_HOSTS.contains(&response.url().host_str().unwrap_or("")) {
        16 * 1024 * 1024
    } else {
        256 * 1024
    };
    if response.content_length().is_some_and(|n| n > limit) {
        return Err(policy::invalid("HTTP 响应超过大小限制"));
    }
    let mut bytes = Vec::new();
    loop {
        let chunk = tokio::select! {
            biased;
            _ = job.cancelled() => return Err(NativeError::cancelled()),
            result = response.chunk() => result.map_err(network_error)?,
        };
        let Some(chunk) = chunk else { break };
        if bytes.len() as u64 + chunk.len() as u64 > limit {
            return Err(policy::invalid("HTTP 响应超过大小限制"));
        }
        bytes.extend_from_slice(&chunk);
    }
    job.check()?;
    Ok(TextResult {
        http_status: status,
        body: String::from_utf8(bytes).map_err(|_| policy::invalid("HTTP 响应不是 UTF-8"))?,
        response_headers,
        retry_after_ms,
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BytesResult {
    pub http_status: u16,
    /// 标准 base64（含填充），避免 serde 把字节序列化成数字数组。
    pub body_base64: String,
    pub response_headers: String,
    pub retry_after_ms: Option<u64>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BytesRequest {
    pub url: String,
    pub allowed_hosts: Vec<String>,
    pub max_time_seconds: Option<u64>,
    pub cookie_header: Option<String>,
    pub referer: Option<String>,
}

/// 标准 base64 编码（含填充），仅供小二进制响应（如弹幕 protobuf）走 IPC。
fn base64_encode(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let triple = (chunk[0] as u32) << 16
            | (*chunk.get(1).unwrap_or(&0) as u32) << 8
            | (*chunk.get(2).unwrap_or(&0) as u32);
        out.push(TABLE[((triple >> 18) & 0x3f) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3f) as usize] as char);
        out.push(if chunk.len() > 1 {
            TABLE[((triple >> 6) & 0x3f) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TABLE[(triple & 0x3f) as usize] as char
        } else {
            '='
        });
    }
    out
}

/// 白名单内的小体积二进制 GET（弹幕 protobuf 等）：策略、取消与 fetch_text 一致。
pub async fn fetch_bytes(
    id: String,
    request: BytesRequest,
    jobs: &Jobs,
    http: &Http,
) -> Result<BytesResult> {
    let job = jobs.start(&id)?;
    let result = fetch_bytes_for_job(request, &job, http).await?;
    Ok(BytesResult {
        http_status: result.http_status,
        body_base64: base64_encode(&result.bytes),
        response_headers: result.response_headers,
        retry_after_ms: result.retry_after_ms,
    })
}
pub(crate) struct RawBytesResult {
    pub http_status: u16,
    pub bytes: Vec<u8>,
    pub response_headers: String,
    pub retry_after_ms: Option<u64>,
}
pub(crate) async fn fetch_bytes_for_job(
    request: BytesRequest,
    job: &Job,
    http: &Http,
) -> Result<RawBytesResult> {
    let mut response = send(
        http,
        job,
        Request {
            url: &request.url,
            hosts: Some(&request.allowed_hosts),
            cookie: request.cookie_header.as_deref(),
            referer: request.referer.as_deref(),
            range: None,
            redirects: true,
            timeout: seconds(request.max_time_seconds, 30)?,
        },
    )
    .await?;
    let status = response.status().as_u16();
    let retry_after_ms = policy::retry_after(response.headers());
    let response_headers = policy::headers_text(status, response.headers(), true);
    let limit = if policy::API_HOSTS.contains(&response.url().host_str().unwrap_or("")) {
        16 * 1024 * 1024
    } else {
        256 * 1024
    };
    if response.content_length().is_some_and(|n| n > limit) {
        return Err(policy::invalid("HTTP 响应超过大小限制"));
    }
    let mut bytes = Vec::new();
    loop {
        let chunk = tokio::select! {
            biased;
            _ = job.cancelled() => return Err(NativeError::cancelled()),
            result = response.chunk() => result.map_err(network_error)?,
        };
        let Some(chunk) = chunk else { break };
        if bytes.len() as u64 + chunk.len() as u64 > limit {
            return Err(policy::invalid("HTTP 响应超过大小限制"));
        }
        bytes.extend_from_slice(&chunk);
    }
    job.check()?;
    Ok(RawBytesResult {
        http_status: status,
        bytes,
        response_headers,
        retry_after_ms,
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageResult {
    pub bytes: Vec<u8>,
    pub mime_type: &'static str,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ImageRequest {
    pub url: String,
}

/// WKWebView 对远程图片的加载会受 CSP、缓存和平台网络栈共同影响。
/// 封面经共享原生 HTTPS 客户端读取后以 Blob 展示；只允许固定图片格式和小响应。
pub async fn fetch_image(
    id: String,
    request: ImageRequest,
    jobs: &Jobs,
    http: &Http,
) -> Result<ImageResult> {
    const LIMIT: u64 = 4 * 1024 * 1024;
    let _permit = http
        .images
        .acquire()
        .await
        .map_err(|_| NativeError::new("NETWORK_ERROR", "图片请求队列已关闭"))?;
    let parsed = url::Url::parse(&request.url).map_err(|_| policy::invalid("图片地址不合法"))?;
    let host = parsed.host_str().unwrap_or("").to_owned();
    if !policy::IMAGE_SUFFIXES
        .iter()
        .any(|suffix| host == *suffix || host.ends_with(&format!(".{suffix}")))
    {
        return Err(policy::invalid("图片地址不在允许的 B 站域名内"));
    }
    let hosts = vec![host];
    let job = jobs.start(&id)?;
    let mut response = send(
        http,
        &job,
        Request {
            url: &request.url,
            hosts: Some(&hosts),
            cookie: None,
            referer: None,
            range: None,
            redirects: true,
            timeout: Duration::from_secs(15),
        },
    )
    .await?;
    if response.status() != reqwest::StatusCode::OK {
        return Err(policy::invalid("图片服务响应异常"));
    }
    if response.content_length().is_some_and(|bytes| bytes > LIMIT) {
        return Err(policy::invalid("图片超过大小限制"));
    }
    let mut bytes = Vec::new();
    loop {
        let chunk = tokio::select! {
            biased;
            _ = job.cancelled() => return Err(NativeError::cancelled()),
            result = response.chunk() => result.map_err(network_error)?,
        };
        let Some(chunk) = chunk else { break };
        if bytes.len() as u64 + chunk.len() as u64 > LIMIT {
            return Err(policy::invalid("图片超过大小限制"));
        }
        bytes.extend_from_slice(&chunk);
    }
    job.check()?;
    let mime_type = if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        "image/jpeg"
    } else if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        "image/png"
    } else if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        "image/webp"
    } else {
        return Err(policy::invalid("图片内容格式不受支持"));
    };
    Ok(ImageResult { bytes, mime_type })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DownloadRequest {
    pub url: String,
    pub output_filename: String,
    pub headers_filename: String,
    pub cwd: String,
    pub referer: String,
    pub range: Option<policy::ByteRange>,
    pub max_bytes: u64,
    pub expected_resource_bytes: Option<u64>,
    pub max_time_seconds: Option<u64>,
    pub single_attempt: Option<bool>,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadResult {
    pub bytes: u64,
    pub http_status: u16,
    pub response_headers: String,
    pub resource_bytes: Option<u64>,
    pub message: Option<String>,
    pub retry_after_ms: Option<u64>,
}

pub async fn download_file(
    id: String,
    request: DownloadRequest,
    paths: &Paths,
    jobs: &Jobs,
    http: &Http,
    on_progress: impl Fn(DownloadProgress) + Send + Sync,
) -> Result<DownloadResult> {
    let job = jobs.start(&id)?;
    download_for_job(request, paths, &job, http, on_progress).await
}

pub(crate) async fn download_for_job(
    request: DownloadRequest,
    paths: &Paths,
    job: &Job,
    http: &Http,
    on_progress: impl Fn(DownloadProgress) + Send + Sync,
) -> Result<DownloadResult> {
    job.check()?;
    let _slot = tokio::select! { biased;
        _ = job.cancelled() => return Err(NativeError::cancelled()),
        slot = http.downloads.acquire() => slot.map_err(|_| NativeError::new("BUSY", "下载器已关闭"))?,
    };
    if request.max_bytes == 0
        || request.max_bytes > policy::MAX_BYTES
        || request
            .range
            .map(|r| r.bytes())
            .transpose()?
            .is_some_and(|n| n > request.max_bytes)
    {
        return Err(policy::invalid("下载大小超出限制"));
    }
    let output = paths.child(&request.cwd, &request.output_filename)?;
    let headers = paths.child(&request.cwd, &request.headers_filename)?;
    if output == headers {
        return Err(policy::invalid("下载文件与响应头路径不能相同"));
    }
    let timeout = seconds(request.max_time_seconds, 600)?;
    // 媒体网络/5xx 最多三次。元数据永远单次，且所有等待均可取消。
    let api =
        policy::API_HOSTS.contains(&policy::url(&request.url, None)?.host_str().unwrap_or(""));
    let attempts = if request.single_attempt == Some(true) || api {
        1
    } else {
        3
    };
    let deadline = tokio::time::Instant::now() + timeout;
    for attempt in 0..attempts {
        let remaining = deadline
            .checked_duration_since(tokio::time::Instant::now())
            .ok_or_else(|| NativeError::new("NETWORK_ERROR", "下载总时间已超限"))?;
        let response = send(
            http,
            job,
            Request {
                url: &request.url,
                hosts: None,
                cookie: None,
                referer: Some(&request.referer),
                range: request.range,
                redirects: !api,
                timeout: remaining,
            },
        )
        .await;
        let result = match response {
            Ok(response) => {
                stream::download(job, response, &request, &output, &headers, &on_progress).await
            }
            Err(error) => Err(error),
        };
        let wait_ms = match &result {
            Err(error) if error.code == "NETWORK_ERROR" => Some(1000),
            Ok(result) if [408, 429, 500, 502, 503, 504].contains(&result.http_status) => {
                Some(result.retry_after_ms.unwrap_or(1000).max(1000))
            }
            _ => None,
        };
        if attempt + 1 == attempts || wait_ms.is_none() {
            return result;
        }
        let delay = Duration::from_millis(wait_ms.unwrap());
        if tokio::time::Instant::now() + delay >= deadline {
            return result;
        }
        tokio::select! { biased;
            _ = job.cancelled() => return Err(NativeError::cancelled()),
            _ = tokio::time::sleep(delay) => {}
        }
    }
    unreachable!()
}
