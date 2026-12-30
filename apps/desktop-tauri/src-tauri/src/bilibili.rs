//! GUI 认证/解析 IPC；会话、门控与归一化全部由共享内核负责。
use crate::{error::Result, http::Http, jobs::Jobs};
use asoul_cut_core::{
    algorithms::planner::{Part, Video},
    bilibili::{
        auth::{LoginProgress, User},
        normalize::{Collection, Playable},
        Bilibili,
    },
};
use serde::Deserialize;
use tauri::{Emitter, State};

#[derive(Deserialize)]
pub struct EmptyRequest {}
#[tauri::command]
pub async fn restore_login(
    id: String,
    request: EmptyRequest,
    jobs: State<'_, Jobs>,
    http: State<'_, Http>,
    bilibili: State<'_, Bilibili>,
) -> Result<Option<User>> {
    let _ = request;
    let job = jobs.start(&id)?;
    bilibili.restore_login(&http, &job).await
}
#[tauri::command]
pub async fn logout_login(bilibili: State<'_, Bilibili>) -> Result<()> {
    bilibili.logout().await
}
#[tauri::command]
pub async fn login_qr(
    app: tauri::AppHandle,
    id: String,
    request: EmptyRequest,
    jobs: State<'_, Jobs>,
    http: State<'_, Http>,
    bilibili: State<'_, Bilibili>,
) -> Result<User> {
    let _ = request;
    let job = jobs.start(&id)?;
    bilibili
        .login_qr(&http, &job, |p: LoginProgress| {
            let _ = app.emit_to("main", &format!("job:{id}"), &p);
        })
        .await
}
#[derive(Deserialize)]
pub struct VideoRequest {
    source: String,
}
#[tauri::command]
pub async fn resolve_video(
    id: String,
    request: VideoRequest,
    jobs: State<'_, Jobs>,
    http: State<'_, Http>,
    bilibili: State<'_, Bilibili>,
) -> Result<Video> {
    let job = jobs.start(&id)?;
    bilibili.resolve_video(&http, &job, &request.source).await
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayableRequest {
    video: Video,
    part: Part,
    include_subtitles: Option<bool>,
    allow_empty_video: Option<bool>,
}
#[tauri::command]
pub async fn resolve_playable(
    id: String,
    request: PlayableRequest,
    jobs: State<'_, Jobs>,
    http: State<'_, Http>,
    bilibili: State<'_, Bilibili>,
) -> Result<Playable> {
    let job = jobs.start(&id)?;
    bilibili
        .resolve_playable(
            &http,
            &job,
            request.video,
            request.part,
            request.include_subtitles.unwrap_or(true),
            request.allow_empty_video.unwrap_or(false),
        )
        .await
}
#[derive(Deserialize)]
pub struct CollectionRequest {
    collection: Option<Collection>,
    source: Option<String>,
}
#[tauri::command]
pub async fn resolve_collection(
    app: tauri::AppHandle,
    id: String,
    request: CollectionRequest,
    jobs: State<'_, Jobs>,
    http: State<'_, Http>,
    bilibili: State<'_, Bilibili>,
) -> Result<Collection> {
    let job = jobs.start(&id)?;
    let collection = match request.collection {
        Some(c) => c,
        None => {
            let (mid, collection_id) =
                Bilibili::collection_reference(request.source.as_deref().unwrap_or(""))?;
            Collection {
                id: collection_id,
                mid,
                title: String::new(),
                total: None,
                complete: false,
                entries: Vec::new(),
            }
        }
    };
    bilibili
        .resolve_collection(&http, &job, collection, |count, total| {
            let _ = app.emit_to("main", &format!("job:{id}"), [count, total]);
        })
        .await
}
