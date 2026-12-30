//! 单个 Range 的直落盘与进度；只有通过响应头校验的连续前缀可以保留供续传。
use super::{network_error, policy, DownloadRequest, DownloadResult};
use crate::{
    error::{NativeError, Result},
    files::atomic,
    jobs::Job,
};
use reqwest::Response;
use serde::Serialize;
use std::{path::Path, time::Instant};
use tokio::io::AsyncWriteExt;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub bytes_per_second: f64,
}

pub(super) async fn download(
    job: &Job,
    mut response: Response,
    request: &DownloadRequest,
    output: &Path,
    headers: &Path,
    mut progress: impl FnMut(Progress),
) -> Result<DownloadResult> {
    let status = response.status().as_u16();
    let response_headers = policy::headers_text(status, response.headers(), false);
    let retry_after_ms = policy::retry_after(response.headers());
    if status != if request.range.is_some() { 206 } else { 200 } {
        return Ok(DownloadResult {
            bytes: 0,
            http_status: status,
            response_headers,
            resource_bytes: None,
            message: Some(format!("下载响应异常：HTTP {status}")),
            retry_after_ms,
        });
    }
    let resource_bytes = policy::validate_range(
        response.headers(),
        request.range,
        request.expected_resource_bytes,
    )?;
    if response
        .headers()
        .get("content-encoding")
        .is_some_and(|v| v != "identity")
    {
        return Err(policy::invalid("不支持压缩后的媒体字节范围"));
    }
    let expected = request.range.map(|r| r.bytes()).transpose()?;
    let length = response.content_length();
    if length.is_some_and(|n| n > request.max_bytes || expected.is_some_and(|e| n != e)) {
        return Err(policy::invalid("下载响应长度与请求不符"));
    }
    let total = expected.or(length);
    job.check()?;
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600).custom_flags(libc::O_NOFOLLOW);
    }
    let file = options.open(output)?;
    atomic::write(headers, response_headers.as_bytes())?;
    let mut file = tokio::fs::File::from_std(file);
    let mut bytes = 0u64;
    let mut previous_bytes = 0;
    let mut tick = Instant::now();
    progress(Progress {
        downloaded_bytes: 0,
        total_bytes: total,
        bytes_per_second: 0.0,
    });
    let result: Result<()> = async {
        loop {
            let chunk = tokio::select! {
                biased;
                _ = job.cancelled() => return Err(NativeError::cancelled()),
                result = response.chunk() => result.map_err(network_error)?,
            };
            let Some(chunk) = chunk else { break };
            if bytes + chunk.len() as u64 > request.max_bytes
                || total.is_some_and(|n| bytes + chunk.len() as u64 > n)
            {
                return Err(policy::invalid("下载响应超过预期长度"));
            }
            // 不取消正在执行的文件写入：返回前 flush 等待 tokio 后台 IO 完全结束。
            file.write_all(&chunk).await?;
            bytes += chunk.len() as u64;
            if tick.elapsed().as_millis() >= 300 {
                progress(Progress {
                    downloaded_bytes: bytes,
                    total_bytes: total,
                    bytes_per_second: (bytes - previous_bytes) as f64
                        / tick.elapsed().as_secs_f64(),
                });
                previous_bytes = bytes;
                tick = Instant::now();
            }
        }
        job.check()?;
        if bytes == 0 || total.is_some_and(|n| bytes != n) {
            return Err(NativeError::new("NETWORK_ERROR", "下载响应未完整返回"));
        }
        Ok(())
    }
    .await;
    let flushed = file.flush().await;
    drop(file);
    // IO/超限失败不能冒充合法前缀；网络中断与暂停保留已校验 Range 的字节。
    if flushed.is_err()
        || result
            .as_ref()
            .err()
            .is_some_and(|e| !matches!(e.code, "NETWORK_ERROR" | "CANCELLED"))
    {
        let _ = std::fs::remove_file(output);
        let _ = std::fs::remove_file(headers);
    }
    flushed?;
    result?;
    progress(Progress {
        downloaded_bytes: bytes,
        total_bytes: total.or(Some(bytes)),
        bytes_per_second: (bytes - previous_bytes) as f64 / tick.elapsed().as_secs_f64().max(0.001),
    });
    Ok(DownloadResult {
        bytes,
        http_status: status,
        response_headers,
        resource_bytes,
        message: None,
        retry_after_ms,
    })
}
