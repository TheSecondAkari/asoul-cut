//! 真实写入/同卷预检与不覆盖原子发布；跨卷 staging 只由当前任务创建。
use crate::{
    algorithms::{
        naming,
        space::{self, SpaceInput},
    },
    error::{NativeError, Result},
    files::{
        atomic,
        paths::{self, Paths},
        transfer,
    },
    jobs::Job,
};
use std::{
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

/// IO 失败带上具体路径，避免日志只剩 os error 文案。
fn io_failure(action: &str, path: &Path, error: std::io::Error) -> NativeError {
    NativeError::new(
        "IO_ERROR",
        format!("{action} {} 失败：{error}", paths::display(path)),
    )
}

pub(crate) async fn preflight(
    paths: &Paths,
    job: &Job,
    output: &Path,
    workspace: &Path,
    input: &SpaceInput,
) -> Result<()> {
    job.check()?;
    let output = paths.check(output)?;
    let workspace = paths.check(workspace)?;
    if cfg!(windows) {
        space::windows_paths(&paths::display(&output), &paths::display(&workspace))?;
    }
    tokio::fs::create_dir_all(&output)
        .await
        .map_err(|error| io_failure("创建输出目录", &output, error))?;
    let token = uuid::Uuid::new_v4();
    let work_probe = paths.mutable(workspace.join(format!(".asoul-cut-preflight-work-{token}")))?;
    let out_probe = paths.mutable(output.join(format!(".asoul-cut-preflight-output-{token}")))?;
    let result = async {
        tokio::fs::create_dir(&work_probe)
            .await
            .map_err(|error| io_failure("创建临时目录探测点", &work_probe, error))?;
        tokio::fs::create_dir(&out_probe)
            .await
            .map_err(|error| io_failure("创建输出目录探测点", &out_probe, error))?;
        let source = paths.mutable(work_probe.join("write-probe.tmp"))?;
        let published = paths.mutable(out_probe.join("publish-probe.tmp"))?;
        atomic::write(&source, b"asoul-cut-preflight")?;
        if tokio::fs::read(&source).await? != b"asoul-cut-preflight" {
            return Err(NativeError::new("IO_ERROR", "临时目录写入校验失败"));
        }
        let same_volume = match atomic::rename(&source, &published, false) {
            Ok(()) => true,
            Err(_) => {
                let local = paths.mutable(out_probe.join("output-write-probe.tmp"))?;
                atomic::write(&local, b"asoul-cut-preflight")?;
                atomic::rename(&local, &published, false)?;
                false
            }
        };
        if tokio::fs::read(&published).await? != b"asoul-cut-preflight" {
            return Err(NativeError::new("IO_ERROR", "输出目录发布校验失败"));
        }
        let budget = space::calculate(input)?;
        let workspace_available =
            transfer::available_disk_bytes(paths::display(&workspace), paths)?;
        let output_available = if same_volume {
            workspace_available
        } else {
            transfer::available_disk_bytes(paths::display(&output), paths)?
        };
        if workspace_available < budget.workspace_required_bytes {
            return Err(NativeError::new(
                "INSUFFICIENT_SPACE",
                format!(
                    "临时磁盘空间不足：至少需要 {} MB，当前可用 {} MB",
                    budget.workspace_required_bytes / 1024 / 1024,
                    workspace_available / 1024 / 1024
                ),
            ));
        }
        if !same_volume && output_available < budget.output_required_bytes {
            return Err(NativeError::new(
                "INSUFFICIENT_SPACE",
                format!(
                    "输出磁盘空间不足：至少需要 {} MB，当前可用 {} MB",
                    budget.output_required_bytes / 1024 / 1024,
                    output_available / 1024 / 1024
                ),
            ));
        }
        job.check()
    }
    .await;
    for path in [&work_probe, &out_probe] {
        let _ = tokio::fs::remove_dir_all(path).await;
    }
    result
}
pub(crate) fn destination(
    paths: &Paths,
    output: &Path,
    filename: &str,
    extension: &str,
) -> Result<PathBuf> {
    Ok(destinations(paths, output, filename, &[extension])?.remove(0))
}
/// 多文件产物共用一个 basename；任意扩展名碰撞时整组改名。
pub(super) fn destinations(
    paths: &Paths,
    output: &Path,
    filename: &str,
    extensions: &[&str],
) -> Result<Vec<PathBuf>> {
    if extensions.is_empty()
        || extensions
            .iter()
            .any(|e| !["mp4", "m4a", "flac", "srt", "xml", "ass"].contains(e))
    {
        return Err(NativeError::new("INVALID_FILENAME", "输出扩展名无效"));
    }
    let filename = naming::output_filename(filename);
    let seconds = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    let stamp: String = crate::bilibili::normalize::iso_date(seconds)
        .unwrap_or_default()
        .chars()
        .filter(char::is_ascii_digit)
        .take(14)
        .collect();
    for attempt in 0..100 {
        let suffix = if attempt == 0 {
            String::new()
        } else if attempt == 1 {
            format!("-{stamp}")
        } else {
            format!("-{stamp}-{attempt}")
        };
        let mut candidates = Vec::new();
        let mut collision = false;
        for extension in extensions {
            let candidate =
                paths.mutable(output.join(format!("{filename}{suffix}.{extension}")))?;
            match std::fs::symlink_metadata(&candidate) {
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => return Err(e.into()),
                Ok(_) => collision = true,
            }
            candidates.push(candidate);
        }
        if !collision {
            return Ok(candidates);
        }
    }
    Err(NativeError::new(
        "OUTPUT_COLLISION",
        "输出目录中存在过多同名文件",
    ))
}
pub(crate) async fn publish(
    paths: &Paths,
    job: &Job,
    source: &Path,
    destination: &Path,
    output: &Path,
) -> Result<()> {
    job.check()?;
    let source = paths.check(source)?;
    let destination = paths.mutable(destination)?;
    let output = paths.check(output)?;
    let source_bytes = tokio::fs::metadata(&source)
        .await
        .map_err(|error| io_failure("读取成品大小", &source, error))?
        .len();
    match atomic::rename(&source, &destination, false) {
        Ok(()) => return Ok(()),
        Err(error) => {
            if destination.exists() {
                return Err(NativeError::new(
                    "OUTPUT_COLLISION",
                    "发布时输出文件名已被占用，请重试任务",
                ));
            }
            if !source.exists() {
                return Err(NativeError::new(
                    error.code,
                    format!(
                        "发布到 {} 失败（临时文件 {} 缺失）：{}",
                        paths::display(&destination),
                        paths::display(&source),
                        error.message
                    ),
                ));
            }
        }
    }
    let staging =
        paths.mutable(output.join(format!(".asoul-cut-publish-{}.tmp", uuid::Uuid::new_v4())))?;
    let result = async {
        transfer::copy_publish(
            &paths::display(&source),
            &paths::display(&staging),
            &paths::display(&output),
            paths,
            job,
        )
        .await?;
        job.check()?;
        if tokio::fs::metadata(&staging).await?.len() != source_bytes {
            return Err(NativeError::new("LENGTH_MISMATCH", "跨磁盘复制校验失败"));
        }
        atomic::rename(&staging, &destination, false).map_err(|error| {
            NativeError::new(
                error.code,
                format!(
                    "发布成品到 {} 失败：{}",
                    paths::display(&destination),
                    error.message
                ),
            )
        })?;
        Ok(())
    }
    .await;
    let _ = tokio::fs::remove_file(&staging).await;
    result
}
