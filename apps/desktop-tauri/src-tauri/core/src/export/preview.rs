//! GUI/CLI 共用的短期索引预览；工作区由内核生成，取消后等待下载收尾再清理。
use crate::{
    algorithms::{
        planner::{Part, Track, Video},
        sidx::{self, SidxIndex},
    },
    error::{NativeError, Result},
    files::paths::{self, Paths},
    http::{policy::ByteRange, DownloadRequest, Http},
    jobs::Job,
};
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Request {
    pub video: Video,
    pub part: Part,
    pub track: Track,
    pub kind: String,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub start_times: Vec<f64>,
    pub end_times: Vec<f64>,
    pub index: SidxIndex,
}
pub async fn resolve(job: &Job, paths: &Paths, http: &Http, request: Request) -> Result<Preview> {
    if !matches!(request.kind.as_str(), "video" | "audio")
        || !request
            .video
            .parts
            .iter()
            .any(|p| p.cid == request.part.cid && p.page == request.part.page)
        || request.track.index_range.end >= 2 * 1024 * 1024
    {
        return Err(NativeError::new("INVALID_PLAN", "索引预览参数不合法"));
    }
    let cwd = paths.mutable(paths.temp.join(format!("sidx-{}", uuid::Uuid::new_v4())))?;
    tokio::fs::create_dir_all(&cwd).await?;
    paths::restrict(&cwd, true)?;
    let result = async {
        let mut last = NativeError::new("DOWNLOAD_FAILED", "当前轨道没有可用 CDN");
        for url in request.track.urls {
            job.check()?;
            let downloaded = super::download::fetch(
                job,
                paths,
                http,
                DownloadRequest {
                    url,
                    output_filename: "index.m4s".into(),
                    headers_filename: "index.headers".into(),
                    cwd: paths::display(&cwd),
                    referer: format!(
                        "https://www.bilibili.com/video/{}?p={}",
                        request.video.bvid, request.part.page
                    ),
                    range: Some(ByteRange {
                        start: 0,
                        end: request.track.index_range.end,
                    }),
                    max_bytes: 2 * 1024 * 1024,
                    expected_resource_bytes: None,
                    max_time_seconds: Some(30),
                    single_attempt: None,
                },
                |_| {},
            )
            .await;
            let parsed = match downloaded {
                Ok(_) => sidx::parse(
                    &tokio::fs::read(cwd.join("index.m4s")).await?,
                    request.track.index_range,
                ),
                Err(e) => Err(e),
            };
            match parsed {
                Ok(index) => {
                    let b = sidx::boundaries(&index)?;
                    return Ok(Preview {
                        start_times: b.start_times,
                        end_times: b.end_times,
                        index,
                    });
                }
                Err(e) if e.code == "CANCELLED" => return Err(e),
                Err(e) => last = e,
            }
        }
        Err(last)
    }
    .await;
    let cleanup = tokio::fs::remove_dir_all(cwd).await;
    match result {
        Ok(value) => {
            cleanup?;
            Ok(value)
        }
        Err(e) => Err(e),
    }
}
