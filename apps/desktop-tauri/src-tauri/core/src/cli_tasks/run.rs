//! 原生 CLI 卡片生命周期。磁盘写串行，心跳独立于网络/媒体进度；
//! 持锁后重读避免旧快照重复导出，CARD_GONE 只取消、不复活记录。
use super::*;
use crate::{export, tasks};
use serde_json::json;
use std::{sync::Arc, time::Instant};

pub type OnWarning = Arc<dyn Fn(&str) + Send + Sync>;
struct State {
    card: Value,
    last_progress: Instant,
    gone: bool,
    persistence_failed: bool,
    finished: bool,
}
pub struct Run {
    id: String,
    paths: Arc<Paths>,
    locks: Arc<TaskLocks>,
    state: Arc<Mutex<State>>,
    heartbeat: tokio::task::JoinHandle<()>,
    warning: OnWarning,
}
pub enum Begin {
    Completed(Value),
    Running(Run),
}
fn persist(state: &mut State, paths: &Paths, locks: &TaskLocks, warning: &OnWarning) -> Result<()> {
    if state.gone {
        return Err(NativeError::new("CARD_GONE", "任务卡片已被删除"));
    }
    let now = now_iso_date();
    state.card["updatedAt"] = json!(now);
    if state.card["status"] == "running" {
        state.card["heartbeatAt"] = state.card["updatedAt"].clone();
    }
    let result = cli_task_upsert(
        state.card["id"].as_str().unwrap_or_default().into(),
        state.card.to_string(),
        Some(true),
        paths,
        locks,
    );
    match &result {
        Ok(()) => state.persistence_failed = false,
        Err(e) if e.code == "CARD_GONE" => state.gone = true,
        Err(_) if !state.persistence_failed => {
            state.persistence_failed = true;
            warning("任务记录保存失败，将继续尝试；请检查磁盘");
        }
        Err(_) => {}
    }
    result
}
pub struct PendingSeed<'a> {
    pub id: &'a str,
    pub batch_id: Option<&'a str>,
    pub batch_index: Option<usize>,
    pub spec: Value,
    pub command: &'a str,
}
pub fn pending(paths: &Paths, locks: &TaskLocks, seed: PendingSeed<'_>) -> Result<Value> {
    let PendingSeed {
        id,
        batch_id,
        batch_index,
        spec,
        command,
    } = seed;
    validate_uuid(id)?;
    let now = now_iso_date();
    let card = json!({
        "version":1,"origin":"cli","id":id,"batchId":batch_id,"batchIndex":batch_index,
        "status":"pending","createdAt":now,"updatedAt":now,"heartbeatAt":now,
        "title":format!("{} · P{}", spec["bvid"].as_str().unwrap_or("待解析"), spec["page"].as_u64().unwrap_or(1)),
        "bvid":spec["bvid"],"page":spec["page"],"command":command,"spec":spec,
        "progress":{"stage":"preparing","message":"等待下载"},"error":null,"result":null,
    });
    cli_task_upsert(id.into(), card.to_string(), None, paths, locks)?;
    Ok(card)
}
impl Run {
    pub fn begin(
        id: String,
        workspace_root: &str,
        paths: Arc<Paths>,
        locks: Arc<TaskLocks>,
        warning: OnWarning,
        on_gone: Arc<dyn Fn() + Send + Sync>,
    ) -> Result<Begin> {
        cli_task_acquire_lock(id.clone(), &paths, &locks)?;
        let read = (|| {
            let card = read_json_file(&card_path(&tasks_dir(&paths)?, &id))?
                .ok_or_else(|| NativeError::new("CARD_GONE", "任务卡片已被删除"))?;
            if card["version"] != 1 || card["id"] != id || card["origin"] != "cli" {
                return Err(NativeError::new("INVALID_DATA", "任务卡片格式不支持"));
            }
            Ok(card)
        })();
        let mut card = match read {
            Ok(card) => card,
            Err(e) => {
                cli_task_release_lock(id, &paths, &locks)?;
                return Err(e);
            }
        };
        if card["status"] == "completed" {
            cli_task_release_lock(id, &paths, &locks)?;
            return Ok(Begin::Completed(card));
        }
        card["status"] = json!("running");
        card["progress"] = json!({"stage":"preparing","message":"准备中"});
        card["error"] = Value::Null;
        if card["recipe"].is_object() {
            card["recipe"]["workspaceRoot"] = json!(workspace_root);
        }
        let state = Arc::new(Mutex::new(State {
            card,
            last_progress: Instant::now() - std::time::Duration::from_secs(1),
            gone: false,
            persistence_failed: false,
            finished: false,
        }));
        if let Err(e) = persist(&mut state.lock().unwrap(), &paths, &locks, &warning) {
            if e.code == "CARD_GONE" {
                cli_task_release_lock(id, &paths, &locks)?;
                return Err(e);
            }
        }
        let (s, p, l, w) = (state.clone(), paths.clone(), locks.clone(), warning.clone());
        let heartbeat = tokio::spawn(async move {
            let mut timer = tokio::time::interval(std::time::Duration::from_millis(1500));
            loop {
                timer.tick().await;
                let mut state = s.lock().unwrap();
                if state.finished || state.gone {
                    break;
                }
                if persist(&mut state, &p, &l, &w).is_err() && state.gone {
                    on_gone();
                    break;
                }
            }
        });
        Ok(Begin::Running(Self {
            id,
            paths,
            locks,
            state,
            heartbeat,
            warning,
        }))
    }
    pub fn card(&self) -> Value {
        self.state.lock().unwrap().card.clone()
    }
    pub fn gone(&self) -> bool {
        self.state.lock().unwrap().gone
    }
    pub fn attach(&self, input: tasks::Restored, workspace_root: String) -> Result<()> {
        let built = tasks::gui::create(input, workspace_root)?;
        let mut s = self.state.lock().unwrap();
        for key in ["title", "bvid", "recipe"] {
            s.card[key] = built[key].clone();
        }
        s.card["page"] = built["recipe"]["page"].clone();
        // 旧运行器依靠下次心跳保存配方；这里立即冻结，缩短准备后的强退窗口。
        let result = persist(&mut s, &self.paths, &self.locks, &self.warning);
        if s.gone {
            result
        } else {
            Ok(())
        }
    }
    pub fn progress(&self, progress: &export::Progress) {
        let mut s = self.state.lock().unwrap();
        if s.finished || s.gone || s.last_progress.elapsed().as_millis() < 1000 {
            return;
        }
        s.last_progress = Instant::now();
        if let Ok(value) = serde_json::to_value(progress) {
            s.card["progress"] = value;
        }
        let _ = persist(&mut s, &self.paths, &self.locks, &self.warning);
    }
    pub fn finish(&self, result: &Result<export::ExportResult>) {
        self.heartbeat.abort();
        let mut s = self.state.lock().unwrap();
        if s.finished {
            return;
        }
        s.finished = true;
        match result {
            Ok(result) => {
                s.card["status"] = json!("completed");
                s.card["progress"] = json!({"stage":"completed","message":"完成"});
                s.card["result"] = serde_json::to_value(result).unwrap_or(Value::Null);
                s.card["error"] = Value::Null;
            }
            Err(e) if e.code == "CARD_GONE" || s.gone => s.gone = true,
            Err(e) => {
                s.card["status"] = json!(if e.code == "CANCELLED" {
                    "paused"
                } else {
                    "failed"
                });
                s.card["error"] = json!(if e.code == "CANCELLED" {
                    "命令行已中断，可续传".into()
                } else {
                    e.message.clone()
                });
            }
        }
        for attempt in 0..3 {
            if s.gone || persist(&mut s, &self.paths, &self.locks, &self.warning).is_ok() {
                break;
            }
            if attempt == 2 {
                (self.warning)("任务终态保存失败，成品与检查点保留，请检查磁盘");
            }
        }
        if cli_task_release_lock(self.id.clone(), &self.paths, &self.locks).is_err() {
            (self.warning)("任务锁释放失败，将在进程退出时释放");
        }
    }
}
impl Drop for Run {
    fn drop(&mut self) {
        self.heartbeat.abort();
        // 此句柄必须覆盖实际导出 await；不能在 IO 未收尾时提前 drop。
        let _state = self.state.lock().unwrap();
        let _ = cli_task_release_lock(self.id.clone(), &self.paths, &self.locks);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn native_lifecycle_rechecks_completion_and_never_revives_deleted_cards() {
        let root = std::env::temp_dir().join(format!("asoul-run-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();
        let paths = Arc::new(
            Paths::initialize(
                root.join("data"),
                root.join("cache"),
                root.join("Downloads"),
                root.clone(),
            )
            .unwrap(),
        );
        let locks = Arc::new(TaskLocks::default());
        let id = uuid::Uuid::new_v4().to_string();
        let mut card = pending(
            &paths,
            &locks,
            PendingSeed {
                id: &id,
                batch_id: None,
                batch_index: None,
                spec: json!({"bvid":"BV1234567890","page":1}),
                command: "asoul-cut-cli export",
            },
        )
        .unwrap();
        // 迟到恢复者已有 pending 快照；拿锁时磁盘已被上一运行者改为 completed。
        card["status"] = json!("completed");
        card["result"] = json!({"outputPath":"/fixture/output.mp4"});
        cli_task_upsert(id.clone(), card.to_string(), None, &paths, &locks).unwrap();
        let warning: OnWarning = Arc::new(|_| {});
        assert!(matches!(
            Run::begin(
                id.clone(),
                "/fixture/tasks/cli",
                paths.clone(),
                locks.clone(),
                warning.clone(),
                Arc::new(|| {})
            )
            .unwrap(),
            Begin::Completed(_)
        ));
        card["status"] = json!("paused");
        cli_task_upsert(id.clone(), card.to_string(), None, &paths, &locks).unwrap();
        let Begin::Running(run) = Run::begin(
            id.clone(),
            "/fixture/tasks/cli",
            paths.clone(),
            locks.clone(),
            warning,
            Arc::new(|| {}),
        )
        .unwrap() else {
            panic!("expected running")
        };
        assert_eq!(run.card()["status"], "running");
        assert_eq!(
            cli_task_acquire_lock(id.clone(), &paths, &TaskLocks::default())
                .unwrap_err()
                .code,
            "TASK_BUSY"
        );
        // 外部直接删除（绕过受控删除锁）也不得被终态写复活。
        fs::remove_file(card_path(&tasks_dir(&paths).unwrap(), &id)).unwrap();
        run.finish(&Err(NativeError::cancelled()));
        assert!(run.gone());
        assert_eq!(cli_task_read(id, &paths).unwrap_err().code, "NOT_FOUND");
        drop(run);
        fs::remove_dir_all(root).unwrap();
    }
}
