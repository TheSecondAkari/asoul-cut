//! 批次预建与恢复契约。清单先写，随后建 pending 卡；写盘中断仍有可恢复的完整规格。
use super::*;
use crate::tasks::spec::Spec;
use serde::Deserialize;
use std::collections::{BTreeMap, HashSet};

#[derive(Deserialize, Serialize)]
pub struct Entry {
    pub index: usize,
    pub id: String,
}
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub version: u32,
    pub batch_id: String,
    pub created_at: String,
    pub entries: Vec<Entry>,
    pub specs: BTreeMap<usize, Spec>,
}
impl Manifest {
    pub fn validate(&self) -> Result<()> {
        validate_uuid(&self.batch_id)?;
        if self.version != 1 || self.entries.is_empty() || self.entries.len() > 1000 {
            return Err(NativeError::new("INVALID_DATA", "批次清单格式或数量不支持"));
        }
        let mut ids = HashSet::new();
        let mut indexes = HashSet::new();
        for entry in &self.entries {
            validate_uuid(&entry.id)?;
            if entry.index >= self.entries.len()
                || !ids.insert(&entry.id)
                || !indexes.insert(entry.index)
            {
                return Err(NativeError::new(
                    "INVALID_DATA",
                    "批次清单包含重复或越界条目",
                ));
            }
            self.specs
                .get(&entry.index)
                .ok_or_else(|| NativeError::new("INVALID_DATA", "批次清单缺少任务规格"))?
                .validate()?;
        }
        Ok(())
    }
}
pub fn create(
    paths: &Paths,
    locks: &TaskLocks,
    specs: Vec<Spec>,
    command: &str,
) -> Result<Manifest> {
    let entries = specs
        .iter()
        .enumerate()
        .map(|(index, _)| Entry {
            index,
            id: uuid::Uuid::new_v4().to_string(),
        })
        .collect();
    let manifest = Manifest {
        version: 1,
        batch_id: uuid::Uuid::new_v4().to_string(),
        created_at: now_iso_date(),
        entries,
        specs: specs.into_iter().enumerate().collect(),
    };
    manifest.validate()?;
    cli_batch_upsert(
        manifest.batch_id.clone(),
        serde_json::to_string(&manifest)?,
        paths,
    )?;
    for entry in &manifest.entries {
        run::pending(
            paths,
            locks,
            run::PendingSeed {
                id: &entry.id,
                batch_id: Some(&manifest.batch_id),
                batch_index: Some(entry.index),
                spec: serde_json::to_value(&manifest.specs[&entry.index])?,
                command,
            },
        )?;
    }
    Ok(manifest)
}
pub fn read(paths: &Paths, id: &str) -> Result<Manifest> {
    let mut manifest: Manifest = serde_json::from_str(&cli_batch_read(id.into(), paths)?)?;
    manifest.validate()?;
    if manifest.batch_id != id {
        return Err(NativeError::new("INVALID_DATA", "批次身份与文件名不一致"));
    }
    manifest.entries.sort_by_key(|e| e.index);
    Ok(manifest)
}
