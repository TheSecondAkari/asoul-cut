//! 原生导出执行链；下载检查点、预检、媒体处理与发布由一个内核用例负责。
mod danmaku;
pub mod download;
pub mod preview;
mod publish;
pub mod subtitle;
#[cfg(test)]
mod tests;

use crate::{
    algorithms::{
        planner::{self, ExportPlan, Input, Track},
        sidx::{self, ClipTrackPlan},
        space::{Extension, OutputKind, Scope, SpaceInput},
    },
    bilibili::Bilibili,
    error::{NativeError, Result},
    files::{
        atomic,
        paths::{self, Paths},
    },
    http::{self, DownloadProgress, DownloadRequest, Http},
    jobs::Job,
    media::{
        self,
        plan::{AudioFormat, Clip},
        tools::{FfmpegSource, ToolEnvironment, ToolInfo},
    },
};
use serde::{Deserialize, Serialize};
use std::{path::PathBuf, sync::Arc};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Request {
    pub task_id: String,
    pub input: Input,
    /// tasks 或 tasks/cli 命名空间根，与已有 recipe 契约一致。
    pub workspace_root: PathBuf,
    pub output_directory: PathBuf,
    pub output_filename: String,
    #[serde(default)]
    pub ffmpeg_source: FfmpegSource,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub stage: &'static str,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub downloaded_bytes: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub total_bytes: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bytes_per_second: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub eta_seconds: Option<f64>,
}
#[derive(Serialize)]
#[serde(tag = "type", content = "data", rename_all = "camelCase")]
pub enum Event {
    Progress(Progress),
    Tool(ToolInfo),
}
pub type OnEvent = Arc<dyn Fn(Event) + Send + Sync>;
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportResult {
    pub title: String,
    pub bvid: String,
    pub scope: Scope,
    pub output_kind: OutputKind,
    pub output_path: String,
    pub duration_seconds: f64,
    pub source_bytes: u64,
    pub media_description: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subtitle_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subtitle_label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub danmaku_xml_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub danmaku_ass_path: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub companion_warnings: Vec<String>,
}
fn stage(events: &OnEvent, stage: &'static str, message: impl Into<String>) {
    events(Event::Progress(Progress {
        stage,
        message: message.into(),
        downloaded_bytes: None,
        total_bytes: None,
        bytes_per_second: None,
        eta_seconds: None,
    }));
}
fn progress(events: &OnEvent, message: &str, p: DownloadProgress, completed: u64, total: u64) {
    let downloaded = completed + p.downloaded_bytes;
    let total = total.max(downloaded);
    events(Event::Progress(Progress {
        stage: "downloading",
        message: message.into(),
        downloaded_bytes: Some(downloaded),
        total_bytes: Some(total),
        bytes_per_second: Some(p.bytes_per_second),
        eta_seconds: (p.bytes_per_second > 0.0)
            .then(|| (total - downloaded) as f64 / p.bytes_per_second),
    }));
}
pub fn workspace(paths: &Paths, root: &std::path::Path, id: &str) -> Result<PathBuf> {
    uuid::Uuid::parse_str(id).map_err(|_| NativeError::new("INVALID_TASK", "任务标识不合法"))?;
    let root = paths.check(root)?;
    if !(root.file_name().is_some_and(|n| n == "tasks")
        || root.file_name().is_some_and(|n| n == "cli")
            && root
                .parent()
                .and_then(|p| p.file_name())
                .is_some_and(|n| n == "tasks"))
    {
        return Err(NativeError::new(
            "INVALID_WORKSPACE",
            "任务目录必须位于 tasks 或 tasks/cli",
        ));
    }
    let cwd = paths.mutable(root.join(id))?;
    if cwd.parent() != Some(root.as_path()) || cwd.file_name().and_then(|n| n.to_str()) != Some(id)
    {
        return Err(NativeError::new(
            "INVALID_WORKSPACE",
            "任务目录不能经符号链接重定向",
        ));
    }
    std::fs::create_dir_all(&cwd)?;
    paths::restrict(&root, true)?;
    paths::restrict(&cwd, true)?;
    // 下载/字幕也必须经过同样校验，不能等到 FFmpeg 阶段才发现符号链接。
    for entry in std::fs::read_dir(&cwd)? {
        if entry?.file_type()?.is_symlink() {
            return Err(NativeError::new(
                "INVALID_WORKSPACE",
                "任务工作区包含符号链接",
            ));
        }
    }
    Ok(cwd)
}
pub async fn remove_artifacts(paths: &Paths, root: &std::path::Path, id: &str) -> Result<()> {
    let cwd = workspace(paths, root, id)?;
    let _guard = execution_guard(paths, &cwd)?;
    tokio::fs::remove_dir_all(cwd).await?;
    Ok(())
}
/// 固定 guard 位于任务目录外：清理目录时 Windows 仍可持锁，强退由 OS 释放。
/// 不 unlink guard，避免两个进程锁住不同 inode。
pub(crate) fn execution_guard(paths: &Paths, cwd: &std::path::Path) -> Result<std::fs::File> {
    let root = cwd
        .parent()
        .ok_or_else(|| NativeError::new("INVALID_WORKSPACE", "任务目录不合法"))?;
    let id = cwd
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or_else(|| NativeError::new("INVALID_TASK", "任务标识不合法"))?;
    let candidate = root.join(format!("{id}.export.guard"));
    let target = paths.mutable(&candidate)?;
    if candidate != target {
        return Err(NativeError::new(
            "INVALID_WORKSPACE",
            "任务锁不能经符号链接重定向",
        ));
    }
    let mut options = std::fs::OpenOptions::new();
    options.read(true).write(true).create(true).truncate(false);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let file = options.open(target)?;
    match file.try_lock() {
        Ok(()) => Ok(file),
        Err(std::fs::TryLockError::WouldBlock) => Err(NativeError::new(
            "TASK_BUSY",
            "任务正在执行，请先停止后再操作",
        )),
        Err(std::fs::TryLockError::Error(e)) => Err(e.into()),
    }
}
fn fingerprint(kind: &str, scope: Scope, track: &Track) -> String {
    format!(
        "{kind}:{}:{}:{}:{}:{}:{}:{}:{}:{}",
        if scope == Scope::Clip { "clip" } else { "full" },
        track.id,
        track.codec_family,
        track.codecs,
        track.bandwidth,
        track.initialization_range.start,
        track.initialization_range.end,
        track.index_range.start,
        track.index_range.end
    )
}
struct Prepared {
    kind: &'static str,
    track: Track,
    clip: Option<ClipTrackPlan>,
    resource: u64,
    filename: String,
    fingerprint: String,
}
impl Prepared {
    fn options<'a>(&'a self, cwd: &'a str, referer: &'a str) -> download::TrackDownload<'a> {
        download::TrackDownload {
            urls: &self.track.urls,
            output_filename: &self.filename,
            fingerprint: &self.fingerprint,
            resource_bytes: self.resource,
            range: self.clip.as_ref().map(|p| p.media_range),
            referer,
            cwd,
        }
    }
    fn bytes(&self) -> u64 {
        self.clip
            .as_ref()
            .map_or(self.resource, |p| p.download_bytes)
    }
}
async fn prepare(
    job: &Job,
    paths: &Paths,
    http: &Http,
    plan: &ExportPlan,
    kind: &'static str,
    track: Track,
    cwd: &str,
) -> Result<Prepared> {
    let mut clip = None;
    let resource;
    if let Some(range) = &plan.range {
        let mut parsed = None;
        for url in &track.urls {
            job.check()?;
            let result = download::fetch(
                job,
                paths,
                http,
                DownloadRequest {
                    url: url.clone(),
                    output_filename: format!("{kind}-head.m4s"),
                    headers_filename: format!("{kind}-head.headers"),
                    cwd: cwd.into(),
                    referer: plan.source_url.clone(),
                    range: Some(http::policy::ByteRange {
                        start: 0,
                        end: track.index_range.end,
                    }),
                    max_bytes: 2 * 1024 * 1024,
                    expected_resource_bytes: None,
                    max_time_seconds: Some(30),
                    single_attempt: None,
                },
                |_| {},
            )
            .await;
            match result {
                Ok(result) => {
                    let bytes =
                        tokio::fs::read(paths.child(cwd, &format!("{kind}-head.m4s"))?).await?;
                    if let Ok(index) = sidx::parse(&bytes, track.index_range) {
                        if let Some(size) = result.resource_bytes {
                            parsed = Some((index, size));
                            break;
                        }
                    }
                }
                Err(e) if e.code == "CANCELLED" => return Err(e),
                Err(_) => {}
            }
        }
        let (index, size) = parsed.ok_or_else(|| {
            NativeError::new("DOWNLOAD_FAILED", "所有 CDN 均无法读取当前轨道索引")
        })?;
        if kind == "video" {
            let actual = sidx::boundaries(&index)?;
            if !actual
                .start_times
                .iter()
                .any(|t| (t - range.start_seconds).abs() < 0.0005)
                || !actual
                    .end_times
                    .iter()
                    .any(|t| (t - range.end_seconds).abs() < 0.0005)
            {
                return Err(NativeError::new(
                    "INVALID_PLAN",
                    "视频切片时间必须来自当前轨道的 sidx 边界",
                ));
            }
        }
        let selected = sidx::clip(
            &index,
            range.start_seconds,
            range.end_seconds,
            kind == "video",
        )?;
        if selected.media_range.end >= size || selected.download_bytes > http::policy::MAX_BYTES {
            return Err(NativeError::new(
                "INVALID_SIZE",
                "切片范围超过当前媒体轨道限制",
            ));
        }
        clip = Some(selected);
        resource = size;
    } else {
        resource =
            download::probe(job, paths, http, &track.urls, cwd, &plan.source_url, kind).await?;
    }
    Ok(Prepared {
        kind,
        fingerprint: fingerprint(kind, plan.scope, &track),
        track,
        clip,
        resource,
        filename: if plan.scope == Scope::Clip {
            format!("{kind}-media.m4s")
        } else {
            format!("{kind}.m4s")
        },
    })
}
async fn save_subtitle(
    job: &Job,
    paths: &Paths,
    http: &Http,
    url: &str,
    plan: &ExportPlan,
    cwd: &str,
    companion: bool,
) -> Result<(PathBuf, u64)> {
    let prefix = if companion {
        "companion-subtitle"
    } else {
        "subtitle"
    };
    let result = download::fetch(
        job,
        paths,
        http,
        DownloadRequest {
            url: url.into(),
            output_filename: format!("{prefix}.json"),
            headers_filename: format!("{prefix}.headers"),
            cwd: cwd.into(),
            referer: plan.source_url.clone(),
            range: None,
            max_bytes: 10 * 1024 * 1024,
            expected_resource_bytes: None,
            max_time_seconds: Some(30),
            single_attempt: None,
        },
        |_| {},
    )
    .await?;
    let document = tokio::fs::read_to_string(paths.child(cwd, &format!("{prefix}.json"))?).await?;
    let output = paths.child(
        cwd,
        if companion {
            "companion.srt"
        } else {
            "output.srt"
        },
    )?;
    atomic::write(
        &output,
        subtitle::srt(&document, plan.range.as_ref())?.as_bytes(),
    )?;
    job.check()?;
    Ok((output, result.bytes))
}
fn media_clip(plan: &ClipTrackPlan) -> Clip {
    Clip {
        ffmpeg_start_seconds: plan.ffmpeg_start_seconds,
        ffmpeg_duration_seconds: plan.ffmpeg_duration_seconds,
    }
}
/// 读取已下载轨道文件头中的 sidx 起点；只读索引范围，不整文件载入。
/// 返回 None 表示无法判定，调用方需按“保留源时间轴”保守处理。
async fn track_earliest(paths: &Paths, cwd: &str, filename: &str, index_range: sidx::ByteRange) -> Option<f64> {
    use tokio::io::AsyncReadExt;
    let limit = usize::try_from(index_range.end.checked_add(1)?).ok()?.min(4 << 20);
    let file = tokio::fs::File::open(paths.child(cwd, filename).ok()?).await.ok()?;
    let mut bytes = Vec::with_capacity(limit);
    file.take(limit as u64).read_to_end(&mut bytes).await.ok()?;
    let index = sidx::parse(&bytes, index_range).ok()?;
    index.segments.first().map(|segment| segment.start_seconds)
}
/// 唯一导出用例。适配层提供可信环境/取消句柄，只渲染事件与保存任务结果。
pub async fn run(
    job: &Job,
    paths: &Paths,
    http: &Http,
    bilibili: &Bilibili,
    environment: ToolEnvironment,
    mut request: Request,
    events: OnEvent,
) -> Result<ExportResult> {
    job.check()?;
    request.input.clip_boundaries = None; // 当前媒体头部是执行时唯一边界证据。
    let plan = planner::intent(request.input)?;
    let cwd_path = workspace(paths, &request.workspace_root, &request.task_id)?;
    let _guard = execution_guard(paths, &cwd_path)?;
    let cwd = paths::display(&cwd_path);
    let output = paths.check(&request.output_directory)?;
    stage(&events, "preparing", "检查本机工具与输出目录");
    let tool = if plan.output_kind.is_media() {
        let tool = media::verify(
            job,
            environment.clone(),
            request.ffmpeg_source,
            &cwd_path,
            plan.output_extension == Extension::Flac,
        )
        .await?;
        if cfg!(debug_assertions) {
            media::verify_probe(environment.clone()).await?;
        }
        events(Event::Tool(tool.clone()));
        Some(tool)
    } else {
        None
    };
    let mut tracks = Vec::new();
    if plan.output_kind.is_media() {
        stage(&events, "indexing", "读取媒体长度与 DASH 索引");
        if plan.output_kind == OutputKind::Video {
            tracks.push(
                prepare(
                    job,
                    paths,
                    http,
                    &plan,
                    "video",
                    plan.selection.quality.as_ref().unwrap().video.clone(),
                    &cwd,
                )
                .await?,
            );
        }
        if let Some(audio) = plan.selection.audio.as_ref() {
            tracks.push(
                prepare(job, paths, http, &plan, "audio", audio.clone(), &cwd).await?,
            );
        }
    }
    let mut reusable = 0;
    for track in &tracks {
        reusable += download::reusable(paths, &track.options(&cwd, &plan.source_url)).await?;
        if let Some(clip) = &track.clip {
            reusable += clip.head_range.bytes()?;
        }
    }
    let source_video = tracks
        .iter()
        .find(|t| t.kind == "video")
        .map_or(0, Prepared::bytes);
    let source_audio = tracks
        .iter()
        .find(|t| t.kind == "audio")
        .map_or(0, Prepared::bytes);
    publish::preflight(
        paths,
        job,
        &output,
        &cwd_path,
        &SpaceInput {
            scope: plan.scope,
            output_kind: plan.output_kind,
            output_extension: plan.output_extension,
            source_video_bytes: source_video as f64,
            source_audio_bytes: source_audio as f64,
            reusable_bytes: reusable as f64,
        },
    )
    .await?;
    if plan.output_kind == OutputKind::Danmaku {
        let items = danmaku::fetch(job, http, bilibili, &plan, &events).await?;
        stage(&events, "processing", "生成弹幕 XML 与 ASS");
        let (xml, ass) = danmaku::publish_pair(
            job,
            paths,
            &items,
            plan.range.as_ref(),
            &cwd_path,
            &output,
            &request.output_filename,
        )
        .await?;
        let mut result = ExportResult {
            title: plan.selection.video.title.clone(),
            bvid: plan.selection.video.bvid.clone(),
            scope: plan.scope,
            output_kind: plan.output_kind,
            output_path: paths::display(&xml),
            duration_seconds: plan.planned_duration_seconds,
            source_bytes: 0,
            media_description: "弹幕 · XML + ASS".into(),
            subtitle_path: None,
            subtitle_label: None,
            danmaku_xml_path: Some(paths::display(&xml)),
            danmaku_ass_path: Some(paths::display(&ass)),
            companion_warnings: Vec::new(),
        };
        cleanup_workspace(&cwd_path, &mut result).await;
        if let Err(e) = job.check() {
            for file in [&xml, &ass] {
                let _ = tokio::fs::remove_file(file).await;
            }
            return Err(e);
        }
        stage(&events, "completed", "弹幕 XML 与 ASS 已保存");
        return Ok(result);
    }
    let extension = match plan.output_extension {
        Extension::Mp4 => "mp4",
        Extension::M4a => "m4a",
        Extension::Flac => "flac",
        Extension::Srt => "srt",
        Extension::Xml => "xml",
    };
    let temporary;
    let mut source_bytes = 0;
    let mut duration = plan.planned_duration_seconds;
    if plan.output_kind == OutputKind::Subtitle {
        stage(&events, "downloading", "下载字幕");
        let selected = plan.selection.subtitle.as_ref().unwrap();
        let saved = save_subtitle(job, paths, http, &selected.url, &plan, &cwd, false).await?;
        temporary = saved.0;
        source_bytes = saved.1;
    } else {
        let total = source_video + source_audio;
        for track in &tracks {
            stage(&events, "downloading", format!("下载{}轨道", track.kind));
            let head = track.clip.as_ref().map_or(0, |p| p.head_range.end + 1);
            source_bytes += head;
            let bytes = download::run(
                job,
                paths,
                http,
                &track.options(&cwd, &plan.source_url),
                |p| progress(&events, "下载媒体", p, source_bytes, total),
            )
            .await?;
            source_bytes += bytes;
        }
        stage(&events, "processing", "处理媒体文件");
        let audio = tracks.iter().find(|t| t.kind == "audio");
        let processed = if plan.output_kind == OutputKind::Video {
            let video = tracks.iter().find(|t| t.kind == "video").unwrap();
            let video_clip = video.clip.as_ref().map(media_clip);
            // 完整分 P 没有裁剪计划，但选了音轨就必须合流；只有“不要音频”时 tracks 里才没有 audio。
            let audio_clip = audio.map(|a| {
                a.clip.as_ref().map(media_clip).unwrap_or(Clip {
                    ffmpeg_start_seconds: 0.0,
                    ffmpeg_duration_seconds: plan.planned_duration_seconds,
                })
            });
            // 直播回放的两条轨道可能带不同的 media time 起点，完整合流前需要读出差值。
            let audio_lead = match (audio, plan.scope == Scope::Full) {
                (Some(audio_track), true) => match (
                    track_earliest(paths, &cwd, "video.m4s", video.track.index_range).await,
                    track_earliest(paths, &cwd, "audio.m4s", audio_track.track.index_range).await,
                ) {
                    (Some(video_start), Some(audio_start)) => Some(video_start - audio_start),
                    _ => None,
                },
                _ => None,
            };
            media::video(
                job,
                paths,
                &cwd,
                tool.as_ref().unwrap(),
                media::plan::VideoTracks {
                    video: video_clip.as_ref(),
                    audio: audio_clip.as_ref(),
                    audio_lead,
                },
                Arc::new(|_| {}),
            )
            .await?
        } else {
            let audio = audio.unwrap();
            let clip = audio.clip.as_ref().map(media_clip);
            let format = match audio.track.codec_family.as_str() {
                "flac" => AudioFormat::Flac,
                "ec3" => AudioFormat::Ec3,
                _ => AudioFormat::M4a,
            };
            media::audio(
                job,
                paths,
                &cwd,
                tool.as_ref().unwrap(),
                clip.as_ref(),
                &format,
                Arc::new(|_| {}),
            )
            .await?
        };
        if processed.exit_code != 0 {
            // 不输出 FFmpeg 原始行，其中可能含轨道签名或环境路径。
            return Err(NativeError::new(
                "MEDIA_FAILED",
                format!("FFmpeg 执行失败（{}）", processed.exit_code),
            ));
        }
        stage(&events, "verifying", "检查输出文件");
        let filename = format!("output.{extension}");
        temporary = paths.child(&cwd, &filename)?;
        if tokio::fs::metadata(&temporary).await?.len() == 0 {
            return Err(NativeError::new("MEDIA_FAILED", "FFmpeg 输出为空"));
        }
        if cfg!(debug_assertions) {
            let probe =
                media::probe(job, paths, &cwd, &filename, environment, Arc::new(|_| {})).await?;
            duration = probe.stdout.trim().parse::<f64>().unwrap_or(f64::NAN);
            if probe.exit_code != 0
                || !duration.is_finite()
                || duration <= 0.0
                || (duration - plan.planned_duration_seconds).abs()
                    > 2.0_f64.max(plan.planned_duration_seconds * 0.002)
            {
                return Err(NativeError::new("MEDIA_FAILED", "输出时长校验失败"));
            }
        }
    }
    let destination = publish::destination(paths, &output, &request.output_filename, extension)?;
    publish::publish(paths, job, &temporary, &destination, &output).await?;
    if job.check().is_err() {
        let _ = tokio::fs::remove_file(&destination).await;
        return Err(NativeError::cancelled());
    }
    let description = if plan.output_kind == OutputKind::Subtitle {
        format!("字幕 · {}", plan.selection.subtitle.as_ref().unwrap().label)
    } else if let Some(quality) = plan
        .selection
        .quality
        .as_ref()
        .filter(|_| plan.output_kind == OutputKind::Video)
    {
        let picture = format!(
            "{} · {}×{} {}",
            quality.label,
            quality.video.width.map_or("?".into(), |n| n.to_string()),
            quality.video.height.map_or("?".into(), |n| n.to_string()),
            quality.video.codecs,
        );
        match plan.selection.audio.as_ref() {
            Some(audio) => format!("{picture} + {}", audio.codecs),
            None => format!("{picture} · 无音频"),
        }
    } else {
        let audio = plan.selection.audio.as_ref().unwrap();
        format!(
            "{} · {} kbps",
            match audio.codec_family.as_str() {
                "flac" => "Hi-Res FLAC",
                "ec3" => "杜比全景声 EC-3",
                _ => "AAC",
            },
            (audio.bandwidth / 1000.0).round()
        )
    };
    let mut result = ExportResult {
        title: plan.selection.video.title.clone(),
        bvid: plan.selection.video.bvid.clone(),
        scope: plan.scope,
        output_kind: plan.output_kind,
        output_path: paths::display(&destination),
        duration_seconds: duration,
        source_bytes,
        media_description: description,
        subtitle_path: None,
        subtitle_label: None,
        danmaku_xml_path: None,
        danmaku_ass_path: None,
        companion_warnings: Vec::new(),
    };
    if let Some(wanted) = &plan.companion_subtitle {
        let companion = async {
            stage(&events, "downloading", "刷新附带字幕");
            let subtitles = bilibili
                .resolve_subtitles(http, job, &plan.selection.video, &plan.selection.part)
                .await?;
            let found = subtitles
                .iter()
                .find(|s| s.id == wanted.id)
                .or_else(|| subtitles.iter().find(|s| s.language == wanted.language))
                .ok_or_else(|| NativeError::new("SUBTITLE_UNAVAILABLE", "原字幕已不可用"))?;
            let (temporary, _) =
                save_subtitle(job, paths, http, &found.url, &plan, &cwd, true).await?;
            let destination =
                publish::destination(paths, &output, &request.output_filename, "srt")?;
            publish::publish(paths, job, &temporary, &destination, &output).await?;
            if job.check().is_err() {
                let _ = tokio::fs::remove_file(&destination).await;
                return Err(NativeError::cancelled());
            }
            Ok::<_, NativeError>((paths::display(&destination), found.label.clone()))
        }
        .await;
        match companion {
            Ok((path, label)) => {
                result.subtitle_path = Some(path);
                result.subtitle_label = Some(label);
            }
            Err(e) => result
                .companion_warnings
                .push(format!("附带字幕未导出：{}", e.message)),
        }
    }
    if plan.companion_danmaku.is_some() {
        let companion = async {
            let items = danmaku::fetch(job, http, bilibili, &plan, &events).await?;
            let (xml, ass) = danmaku::publish_pair(
                job,
                paths,
                &items,
                plan.range.as_ref(),
                &cwd_path,
                &output,
                &request.output_filename,
            )
            .await?;
            Ok::<_, NativeError>((paths::display(&xml), paths::display(&ass)))
        }
        .await;
        match companion {
            Ok((xml, ass)) => {
                result.danmaku_xml_path = Some(xml);
                result.danmaku_ass_path = Some(ass);
            }
            Err(e) => result
                .companion_warnings
                .push(format!("弹幕未导出：{}", e.message)),
        }
    }
    cleanup_workspace(&cwd_path, &mut result).await;
    stage(&events, "completed", "文件已保存");
    Ok(result)
}
async fn cleanup_workspace(cwd: &std::path::Path, result: &mut ExportResult) {
    if let Err(e) = tokio::fs::remove_dir_all(cwd).await {
        result.companion_warnings.push(format!(
            "任务临时目录清理失败：{}（{}）",
            paths::display(cwd),
            e
        ));
    }
}
