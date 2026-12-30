//! 原生长任务生命周期。先 reserve 再订阅/派发，避免取消先到导致丢失。
//! 任务返回前必须关闭文件并回收进程；前端收到结束才可删除工作区。
use crate::error::{NativeError, Result};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};
use tokio::sync::watch;

struct Entry {
    cancel: watch::Sender<bool>,
    running: bool,
}
#[derive(Default, Clone)]
pub struct Jobs(Arc<Mutex<HashMap<String, Entry>>>);

pub struct Job {
    id: String,
    jobs: Jobs,
    cancel: watch::Receiver<bool>,
}

impl Jobs {
    pub fn reserve(&self) -> Result<String> {
        let mut entries = self.0.lock().unwrap();
        if entries.len() >= 128 {
            return Err(NativeError::new("BUSY", "原生任务过多"));
        }
        let id = uuid::Uuid::new_v4().to_string();
        let (cancel, _) = watch::channel(false);
        entries.insert(
            id.clone(),
            Entry {
                cancel,
                running: false,
            },
        );
        Ok(id)
    }
    pub fn cancel(&self, id: &str) {
        if let Some(entry) = self.0.lock().unwrap().get(id) {
            entry.cancel.send_replace(true);
        }
    }
    pub fn release(&self, id: &str) {
        // 运行中的资源必须由执行链完成清理，不能由监听生命周期提前释放。
        let mut entries = self.0.lock().unwrap();
        if entries.get(id).is_some_and(|entry| !entry.running) {
            entries.remove(id);
        }
    }
    pub fn start(&self, id: &str) -> Result<Job> {
        let mut jobs = self.0.lock().unwrap();
        let entry = jobs
            .get_mut(id)
            .ok_or_else(|| NativeError::new("INVALID_JOB", "任务尚未登记或已结束"))?;
        if entry.running {
            return Err(NativeError::new("INVALID_JOB", "任务已开始"));
        }
        entry.running = true;
        Ok(Job {
            id: id.into(),
            jobs: self.clone(),
            cancel: entry.cancel.subscribe(),
        })
    }
}
impl Job {
    pub fn check(&self) -> Result<()> {
        if *self.cancel.borrow() {
            Err(NativeError::cancelled())
        } else {
            Ok(())
        }
    }
    pub async fn cancelled(&self) {
        let mut receiver = self.cancel.clone();
        while !*receiver.borrow_and_update() {
            if receiver.changed().await.is_err() {
                break;
            }
        }
    }
}
impl Drop for Job {
    fn drop(&mut self) {
        self.jobs.0.lock().unwrap().remove(&self.id);
    }
}
