//! 受控媒体用例。公开业务操作，不公开任意 executable/argv 执行器。
pub mod plan;
mod process;
#[cfg(test)]
mod tests;
pub mod tools;

use crate::{
    error::{NativeError, Result},
    files::paths::Paths,
    jobs::Job,
};
pub use process::{OnOutput, Output, ProcessResult};
use std::{
    path::{Path, PathBuf},
    sync::Arc,
};
use tools::{FfmpegSource, ToolEnvironment, ToolInfo};

fn workspace(paths: &Paths, cwd: &str) -> Result<PathBuf> {
    let path = paths.check(cwd)?;
    let name = path.file_name().and_then(|s| s.to_str());
    let parent = path
        .parent()
        .and_then(|p| p.file_name())
        .and_then(|s| s.to_str());
    let grandparent = path
        .parent()
        .and_then(|p| p.parent())
        .and_then(|p| p.file_name())
        .and_then(|s| s.to_str());
    if !path.is_dir()
        || name.and_then(|s| uuid::Uuid::parse_str(s).ok()).is_none()
        || !(parent == Some("tasks") || (parent == Some("cli") && grandparent == Some("tasks")))
    {
        return Err(NativeError::new(
            "INVALID_WORKSPACE",
            "媒体处理只能在任务工作区运行",
        ));
    }
    for entry in std::fs::read_dir(&path)? {
        if entry?.file_type()?.is_symlink() {
            return Err(NativeError::new(
                "INVALID_WORKSPACE",
                "任务工作区包含符号链接",
            ));
        }
    }
    Ok(path)
}

async fn chain(
    job: &Job,
    executable: &Path,
    cwd: &Path,
    commands: Vec<Vec<String>>,
    on_output: OnOutput,
) -> Result<ProcessResult> {
    let mut result = ProcessResult {
        exit_code: 0,
        stdout: String::new(),
        stderr: String::new(),
    };
    for command in commands {
        let next = process::run(job, executable, cwd, &command, on_output.clone()).await?;
        for (target, value) in [
            (&mut result.stdout, &next.stdout),
            (&mut result.stderr, &next.stderr),
        ] {
            for ch in value.chars() {
                if target.len() + ch.len_utf8() > 64 * 1024 {
                    break;
                }
                target.push(ch);
            }
        }
        result.exit_code = next.exit_code;
        if result.exit_code != 0 {
            break;
        }
    }
    Ok(result)
}

/// 检查输出留在内存；适配层只发布来源/路径/版本，避免污染协议通道。
pub async fn verify(
    job: &Job,
    environment: ToolEnvironment,
    source: FfmpegSource,
    cwd: &Path,
    flac: bool,
) -> Result<ToolInfo> {
    job.check()?;
    let executable = tokio::task::spawn_blocking(move || tools::resolve(&environment, source))
        .await
        .map_err(|_| NativeError::new("TOOL_ERROR", "媒体工具校验任务失败"))??;
    let version = process::run(
        job,
        &executable,
        cwd,
        &["-version".into()],
        Arc::new(|_| {}),
    )
    .await?;
    let line = version.stdout.lines().next().unwrap_or("");
    let number = line
        .strip_prefix("ffmpeg version ")
        .and_then(|v| v.split_whitespace().next());
    if version.exit_code != 0 || number.is_none() {
        return Err(NativeError::new("TOOL_INCOMPATIBLE", "FFmpeg 版本检查失败"));
    }
    // stream-copy 依赖 MOV/MP4 demuxer/muxer，FLAC 输出另需 flac encoder/muxer。
    for (flag, required) in [
        ("-demuxers", vec!["mov"]),
        (
            "-muxers",
            if flac {
                vec!["mp4", "flac"]
            } else {
                vec!["mp4"]
            },
        ),
        ("-encoders", if flac { vec!["flac"] } else { vec![] }),
    ] {
        if required.is_empty() {
            continue;
        }
        let listing = process::run(
            job,
            &executable,
            cwd,
            &["-hide_banner".into(), flag.into()],
            Arc::new(|_| {}),
        )
        .await?;
        if listing.exit_code != 0
            || required.iter().any(|name| {
                !listing.stdout.lines().any(|line| {
                    line.split_whitespace()
                        .nth(1)
                        .is_some_and(|names| names.split(',').any(|n| n == *name))
                })
            })
        {
            return Err(NativeError::new(
                "TOOL_INCOMPATIBLE",
                format!("FFmpeg 缺少任务所需能力：{flag} {}", required.join(", ")),
            ));
        }
    }
    Ok(ToolInfo {
        source,
        path: executable,
        version: number.unwrap().into(),
    })
}

pub async fn video(
    job: &Job,
    paths: &Paths,
    cwd: &str,
    tool: &ToolInfo,
    tracks: plan::VideoTracks<'_>,
    on_output: OnOutput,
) -> Result<ProcessResult> {
    chain(
        job,
        &tool.path,
        &workspace(paths, cwd)?,
        plan::video(tracks)?,
        on_output,
    )
    .await
}
pub async fn audio(
    job: &Job,
    paths: &Paths,
    cwd: &str,
    tool: &ToolInfo,
    clip: Option<&plan::Clip>,
    format: &plan::AudioFormat,
    on_output: OnOutput,
) -> Result<ProcessResult> {
    chain(
        job,
        &tool.path,
        &workspace(paths, cwd)?,
        plan::audio(clip, format)?,
        on_output,
    )
    .await
}
pub async fn verify_probe(environment: ToolEnvironment) -> Result<()> {
    tokio::task::spawn_blocking(move || tools::probe(&environment).map(|_| ()))
        .await
        .map_err(|_| NativeError::new("TOOL_ERROR", "媒体探测工具检查失败"))?
}
pub async fn probe(
    job: &Job,
    paths: &Paths,
    cwd: &str,
    filename: &str,
    environment: ToolEnvironment,
    on_output: OnOutput,
) -> Result<ProcessResult> {
    if !matches!(filename, "output.mp4" | "output.m4a" | "output.flac") {
        return Err(NativeError::new("INVALID_FILENAME", "探测文件名无效"));
    }
    let executable = tokio::task::spawn_blocking(move || tools::probe(&environment))
        .await
        .map_err(|_| NativeError::new("TOOL_ERROR", "媒体探测工具检查失败"))??;
    let args = [
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        filename,
    ]
    .map(str::to_owned);
    process::run(job, &executable, &workspace(paths, cwd)?, &args, on_output).await
}
