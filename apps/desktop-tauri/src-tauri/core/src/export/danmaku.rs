//! 独立与附带弹幕共用获取和成对发布；半对失败/取消只回滚本次成功写入的路径。
use super::{publish, stage, OnEvent};
use crate::{
    algorithms::planner::{ExportPlan, TimeRange},
    bilibili::{danmaku, Bilibili},
    error::{NativeError, Result},
    files::{atomic, paths::Paths},
    http::Http,
    jobs::Job,
};
use std::path::{Path, PathBuf};

pub(super) async fn fetch(
    job: &Job,
    http: &Http,
    bilibili: &Bilibili,
    plan: &ExportPlan,
    events: &OnEvent,
) -> Result<Vec<danmaku::Item>> {
    stage(events, "downloading", "获取弹幕");
    let items = bilibili
        .danmaku(
            http,
            job,
            danmaku::FetchOptions {
                cid: plan.selection.part.cid,
                duration: plan.selection.part.duration_seconds,
                referer: &plan.source_url,
                range: plan.range.as_ref(),
            },
            |n, total| stage(events, "downloading", format!("获取弹幕 {n} / {total}")),
        )
        .await?;
    job.check()?;
    Ok(items)
}

pub(super) async fn publish_pair(
    job: &Job,
    paths: &Paths,
    items: &[danmaku::Item],
    range: Option<&TimeRange>,
    cwd: &Path,
    output: &Path,
    filename: &str,
) -> Result<(PathBuf, PathBuf)> {
    job.check()?;
    if danmaku::select(items, range).is_empty() {
        return Err(NativeError::new("EMPTY_DANMAKU", "所选范围内没有弹幕"));
    }
    let destinations = publish::destinations(paths, output, filename, &["xml", "ass"])?;
    let mut published = Vec::new();
    let result = async {
        for ((extension, text), destination) in [
            ("xml", danmaku::xml(items, range)),
            ("ass", danmaku::ass(items, range)),
        ]
        .into_iter()
        .zip(&destinations)
        {
            job.check()?;
            let temporary = paths.mutable(cwd.join(format!("danmaku.{extension}")))?;
            atomic::write(&temporary, text.as_bytes())?;
            publish::publish(paths, job, &temporary, destination, output).await?;
            published.push(destination.clone());
            job.check()?;
        }
        Ok(())
    }
    .await;
    if let Err(e) = result {
        for file in published {
            let _ = tokio::fs::remove_file(file).await;
        }
        return Err(e);
    }
    Ok((destinations[0].clone(), destinations[1].clone()))
}
