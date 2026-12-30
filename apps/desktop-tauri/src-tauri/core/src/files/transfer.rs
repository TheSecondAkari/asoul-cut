//! 可取消的大文件传输：固定 1 MiB 缓冲，不经过 JS。续传追加失败回滚到原前缀。
use super::paths::Paths;
use crate::{
    error::{NativeError, Result},
    jobs::{Job, Jobs},
};
use serde::Deserialize;
use std::path::Path;
use tokio::{
    fs::{File, OpenOptions},
    io::{AsyncReadExt, AsyncWriteExt},
};

async fn copy(source: &Path, output: &mut File, job: &Job) -> Result<u64> {
    let mut input = File::open(source).await?;
    let mut buffer = vec![0; 1024 * 1024];
    let mut total = 0;
    loop {
        job.check()?;
        // tokio 文件读取也由后台线程执行；等待在途读取收尾后再响应取消，
        // 防止清理工作区时仍有输入句柄/后台 IO。
        let bytes = input.read(&mut buffer).await?;
        if bytes == 0 {
            break;
        }
        job.check()?;
        output.write_all(&buffer[..bytes]).await?;
        total += bytes as u64;
    }
    job.check()?;
    Ok(total)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CopyRequest {
    source: String,
    destination: String,
    cwd: String,
}
pub async fn copy_for_publish(
    id: String,
    request: CopyRequest,
    paths: &Paths,
    jobs: &Jobs,
) -> Result<()> {
    let job = jobs.start(&id)?;
    copy_publish(
        &request.source,
        &request.destination,
        &request.cwd,
        paths,
        &job,
    )
    .await
}
pub(crate) async fn copy_publish(
    source: &str,
    destination: &str,
    cwd: &str,
    paths: &Paths,
    job: &Job,
) -> Result<()> {
    job.check()?;
    paths.check(cwd)?;
    let source = paths.check(source)?;
    let destination = paths.mutable(destination)?;
    // staging 必须是新文件，绝不因重试覆盖用户已有成品。
    let mut output = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&destination)
        .await?;
    let result = async {
        let expected = tokio::fs::metadata(&source).await?.len();
        let copied = copy(&source, &mut output, job).await?;
        output.flush().await?;
        if copied != expected || output.metadata().await?.len() != expected {
            return Err(NativeError::new("LENGTH_MISMATCH", "复制后文件大小不一致"));
        }
        job.check()
    }
    .await;
    // tokio 文件 IO 使用后台线程；失败/取消也等待最后一次写入，才允许清理目录。
    let flushed = output.flush().await;
    drop(output);
    if result.is_err() || flushed.is_err() {
        let _ = tokio::fs::remove_file(&destination).await;
    }
    flushed?;
    result
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MergeRequest {
    chunk_filenames: Vec<String>,
    output_filename: String,
    cwd: String,
}
pub async fn merge_download_chunks(
    id: String,
    request: MergeRequest,
    paths: &Paths,
    jobs: &Jobs,
) -> Result<()> {
    let job = jobs.start(&id)?;
    merge(
        &request.chunk_filenames,
        &request.output_filename,
        &request.cwd,
        paths,
        &job,
    )
    .await
}
pub(crate) async fn merge(
    chunk_filenames: &[String],
    output_filename: &str,
    cwd: &str,
    paths: &Paths,
    job: &Job,
) -> Result<()> {
    job.check()?;
    if chunk_filenames.is_empty() || chunk_filenames.len() > 128 {
        return Err(NativeError::new("INVALID_CHUNKS", "分块清单无效"));
    }
    let destination = paths.child(cwd, output_filename)?;
    let sources: Vec<_> = chunk_filenames
        .iter()
        .map(|name| paths.child(cwd, name))
        .collect::<Result<_>>()?;
    if sources.contains(&destination) {
        return Err(NativeError::new("INVALID_CHUNKS", "输出不能是输入分块"));
    }
    let mut output = File::create(&destination).await?;
    let result = async {
        for source in sources {
            copy(&source, &mut output, job).await?;
        }
        output.flush().await?;
        job.check()
    }
    .await;
    let flushed = output.flush().await;
    drop(output);
    if result.is_err() || flushed.is_err() {
        let _ = tokio::fs::remove_file(&destination).await;
    }
    flushed?;
    result
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AppendRequest {
    chunk_filename: String,
    tail_filename: String,
    cwd: String,
}
pub async fn append_download_tail(
    id: String,
    request: AppendRequest,
    paths: &Paths,
    jobs: &Jobs,
) -> Result<()> {
    let job = jobs.start(&id)?;
    append(
        &request.chunk_filename,
        &request.tail_filename,
        &request.cwd,
        paths,
        &job,
    )
    .await
}
pub(crate) async fn append(
    chunk_filename: &str,
    tail_filename: &str,
    cwd: &str,
    paths: &Paths,
    job: &Job,
) -> Result<()> {
    job.check()?;
    let chunk = paths.child(cwd, chunk_filename)?;
    let tail = paths.child(cwd, tail_filename)?;
    if chunk == tail {
        return Err(NativeError::new("INVALID_CHUNKS", "续传尾部不能是目标分块"));
    }
    let mut output = OpenOptions::new().append(true).open(&chunk).await?;
    let original = output.metadata().await?.len();
    let result = async {
        copy(&tail, &mut output, job).await?;
        output.flush().await?;
        job.check()
    }
    .await;
    let flushed = output.flush().await;
    if result.is_err() || flushed.is_err() {
        output.set_len(original).await?;
    }
    flushed?;
    result
}

pub fn available_disk_bytes(path: String, paths: &Paths) -> Result<u64> {
    let path = paths.check(path)?;
    #[cfg(target_os = "macos")]
    {
        use std::{ffi::CString, os::unix::ffi::OsStrExt};
        let path = CString::new(path.as_os_str().as_bytes()).map_err(std::io::Error::other)?;
        let mut info = std::mem::MaybeUninit::<libc::statvfs>::uninit();
        if unsafe { libc::statvfs(path.as_ptr(), info.as_mut_ptr()) } != 0 {
            return Err(std::io::Error::last_os_error().into());
        }
        let info = unsafe { info.assume_init() };
        Ok(u64::from(info.f_bavail).saturating_mul(info.f_frsize))
    }
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        use windows::{core::PCWSTR, Win32::Storage::FileSystem::GetDiskFreeSpaceExW};
        let path: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
        let mut available = 0;
        unsafe { GetDiskFreeSpaceExW(PCWSTR(path.as_ptr()), Some(&mut available), None, None) }
            .map_err(|e| NativeError::new("IO_ERROR", e.to_string()))?;
        Ok(available)
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = path;
        Err(NativeError::new("UNSUPPORTED_OS", "不支持当前平台"))
    }
}
