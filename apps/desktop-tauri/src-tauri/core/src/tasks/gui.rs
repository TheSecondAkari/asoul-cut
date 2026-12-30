//! GUI 记录/队列规则；React 只持有展示快照及操作控制器，不定义任务状态语义。
use super::{Recipe, Restored};
use crate::{
    algorithms::{
        planner,
        space::{OutputKind, Scope},
    },
    bilibili::normalize::track_key,
    error::{NativeError, Result},
    files::paths::Paths,
    storage,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
const KEY: &str = "download-tasks-v6";

fn compact(value: &mut Value) {
    match value {
        Value::Object(map) => {
            map.retain(|_, v| !v.is_null());
            for v in map.values_mut() {
                compact(v);
            }
        }
        Value::Array(a) => {
            for v in a {
                compact(v);
            }
        }
        _ => {}
    }
}
pub fn create(input: Restored, workspace_root: String) -> Result<Value> {
    let plan = &input.plan;
    let selection = &plan.selection;
    let recipe = Recipe {
        version: 3,
        bvid: selection.video.bvid.clone(),
        cid: selection.part.cid,
        page: selection.part.page,
        scope: plan.scope,
        output_kind: plan.output_kind,
        quality_id: selection.quality.as_ref().map(|q| q.id),
        video_track_key: selection.quality.as_ref().map(|q| track_key(&q.video)),
        audio_id: selection.audio.as_ref().map(|a| a.id),
        audio_track_key: selection.audio.as_ref().map(track_key),
        no_audio: plan.output_kind == OutputKind::Video && selection.audio.is_none(),
        subtitle_id: selection.subtitle.as_ref().map(|s| s.id.clone()),
        subtitle_language: selection.subtitle.as_ref().map(|s| s.language.clone()),
        companion_subtitle: plan
            .companion_subtitle
            .as_ref()
            .map(|s| super::SubtitleIdentity {
                id: Some(s.id.clone()),
                language: Some(s.language.clone()),
            }),
        companion_danmaku: plan.companion_danmaku.clone(),
        range: plan.range.as_ref().map(|r| super::Range {
            start_seconds: r.start_seconds,
            end_seconds: r.end_seconds,
        }),
        output_directory: input.output_directory.clone(),
        output_filename: input.output_filename.clone(),
        workspace_root: workspace_root.clone(),
        context: input.context.clone(),
    };
    recipe.validate()?;
    // 重新校验所有派生字段，不能信任前端自行构造的 ExportPlan。
    let validated = planner::intent(planner::Input {
        scope: plan.scope,
        output_kind: plan.output_kind,
        selection: selection.clone(),
        start_seconds: plan.range.as_ref().map(|r| r.start_seconds),
        end_seconds: plan.range.as_ref().map(|r| r.end_seconds),
        duration_seconds: plan.range.as_ref().map(|r| r.duration_seconds),
        clip_boundaries: None,
        companion_subtitle: plan.companion_subtitle.as_ref().map(|s| planner::Subtitle {
            id: s.id.clone(),
            language: s.language.clone(),
            label: s.label.clone(),
            source_kind: s.source_kind.clone(),
            url: String::new(),
        }),
        companion_danmaku: plan.companion_danmaku.clone(),
    })?;
    let now = crate::cli_tasks::now_iso_date();
    let audio_label = match (selection.audio.as_ref(), plan.output_kind) {
        (Some(t), _) => Some(format!(
            "{} · {:.0} kbps",
            match t.codec_family.as_str() {
                "flac" => "Hi-Res FLAC",
                "ec3" => "杜比全景声 EC-3",
                _ => "AAC",
            },
            (t.bandwidth / 1000.0).round()
        )),
        (None, OutputKind::Video) => Some("无音频 · 纯画面".into()),
        (None, _) => None,
    };
    let quality_label = if plan.output_kind == OutputKind::Video {
        selection.quality.as_ref().map(|q| {
            format!(
                "{} · {}×{} · {} · {:.0} kbps",
                q.label,
                q.video
                    .width
                    .map(|n| n.to_string())
                    .unwrap_or_else(|| "?".into()),
                q.video
                    .height
                    .map(|n| n.to_string())
                    .unwrap_or_else(|| "?".into()),
                q.video.codecs,
                (q.video.bandwidth / 1000.0).round()
            )
        })
    } else {
        None
    };
    let range_label = if plan.scope == Scope::Full {
        "完整分 P".into()
    } else {
        let r = validated
            .range
            .as_ref()
            .ok_or_else(|| NativeError::new("INVALID_PLAN", "切片缺少时间范围"))?;
        format!("{:.1}s - {:.1}s", r.start_seconds, r.end_seconds)
    };
    let mut record = json!({
        "id": uuid::Uuid::new_v4().to_string(), "status": "pending",
        "createdAt": now, "updatedAt": now,
        "title": selection.video.title, "bvid": selection.video.bvid,
        "ownerName": selection.video.owner.name, "coverUrl": selection.video.cover_url,
        "sourceUrl": validated.source_url, "partLabel": format!("P{} · {}", selection.part.page, selection.part.title),
        "scope": plan.scope, "outputKind": plan.output_kind,
        "qualityLabel": quality_label, "audioLabel": audio_label,
        "subtitleLabel": selection.subtitle.as_ref().map(|s| &s.label), "rangeLabel": range_label,
        "outputDirectory": input.output_directory, "outputFilename": input.output_filename,
        "workspaceRoot": workspace_root, "outputExtension": validated.output_extension,
        "estimatedBytes": plan.estimated_bytes, "progress": { "stage": "preparing", "message": "等待下载" },
        "context": input.context, "recipe": recipe,
    });
    compact(&mut record);
    Ok(record)
}
fn valid_task(v: &Value) -> bool {
    let strings = [
        "id",
        "title",
        "bvid",
        "createdAt",
        "updatedAt",
        "sourceUrl",
        "outputDirectory",
        "outputFilename",
        "workspaceRoot",
    ];
    strings.iter().all(|k| v[*k].is_string())
        && matches!(
            v["status"].as_str(),
            Some("pending" | "running" | "paused" | "completed" | "failed")
        )
        && matches!(v["scope"].as_str(), Some("clip" | "full"))
        && matches!(
            v["outputKind"].as_str(),
            Some("video" | "audio" | "subtitle" | "danmaku")
        )
        && matches!(
            v["outputExtension"].as_str(),
            Some("mp4" | "m4a" | "flac" | "srt" | "xml")
        )
        && v["progress"]["message"].is_string()
        && (v["status"] != "completed" || v["result"]["outputPath"].is_string())
}
#[derive(Serialize)]
pub struct History {
    pub tasks: Vec<Value>,
    pub drafts: Vec<Value>,
}
pub fn load(paths: &Paths) -> Result<History> {
    let Some(raw) = storage::read_stored_data(KEY.into(), paths)? else {
        return Ok(History {
            tasks: Vec::new(),
            drafts: Vec::new(),
        });
    };
    let records: Vec<Value> = serde_json::from_str(&raw).map_err(|_| {
        NativeError::new(
            "INVALID_HISTORY",
            "任务历史内容损坏，已保留原记录，请检查存储后重试",
        )
    })?;
    let mut tasks = Vec::new();
    let mut drafts = Vec::new();
    for mut v in records {
        if v["status"] == "draft" {
            drafts.push(v);
            continue;
        }
        if !valid_task(&v) {
            continue;
        }
        let recipe = serde_json::from_value::<Recipe>(v["recipe"].clone())
            .ok()
            .filter(|r| r.validate().is_ok() && r.workspace_root == v["workspaceRoot"]);
        if recipe.is_none() {
            v.as_object_mut().map(|m| m.remove("recipe"));
        }
        if v["status"] == "running" {
            v["status"] = json!("failed");
            v["progress"] = json!({ "stage": "preparing", "message": "上次运行中断" });
            v["error"] = json!(if recipe.is_some() {
                "上次运行中断，请确认没有旧进程后手动重试"
            } else {
                "上次运行中断，任务执行信息已失效"
            });
        }
        tasks.push(v);
    }
    Ok(History { tasks, drafts })
}
pub fn save(paths: &Paths, tasks: Vec<Value>, drafts: Vec<Value>) -> Result<()> {
    let mut records: Vec<_> = tasks
        .iter()
        .filter(|t| t["status"] != "completed" && t["recipe"].is_object())
        .cloned()
        .collect();
    let mut completed: Vec<_> = tasks
        .into_iter()
        .filter(|t| t["status"] == "completed" && t["result"].is_object())
        .collect();
    completed.sort_by(|a, b| b["updatedAt"].as_str().cmp(&a["updatedAt"].as_str()));
    records.extend(completed.into_iter().take(100));
    records.extend(drafts);
    storage::write_stored_data(KEY.into(), serde_json::to_string(&records)?, paths)
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueueItem {
    pub id: String,
    pub status: String,
}
pub fn next(tasks: &[QueueItem], excluded: &[String]) -> Option<String> {
    if tasks
        .iter()
        .any(|t| matches!(t.status.as_str(), "paused" | "running"))
    {
        return None;
    }
    tasks
        .iter()
        .rev()
        .find(|t| t.status == "pending" && !excluded.contains(&t.id))
        .map(|t| t.id.clone())
}
pub fn failure_status(code: &str) -> &'static str {
    if matches!(
        code,
        "CANCELLED" | "NOT_LOGGED_IN" | "RATE_LIMITED" | "INSUFFICIENT_SPACE"
    ) {
        "paused"
    } else {
        "failed"
    }
}

/// 返回状态补丁；前端仅在快照状态仍相同时应用，防异步操作覆盖新终态。
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Action {
    pub task: Value,
    pub action: String,
    pub code: Option<String>,
    pub message: Option<String>,
    pub result: Option<Value>,
}
pub fn transition(input: Action) -> Result<Value> {
    let task = input.task;
    let status = task["status"].as_str().unwrap_or_default();
    let mut progress = task["progress"].clone();
    let mut patch = json!({"updatedAt":crate::cli_tasks::now_iso_date()});
    match input.action.as_str() {
        "pause" if matches!(status, "pending" | "running") => {
            patch["status"] = json!("paused");
            progress["message"] = json!("任务已暂停");
            progress["bytesPerSecond"] = json!(0);
            progress["etaSeconds"] = Value::Null;
        }
        "resume" | "retry" if matches!(status, "paused" | "failed") => {
            let recipe: Recipe = serde_json::from_value(task["recipe"].clone()).map_err(|_| {
                NativeError::new("INVALID_RECIPE", "任务执行信息已失效，请重新添加")
            })?;
            recipe.validate()?;
            patch["status"] = json!("pending");
            progress["stage"] = json!("preparing");
            progress["message"] = json!(if input.action == "resume" {
                "等待继续下载"
            } else {
                "等待重试"
            });
            progress["bytesPerSecond"] = json!(0);
            progress["etaSeconds"] = Value::Null;
            patch["error"] = Value::Null;
            patch["result"] = Value::Null;
        }
        "start" if status == "pending" => {
            patch["status"] = json!("running");
            patch["executionStarted"] = json!(true);
            patch["error"] = Value::Null;
            let mut next = json!({"stage":"preparing","message":input.message.unwrap_or_else(|| "准备任务".into()),"bytesPerSecond":0});
            // 继续/重试会先回到排队态再重新解析资源：保留已下载字节与总量，
            // 进度条不会先清空再跳回，卡片内容区在重启阶段保持稳定。
            for key in ["downloadedBytes", "totalBytes"] {
                if !progress[key].is_null() {
                    next[key] = progress[key].clone();
                }
            }
            progress = next;
        }
        "restored" if status == "running" => {
            patch["status"] = json!("pending");
            progress["stage"] = json!("preparing");
            progress["message"] = json!("等待恢复下载");
        }
        "complete" if status == "running" => {
            let result = input
                .result
                .ok_or_else(|| NativeError::new("INVALID_RESULT", "缺少任务结果"))?;
            if !result["outputPath"].is_string() {
                return Err(NativeError::new("INVALID_RESULT", "任务结果缺少输出路径"));
            }
            patch["status"] = json!("completed");
            patch["result"] = result;
            patch["error"] = Value::Null;
            progress = json!({"stage":"completed","message":"文件已保存"});
        }
        "failure" | "cleanupFailure" => {
            let next = if input.action == "cleanupFailure" {
                "failed"
            } else {
                failure_status(input.code.as_deref().unwrap_or("NATIVE_ERROR"))
            };
            patch["status"] = json!(next);
            patch["error"] = input.message.map_or(Value::Null, Value::String);
            progress = if next == "paused" {
                progress["message"] = json!("任务已暂停");
                progress["bytesPerSecond"] = json!(0);
                progress["etaSeconds"] = Value::Null;
                progress
            } else {
                json!({"stage":"preparing","message":if input.action == "cleanupFailure" { "取消清理失败" } else { "任务失败" }})
            };
        }
        _ => {
            return Err(NativeError::new(
                "TASK_CONFLICT",
                "任务状态已变化，无法执行该操作",
            ))
        }
    }
    patch["progress"] = progress;
    Ok(patch)
}
pub fn withdraw(task: Value, drafts: Vec<Value>) -> Result<()> {
    if task["status"] != "pending" || task["executionStarted"] == true || !task["draft"].is_object()
    {
        return Err(NativeError::new(
            "TASK_CONFLICT",
            "该任务已经开始，无法撤回",
        ));
    }
    if drafts.iter().any(|d| {
        d["video"]["bvid"] == task["draft"]["video"]["bvid"]
            && d["part"]["cid"] == task["draft"]["part"]["cid"]
    }) {
        return Err(NativeError::new(
            "TASK_CONFLICT",
            "该分 P 已有待下载卡片，请先处理重复项",
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn standalone_danmaku_plan_recipe_and_history_need_no_tracks() {
        let golden: Value =
            serde_json::from_str(include_str!("../../fixtures/legacy-golden.json")).unwrap();
        let mut selection = golden["plans"][1]["expected"]["selection"].clone();
        for track in ["quality", "audio", "subtitle"] {
            selection.as_object_mut().unwrap().remove(track);
        }
        for scope in ["full", "clip"] {
            let input = json!({
                "scope": scope, "outputKind":"danmaku", "selection":selection,
                "startSeconds":1.25, "durationSeconds":5.0
            });
            let plan = planner::create(serde_json::from_value(input.clone()).unwrap()).unwrap();
            assert_eq!(
                plan.output_extension,
                crate::algorithms::space::Extension::Xml
            );
            assert_eq!(plan.estimated_bytes, 0.0);
            assert!(plan.video_track_plan.is_none());
            if scope == "clip" {
                assert_eq!(plan.range.as_ref().unwrap().start_seconds, 1.25);
                assert_eq!(plan.range.as_ref().unwrap().end_seconds, 6.25);
            }
            let record = create(
                Restored {
                    plan,
                    output_directory: "/fixture/output".into(),
                    output_filename: "弹幕".into(),
                    context: None,
                },
                "/fixture/cache/tasks".into(),
            )
            .unwrap();
            assert!(valid_task(&record));
            let recipe: Recipe = serde_json::from_value(record["recipe"].clone()).unwrap();
            recipe.validate().unwrap();
            assert!(
                recipe.audio_id.is_none()
                    && recipe.video_track_key.is_none()
                    && recipe.subtitle_id.is_none()
            );
            let mut invalid = input;
            invalid["companionDanmaku"] = json!({});
            assert!(planner::create(serde_json::from_value(invalid).unwrap()).is_err());
        }
    }
    #[test]
    fn legacy_recipe_record_and_queue_contract() {
        let golden: Value =
            serde_json::from_str(include_str!("../../fixtures/legacy-golden.json")).unwrap();
        let plan = serde_json::from_value(golden["plans"][1]["expected"].clone()).unwrap();
        let mut record = create(
            Restored {
                plan,
                output_directory: "/fixture/output".into(),
                output_filename: "固定视频".into(),
                context: None,
            },
            "/fixture/cache/tasks".into(),
        )
        .unwrap();
        let expected = &golden["disk"]["download-tasks-v6"][0];
        for key in ["id", "createdAt", "updatedAt"] {
            record[key] = expected[key].clone();
        }
        assert_eq!(record, *expected);
        let pending = QueueItem {
            id: "first".into(),
            status: "pending".into(),
        };
        assert_eq!(next(&[pending], &[]), Some("first".into()));
        assert_eq!(
            next(
                &[
                    QueueItem {
                        id: "first".into(),
                        status: "pending".into()
                    },
                    QueueItem {
                        id: "second".into(),
                        status: "paused".into()
                    },
                ],
                &[]
            ),
            None
        );
        assert_eq!(failure_status("INSUFFICIENT_SPACE"), "paused");
        let mut paused = expected.clone();
        paused["status"] = json!("paused");
        let patch = transition(Action {
            task: paused.clone(),
            action: "resume".into(),
            code: None,
            message: None,
            result: None,
        })
        .unwrap();
        assert_eq!(patch["status"], "pending");
        assert!(patch["error"].is_null() && patch["result"].is_null());
        paused["status"] = json!("completed");
        assert_eq!(
            transition(Action {
                task: paused,
                action: "retry".into(),
                code: None,
                message: None,
                result: None,
            })
            .unwrap_err()
            .code,
            "TASK_CONFLICT"
        );
        // 续传重启保留已下载字节与总量，避免进度条先清空再跳回。
        let mut resumable = expected.clone();
        resumable["status"] = json!("pending");
        resumable["progress"] = json!({
            "stage": "preparing",
            "message": "等待恢复下载",
            "downloadedBytes": 1024,
            "totalBytes": 4096,
            "bytesPerSecond": 0
        });
        let started = transition(Action {
            task: resumable,
            action: "start".into(),
            code: None,
            message: None,
            result: None,
        })
        .unwrap();
        assert_eq!(started["status"], "running");
        assert_eq!(started["progress"]["downloadedBytes"], 1024);
        assert_eq!(started["progress"]["totalBytes"], 4096);
        let mut recipe: Recipe = serde_json::from_value(expected["recipe"].clone()).unwrap();
        recipe.range.as_mut().unwrap().end_seconds = 0.0;
        assert!(recipe.validate().is_err());
    }
}
