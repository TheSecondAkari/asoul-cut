//! 小型更新响应与任务封面 IPC；B 站认证/媒体请求只能经共享业务用例。
use crate::{error::Result, jobs::Jobs};
pub use asoul_cut_core::http::{Http, ImageRequest, ImageResult, TextRequest, TextResult};
use tauri::State;

#[tauri::command]
pub async fn fetch_text(
    id: String,
    request: TextRequest,
    jobs: State<'_, Jobs>,
    http: State<'_, Http>,
) -> Result<TextResult> {
    if request.cookie_header.is_some()
        || request
            .allowed_hosts
            .iter()
            .any(|h| ["api.bilibili.com", "passport.bilibili.com"].contains(&h.as_str()))
    {
        return Err(crate::error::NativeError::new(
            "INVALID_HOST",
            "B 站请求必须使用原生业务用例",
        ));
    }
    asoul_cut_core::http::fetch_text(id, request, &jobs, &http).await
}
#[tauri::command]
pub async fn fetch_image(
    id: String,
    request: ImageRequest,
    jobs: State<'_, Jobs>,
    http: State<'_, Http>,
) -> Result<ImageResult> {
    asoul_cut_core::http::fetch_image(id, request, &jobs, &http).await
}
