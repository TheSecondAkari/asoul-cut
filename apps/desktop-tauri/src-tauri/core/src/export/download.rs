//! 分块、CDN 候选、checkpoint v1 与合法前缀续传；取消/失败等待四路 IO 收尾。
use crate::{
    algorithms::{
        download::{self, Checkpoint, Chunk},
        sidx::ByteRange,
    },
    error::{NativeError, Result},
    files::{atomic, paths::Paths, transfer},
    http::{self, DownloadProgress, DownloadRequest, DownloadResult, Http},
    jobs::{Job, Jobs},
};
use std::sync::{
    atomic::{AtomicUsize, Ordering},
    Mutex,
};

pub(crate) fn evidence(headers: &str, range: ByteRange, resource: u64) -> bool {
    let status = headers
        .lines()
        .next()
        .and_then(|s| s.split_whitespace().nth(1));
    status == Some("206")
        && headers
            .lines()
            .filter_map(|s| s.split_once(':'))
            .any(|(k, v)| {
                k.eq_ignore_ascii_case("content-range")
                    && http::policy::content_range(v.trim())
                        == Some((range.start, range.end, resource))
            })
}
pub(crate) async fn fetch(
    job: &Job,
    paths: &Paths,
    http: &Http,
    request: DownloadRequest,
    on_progress: impl Fn(DownloadProgress) + Send + Sync,
) -> Result<DownloadResult> {
    let result = http::download_for_job(request, paths, job, http, on_progress).await?;
    if ![200, 206].contains(&result.http_status) {
        return Err(NativeError::new(
            "DOWNLOAD_FAILED",
            format!("媒体服务器响应异常（{}）", result.http_status),
        ));
    }
    Ok(result)
}
pub(crate) async fn probe(
    job: &Job,
    paths: &Paths,
    http: &Http,
    urls: &[String],
    cwd: &str,
    referer: &str,
    prefix: &str,
) -> Result<u64> {
    for (i, url) in urls.iter().enumerate() {
        job.check()?;
        let output = format!("{prefix}-probe-{i}.part");
        let headers = format!("{prefix}-probe-{i}.headers");
        let result = fetch(
            job,
            paths,
            http,
            DownloadRequest {
                url: url.clone(),
                output_filename: output.clone(),
                headers_filename: headers.clone(),
                cwd: cwd.into(),
                referer: referer.into(),
                range: Some(http::policy::ByteRange { start: 0, end: 0 }),
                max_bytes: 1,
                expected_resource_bytes: None,
                max_time_seconds: Some(30),
                single_attempt: None,
            },
            |_| {},
        )
        .await;
        for name in [&output, &headers] {
            let _ = tokio::fs::remove_file(paths.child(cwd, name)?).await;
        }
        match result {
            Ok(r) if r.resource_bytes.is_some_and(|n| n > 0) => {
                return Ok(r.resource_bytes.unwrap())
            }
            Err(e) if e.code == "CANCELLED" => return Err(e),
            _ => {}
        }
    }
    Err(NativeError::new(
        "DOWNLOAD_FAILED",
        "媒体轨道的所有 CDN 地址均无法确认资源长度",
    ))
}
pub struct TrackDownload<'a> {
    pub urls: &'a [String],
    pub output_filename: &'a str,
    pub fingerprint: &'a str,
    pub resource_bytes: u64,
    pub range: Option<ByteRange>,
    pub referer: &'a str,
    pub cwd: &'a str,
}
fn expected(options: &TrackDownload<'_>) -> Result<(String, Checkpoint)> {
    let resource = options.resource_bytes;
    if resource == 0 || resource > http::policy::MAX_BYTES {
        return Err(NativeError::new("INVALID_SIZE", "媒体轨道大小超出任务限制"));
    }
    let range = options.range.unwrap_or(ByteRange {
        start: 0,
        end: resource - 1,
    });
    if range.end >= resource {
        return Err(NativeError::new("INVALID_SIZE", "媒体下载范围超过资源长度"));
    }
    range.bytes()?;
    let base = options
        .output_filename
        .rsplit_once('.')
        .map_or(options.output_filename, |(b, _)| b);
    let token = download::fingerprint(&format!(
        "{}:{resource}:{}-{}",
        options.fingerprint, range.start, range.end
    ));
    let prefix = format!("{base}-{token}");
    let chunks = download::chunks(range, &prefix)?;
    Ok((
        prefix,
        Checkpoint {
            version: 1,
            fingerprint: options.fingerprint.into(),
            resource_bytes: resource,
            range,
            chunks,
            completed: Vec::new(),
        },
    ))
}
async fn size(paths: &Paths, cwd: &str, filename: &str) -> Result<u64> {
    let path = paths.child(cwd, filename)?;
    match tokio::fs::symlink_metadata(path).await {
        Ok(meta) if meta.is_file() && !meta.file_type().is_symlink() => Ok(meta.len()),
        Ok(_) => Err(NativeError::new(
            "INVALID_WORKSPACE",
            "任务文件不是普通文件",
        )),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(0),
        Err(e) => Err(e.into()),
    }
}
async fn valid_prefix(
    paths: &Paths,
    cwd: &str,
    prefix: &str,
    chunk: &Chunk,
    stored: &Checkpoint,
) -> Result<u64> {
    let bytes = size(paths, cwd, &chunk.filename).await?;
    let full = chunk.end - chunk.start + 1;
    if bytes == 0 || bytes > full {
        return Ok(0);
    }
    if bytes == full && stored.completed.contains(&chunk.index) {
        return Ok(bytes);
    }
    let path = paths.child(cwd, &format!("{prefix}-{:06}.headers", chunk.index))?;
    let headers = tokio::fs::read_to_string(path).await.unwrap_or_default();
    Ok(
        if evidence(
            &headers,
            ByteRange {
                start: chunk.start,
                end: chunk.end,
            },
            stored.resource_bytes,
        ) {
            bytes
        } else {
            0
        },
    )
}
pub(crate) async fn reusable(paths: &Paths, options: &TrackDownload<'_>) -> Result<u64> {
    let (prefix, expected) = expected(options)?;
    let path = paths.child(options.cwd, &format!("{prefix}.checkpoint.json"))?;
    let stored = tokio::fs::read_to_string(path).await.unwrap_or_default();
    let Some(checkpoint) = download::checkpoint(&stored, &expected) else {
        return Ok(0);
    };
    let mut reusable = 0;
    let mut complete = true;
    for chunk in &checkpoint.chunks {
        let bytes = valid_prefix(paths, options.cwd, &prefix, chunk, &checkpoint).await?;
        reusable += bytes;
        complete &= bytes == chunk.end - chunk.start + 1;
    }
    if complete
        && size(paths, options.cwd, options.output_filename).await? == expected.range.bytes()?
    {
        reusable += expected.range.bytes()?;
    }
    Ok(reusable)
}
struct State {
    checkpoint: Checkpoint,
    partial: Vec<u64>,
    active: Vec<(u64, f64)>,
    reported: u64,
}
impl State {
    fn progress(&mut self) -> DownloadProgress {
        let mut bytes = 0;
        let mut speed = 0.0;
        for chunk in &self.checkpoint.chunks {
            if self.checkpoint.completed.contains(&chunk.index) {
                bytes += chunk.end - chunk.start + 1;
            } else {
                bytes += self.partial[chunk.index] + self.active[chunk.index].0;
                speed += self.active[chunk.index].1;
            }
        }
        let total = self.checkpoint.range.end - self.checkpoint.range.start + 1;
        self.reported = self.reported.max(bytes).min(total);
        DownloadProgress {
            downloaded_bytes: self.reported,
            total_bytes: Some(total),
            bytes_per_second: speed,
        }
    }
}
pub(crate) async fn run(
    job: &Job,
    paths: &Paths,
    http: &Http,
    options: &TrackDownload<'_>,
    on_progress: impl Fn(DownloadProgress) + Send + Sync,
) -> Result<u64> {
    job.check()?;
    if options.urls.is_empty() {
        return Err(NativeError::new("DOWNLOAD_FAILED", "媒体轨道缺少 CDN 地址"));
    }
    let (prefix, expected) = expected(options)?;
    let checkpoint_path = paths.child(options.cwd, &format!("{prefix}.checkpoint.json"))?;
    let stored = tokio::fs::read_to_string(&checkpoint_path)
        .await
        .unwrap_or_default();
    let valid = download::checkpoint(&stored, &expected);
    if valid.is_none() && !stored.is_empty() {
        let dir = paths.check(options.cwd)?;
        for entry in std::fs::read_dir(dir)? {
            let entry = entry?;
            let name = entry.file_name().to_string_lossy().into_owned();
            if entry.file_type()?.is_file()
                && (name.starts_with(&format!("{prefix}-"))
                    || name == format!("{prefix}.checkpoint.json")
                    || name == options.output_filename)
            {
                tokio::fs::remove_file(paths.child(options.cwd, &name)?).await?;
            }
        }
    }
    let mut checkpoint = valid.unwrap_or(expected);
    let mut partial = vec![0; checkpoint.chunks.len()];
    for chunk in &checkpoint.chunks {
        job.check()?;
        let bytes = valid_prefix(paths, options.cwd, &prefix, chunk, &checkpoint).await?;
        if bytes == chunk.end - chunk.start + 1 {
            if !checkpoint.completed.contains(&chunk.index) {
                checkpoint.completed.push(chunk.index);
            }
        } else {
            checkpoint.completed.retain(|i| *i != chunk.index);
            partial[chunk.index] = bytes;
            if bytes == 0 {
                for name in [
                    chunk.filename.clone(),
                    format!("{prefix}-{:06}.headers", chunk.index),
                    format!("{}.tail", chunk.filename),
                ] {
                    let _ = tokio::fs::remove_file(paths.child(options.cwd, &name)?).await;
                }
            }
        }
    }
    checkpoint.completed.sort_unstable();
    atomic::write(&checkpoint_path, &serde_json::to_vec(&checkpoint)?)?;
    let pending = checkpoint
        .chunks
        .iter()
        .filter(|c| !checkpoint.completed.contains(&c.index))
        .cloned()
        .collect::<Vec<_>>();
    let count = checkpoint.chunks.len();
    let state = Mutex::new(State {
        checkpoint,
        partial,
        active: vec![(0, 0.0); count],
        reported: 0,
    });
    on_progress(state.lock().unwrap().progress());
    let next = AtomicUsize::new(0);
    let root_error = Mutex::new(None);
    // 内部作业组只服务这四个下载 worker；外层取消与首个失败都广播，
    // joined 绝不被丢弃，所有下载/追加/检查点写完才释放工作区。
    let workers = Jobs::default();
    let ids = [
        workers.reserve()?,
        workers.reserve()?,
        workers.reserve()?,
        workers.reserve()?,
    ];
    let worker = |id: String| {
        let workers = &workers;
        let ids = &ids;
        let state = &state;
        let next = &next;
        let pending = &pending;
        let root_error = &root_error;
        let on_progress = &on_progress;
        let prefix = &prefix;
        let checkpoint_path = &checkpoint_path;
        async move {
            let active_job = workers.start(&id)?;
            loop {
                active_job.check()?;
                let Some(chunk) = pending.get(next.fetch_add(1, Ordering::Relaxed)) else {
                    return Ok::<_, NativeError>(());
                };
                let outcome = async {
                    let initial = state.lock().unwrap().partial[chunk.index];
                    let output = if initial > 0 {
                        format!("{}.tail", chunk.filename)
                    } else {
                        chunk.filename.clone()
                    };
                    let headers = format!(
                        "{prefix}-{:06}{}.headers",
                        chunk.index,
                        if initial > 0 { ".tail" } else { "" }
                    );
                    let mut success = false;
                    for url in options.urls {
                        active_job.check()?;
                        let result = fetch(
                            &active_job,
                            paths,
                            http,
                            DownloadRequest {
                                url: url.clone(),
                                output_filename: output.clone(),
                                headers_filename: headers.clone(),
                                cwd: options.cwd.into(),
                                referer: options.referer.into(),
                                range: Some(http::policy::ByteRange {
                                    start: chunk.start + initial,
                                    end: chunk.end,
                                }),
                                max_bytes: chunk.end - chunk.start + 1 - initial,
                                expected_resource_bytes: Some(options.resource_bytes),
                                max_time_seconds: Some(3600),
                                single_attempt: None,
                            },
                            |p| {
                                let progress = {
                                    let mut s = state.lock().unwrap();
                                    s.active[chunk.index] =
                                        (p.downloaded_bytes, p.bytes_per_second);
                                    s.progress()
                                };
                                on_progress(progress);
                            },
                        )
                        .await;
                        match result {
                            Ok(_) => {
                                success = true;
                                break;
                            }
                            Err(e) if e.code == "CANCELLED" => return Err(e),
                            Err(_) => {
                                state.lock().unwrap().active[chunk.index] = (0, 0.0);
                            }
                        }
                    }
                    if !success {
                        return Err(NativeError::new(
                            "DOWNLOAD_FAILED",
                            format!(
                                "分块 {}/{} 的所有 CDN 地址均下载失败",
                                chunk.index + 1,
                                count
                            ),
                        ));
                    }
                    if initial > 0 {
                        transfer::append(&chunk.filename, &output, options.cwd, paths, &active_job)
                            .await?;
                    }
                    if size(paths, options.cwd, &chunk.filename).await?
                        != chunk.end - chunk.start + 1
                    {
                        return Err(NativeError::new(
                            "LENGTH_MISMATCH",
                            "续传后的分块大小校验失败",
                        ));
                    }
                    let progress = {
                        let mut s = state.lock().unwrap();
                        s.checkpoint.completed.push(chunk.index);
                        s.checkpoint.completed.sort_unstable();
                        // 原子写在同一锁内串行，避免晚到快照覆盖较新完成列表。
                        atomic::write(checkpoint_path, &serde_json::to_vec(&s.checkpoint)?)?;
                        s.partial[chunk.index] = 0;
                        s.active[chunk.index] = (0, 0.0);
                        s.progress()
                    };
                    if initial > 0 {
                        let _ = tokio::fs::remove_file(paths.child(options.cwd, &output)?).await;
                    }
                    on_progress(progress);
                    Ok(())
                }
                .await;
                if let Err(error) = outcome {
                    if error.code != "CANCELLED" {
                        let mut root = root_error.lock().unwrap();
                        if root.is_none() {
                            *root = Some(error);
                        }
                    }
                    for id in ids {
                        workers.cancel(id);
                    }
                    return Ok(());
                }
            }
        }
    };
    let joined = async {
        tokio::join!(
            worker(ids[0].clone()),
            worker(ids[1].clone()),
            worker(ids[2].clone()),
            worker(ids[3].clone())
        )
    };
    tokio::pin!(joined);
    tokio::select! { biased;
        _ = job.cancelled() => { for id in &ids { workers.cancel(id); } let _ = joined.await; },
        results = &mut joined => { let _ = results; },
    }
    job.check()?;
    if let Some(error) = root_error.lock().unwrap().take() {
        return Err(error);
    }
    if state.lock().unwrap().checkpoint.completed.len() != count {
        return Err(NativeError::new("DOWNLOAD_FAILED", "下载作业未完整结束"));
    }
    let chunks = state
        .lock()
        .unwrap()
        .checkpoint
        .chunks
        .iter()
        .map(|c| c.filename.clone())
        .collect::<Vec<_>>();
    transfer::merge(&chunks, options.output_filename, options.cwd, paths, job).await?;
    let total = state.lock().unwrap().checkpoint.range.bytes()?;
    if size(paths, options.cwd, options.output_filename).await? != total {
        return Err(NativeError::new("LENGTH_MISMATCH", "分块合并大小校验失败"));
    }
    Ok(total)
}
