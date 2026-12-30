//! 工作区默认、Windows 便携探测与私有任务目录，两端共享。
use crate::{
    error::{NativeError, Result},
    files::paths::{self, Paths},
};
use serde::Serialize;
use std::path::{Path, PathBuf};
const ID: &str = "com.asoulcut.desktop.tauri";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DefaultInfo {
    pub tasks_root: String,
    pub portable_app_root: Option<String>,
}
pub fn structural(app_root: &Path) -> Option<String> {
    (cfg!(windows) && !cfg!(debug_assertions)).then(|| paths::display(app_root))
}
fn probe(paths: &Paths, root: &Path) -> bool {
    let text = paths::display(root).replace('/', "\\").to_lowercase();
    // Protected Windows roots must not be accepted via UAC VirtualStore.
    let drive_tail = text.get(3..).unwrap_or("");
    if text.starts_with("\\\\")
        || ["program files\\", "program files (x86)\\", "windows\\"]
            .iter()
            .any(|p| drive_tail.starts_with(p))
    {
        return false;
    }
    let probe = root.join(format!(".asoul-write-probe-{}", uuid::Uuid::new_v4()));
    let result = (|| -> Result<bool> {
        let root = paths.check(root)?;
        std::fs::create_dir_all(root)?;
        std::fs::create_dir(&probe)?;
        std::fs::write(probe.join("probe.tmp"), b"asoul-cut")?;
        Ok(std::fs::read(probe.join("probe.tmp"))? == b"asoul-cut")
    })();
    let _ = std::fs::remove_dir_all(&probe);
    result.unwrap_or(false)
}
pub fn default_info(paths: &Paths, app_root: &Path) -> Result<DefaultInfo> {
    if cfg!(windows) {
        let candidate = app_root.join(if cfg!(debug_assertions) {
            ".tmp/cache"
        } else {
            "cache"
        });
        if probe(paths, &candidate) {
            return Ok(DefaultInfo {
                tasks_root: paths::display(&candidate.join("tasks")),
                portable_app_root: Some(paths::display(app_root)),
            });
        }
    }
    Ok(DefaultInfo {
        tasks_root: paths::display(&paths.cache.join(ID).join("tasks")),
        portable_app_root: None,
    })
}
pub fn root(paths: &Paths, app_root: &Path, custom: Option<&str>) -> Result<PathBuf> {
    let root = match custom.map(str::trim).filter(|s| !s.is_empty()) {
        Some(custom) => paths.check(custom)?.join(ID).join("tasks"),
        None => PathBuf::from(default_info(paths, app_root)?.tasks_root),
    };
    paths.check(root)
}
pub fn prepare(paths: &Paths, root: &Path, id: &str) -> Result<String> {
    uuid::Uuid::parse_str(id)
        .map_err(|_| NativeError::new("INVALID_ARGUMENT", "任务 ID 必须是完整 UUID"))?;
    let root = paths.check(root)?;
    let parent = root
        .parent()
        .ok_or_else(|| NativeError::new("PATH_ERROR", "工作区没有父目录"))?;
    let working = paths.check(root.join(id))?;
    for directory in [parent, root.as_path(), working.as_path()] {
        let directory = paths.check(directory)?;
        std::fs::create_dir_all(&directory)?;
        paths::restrict(&directory, true)?;
    }
    Ok(paths::display(&working))
}
