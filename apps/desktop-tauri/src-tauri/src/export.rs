//! GUI 导出窄适配；固定随包工具，事件与取消沿用预约协议。
use crate::{
    diagnostics::Diagnostics, error::Result, files::paths::Paths, http::Http, jobs::Jobs,
    media::tools,
};
use asoul_cut_core::{
    bilibili::Bilibili,
    export::{self, ExportResult},
    media::tools::FfmpegSource,
};
use std::sync::Arc;
use tauri::{Emitter, Manager, State};

#[tauri::command]
pub fn match_batch_tracks(
    qualities: Vec<asoul_cut_core::algorithms::planner::Quality>,
    audio: Vec<asoul_cut_core::algorithms::planner::Track>,
    preferences: asoul_cut_core::algorithms::matching::Preferences,
    adjusted: Option<asoul_cut_core::algorithms::matching::Override>,
) -> asoul_cut_core::algorithms::matching::Match {
    asoul_cut_core::algorithms::matching::select(&qualities, &audio, &preferences, adjusted)
}

#[tauri::command]
pub fn create_export_plan(
    input: asoul_cut_core::algorithms::planner::Input,
) -> Result<asoul_cut_core::algorithms::planner::ExportPlan> {
    asoul_cut_core::algorithms::planner::create(input)
}

#[tauri::command]
pub async fn resolve_clip_boundaries(
    id: String,
    request: export::preview::Request,
    paths: State<'_, Paths>,
    jobs: State<'_, Jobs>,
    http: State<'_, Http>,
) -> Result<export::preview::Preview> {
    let job = jobs.start(&id)?;
    export::preview::resolve(&job, &paths, &http, request).await
}

#[tauri::command]
pub async fn restore_task_input(
    app: tauri::AppHandle,
    id: String,
    request: asoul_cut_core::tasks::Recipe,
    paths: State<'_, Paths>,
    jobs: State<'_, Jobs>,
    http: State<'_, Http>,
) -> Result<asoul_cut_core::tasks::Restored> {
    let job = jobs.start(&id)?;
    asoul_cut_core::tasks::restore(&job, &paths, &http, &app.state::<Bilibili>(), request).await
}

#[tauri::command]
pub async fn export_task(
    app: tauri::AppHandle,
    id: String,
    mut request: export::Request,
    paths: State<'_, Paths>,
    jobs: State<'_, Jobs>,
    http: State<'_, Http>,
    diagnostics: State<'_, Arc<Diagnostics>>,
) -> Result<ExportResult> {
    let job = jobs.start(&id)?;
    request.ffmpeg_source = FfmpegSource::Bundled;
    let logger = diagnostics.inner().clone();
    logger.write(
        "INFO",
        "task.start",
        Some(&id),
        None,
        None,
        Some(&format!(
            "bvid={} cid={} page={} scope={:?} kind={:?} output={} workspace={}",
            request.input.selection.video.bvid,
            request.input.selection.part.cid,
            request.input.selection.part.page,
            request.input.scope,
            request.input.output_kind,
            request
                .output_directory
                .join(&request.output_filename)
                .display(),
            request.workspace_root.display(),
        )),
    );
    let bilibili = app.state::<Bilibili>();
    let events_app = app.clone();
    let stage_logger = logger.clone();
    let stage_task = id.clone();
    let event_id = id.clone();
    // 只记录阶段切换与工具选择，避免进度回调把日志刷满。
    let last_stage = Arc::new(std::sync::Mutex::new(String::new()));
    let stage_tracker = last_stage.clone();
    let events: export::OnEvent = Arc::new(move |event| {
        match &event {
            export::Event::Progress(progress) => {
                let changed = {
                    let mut last = stage_tracker
                        .lock()
                        .unwrap_or_else(|poisoned| poisoned.into_inner());
                    if last.as_str() == progress.stage {
                        false
                    } else {
                        *last = progress.stage.to_owned();
                        true
                    }
                };
                if changed {
                    stage_logger.write(
                        "INFO",
                        "task.stage",
                        Some(&stage_task),
                        Some(progress.stage),
                        None,
                        Some(&progress.message),
                    );
                }
            }
            export::Event::Tool(info) => stage_logger.write(
                "INFO",
                "task.tool",
                Some(&stage_task),
                None,
                None,
                Some(&format!(
                    "path={} version={}",
                    info.path.display(),
                    info.version
                )),
            ),
        }
        let _ = events_app.emit_to("main", &format!("job:{event_id}"), &event);
    });
    // 工具定位失败发生在导出执行器之前，同样写入失败日志，不依赖前端上报。
    let tools = match tools::environment(&app) {
        Ok(tools) => tools,
        Err(error) => {
            let stage = current_stage(&last_stage);
            logger.write(
                "ERROR",
                "task.failure",
                Some(&id),
                stage.as_deref(),
                Some(error.code),
                Some(&error.message),
            );
            return Err(error);
        }
    };
    let result = export::run(&job, &paths, &http, &bilibili, tools, request, events).await;
    match &result {
        Ok(value) => logger.write(
            "INFO",
            "task.complete",
            Some(&id),
            None,
            None,
            Some(&format!(
                "output={} duration={:.1}s bytes={}",
                value.output_path, value.duration_seconds, value.source_bytes
            )),
        ),
        Err(error) => {
            let stage = current_stage(&last_stage);
            logger.write(
                "ERROR",
                "task.failure",
                Some(&id),
                stage.as_deref(),
                Some(error.code),
                Some(&error.message),
            );
        }
    }
    result
}

/// 当前阶段只用于失败日志；空字符串表示尚未收到进度。
fn current_stage(tracker: &std::sync::Mutex<String>) -> Option<String> {
    let stage = tracker
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .clone();
    (!stage.is_empty()).then_some(stage)
}
