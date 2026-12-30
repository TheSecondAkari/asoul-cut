//! CLI 任务卡片存储：`<app_data>/cli-tasks/`，每任务一个 JSON，与 GUI 的
//! `private/kv/download-tasks-v6` 整包记录完全隔离——CLI 独占写、GUI 只读。
//!
//! 文件约定：
//! - `<id>.json`：任务卡片（内核维护 schema/生命周期，GUI 只读投影）；
//! - `<id>.guard`：固定文件上的 OS 独占锁，句柄持有到任务结束，永不 unlink；
//! - `<id>.lock`：pid/startedAt 元数据，兼容旧卡片与启动间隙；
//! - `batch-<batchId>.json`：批量清单；
//! - `*.next` / `*.stale-*`：原子写与陈旧锁接管的临时产物，读取时忽略。
//!
//! 排他执行由 OS 锁决定，心跳用于展示及兼容旧版本；进程退出自动释放 OS 锁。
use crate::error::{NativeError, Result};
use crate::files::{atomic, paths::Paths};
pub mod batch;
pub mod run;
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::HashMap,
    fs::{self, File, OpenOptions, TryLockError},
    io::Write,
    path::{Path, PathBuf},
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};

/// 心跳陈旧阈值；与 TS 侧 cliTaskCards 的常量保持一致。
pub(crate) const HEARTBEAT_STALE_SECS: i64 = 30;
/// 单张卡片/清单大小上限：纯元数据，256 KB 远大于正常 1–3 KB。
const CARD_LIMIT: usize = 256 * 1024;
const BATCH_LIMIT: usize = 4 * 1024 * 1024;

/// 原生进程持有执行权，不能由抢锁失败的 TS 句柄释放他人的锁。
#[derive(Default)]
pub struct TaskLocks(Mutex<HashMap<String, File>>);

fn take_guard(directory: &Path, id: &str) -> Result<File> {
    let mut options = OpenOptions::new();
    options.read(true).write(true).create(true).truncate(false);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    // 不能删除/重命名 guard：否则两次打开可能锁住不同 inode。
    let file = options.open(directory.join(format!("{id}.guard")))?;
    match file.try_lock() {
        Ok(()) => Ok(file),
        Err(TryLockError::WouldBlock) => Err(busy()),
        Err(TryLockError::Error(error)) => Err(error.into()),
    }
}

/// 卡片目录：app_data/cli-tasks（private 的兄弟目录，不属于授权文件根，
/// 只能经由本模块的专用命令访问，不开放通用文件 IPC）。
fn tasks_dir(paths: &Paths) -> Result<PathBuf> {
    let app_data = paths
        .private
        .parent()
        .ok_or_else(|| NativeError::new("PATH_ERROR", "应用数据目录无法定位"))?;
    let directory = app_data.join("cli-tasks");
    fs::create_dir_all(&directory)?;
    crate::files::paths::restrict(&directory, true)?;
    Ok(directory)
}

/// 只接受规范 UUID（与 JS crypto.randomUUID() 输出一致），杜绝路径穿越。
fn validate_uuid(value: &str) -> Result<()> {
    let bytes = value.as_bytes();
    if bytes.len() != 36 {
        return Err(invalid_id());
    }
    let dashes = [8usize, 13, 18, 23];
    for (index, byte) in bytes.iter().enumerate() {
        if dashes.contains(&index) {
            if *byte != b'-' {
                return Err(invalid_id());
            }
        } else if !byte.is_ascii_hexdigit() {
            return Err(invalid_id());
        }
    }
    Ok(())
}

fn invalid_id() -> NativeError {
    NativeError::new("INVALID_ARGUMENT", "任务 id 必须是 UUID")
}

fn card_path(directory: &Path, id: &str) -> PathBuf {
    directory.join(format!("{id}.json"))
}

/// 目录条目是否为规范任务卡片：仅 `<uuid>.json`，
/// 锁（.guard/.lock）、批量清单（batch-*.json）与临时产物全部排除。
fn is_card_entry(name: &str) -> bool {
    match name.strip_suffix(".json") {
        Some(uuid) => !uuid.starts_with("batch-") && validate_uuid(uuid).is_ok(),
        None => false,
    }
}

fn lock_path(directory: &Path, id: &str) -> PathBuf {
    directory.join(format!("{id}.lock"))
}

fn batch_path(directory: &Path, batch_id: &str) -> PathBuf {
    directory.join(format!("batch-{batch_id}.json"))
}

fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or(0)
}

/// 解析 JS `new Date().toISOString()` 形态（`YYYY-MM-DDTHH:MM:SS[.sss][Z]`），
/// 也宽容 `+08:00` 偏移；仅依赖 std，避免为时间戳单引 chrono。
fn parse_iso_millis(value: &str) -> Option<i64> {
    let bytes = value.as_bytes();
    if bytes.len() < 19 {
        return None;
    }
    let number = |start: usize, len: usize| -> Option<i32> {
        let slice = value.get(start..start + len)?;
        if !slice.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        slice.parse().ok()
    };
    if bytes[4] != b'-'
        || bytes[7] != b'-'
        || !(bytes[10] == b'T' || bytes[10] == b't' || bytes[10] == b' ')
        || bytes[13] != b':'
        || bytes[16] != b':'
    {
        return None;
    }
    let year = number(0, 4)? as i64;
    let month = number(5, 2)? as u32;
    let day = number(8, 2)? as u32;
    let hour = number(11, 2)? as i64;
    let minute = number(14, 2)? as i64;
    let second = number(17, 2)? as i64;
    if !(1..=12).contains(&month)
        || !(1..=31).contains(&day)
        || hour > 23
        || minute > 59
        || second > 60
    {
        return None;
    }

    let mut rest = &value[19..];
    let mut fraction: i64 = 0;
    if let Some(after_dot) = rest.strip_prefix('.') {
        let digits = after_dot
            .bytes()
            .take_while(|b| b.is_ascii_digit())
            .take(3)
            .collect::<Vec<_>>();
        let consumed = digits.len();
        if consumed == 0 {
            return None;
        }
        let mut value = 0i64;
        for digit in &digits {
            value = value * 10 + (digit - b'0') as i64;
        }
        for _ in digits.len()..3 {
            value *= 10;
        }
        fraction = value;
        rest = &after_dot[consumed..];
    }

    // 缺省时区后缀按 UTC（JS 始终输出 Z，这里只对宽容解析兜底）。
    // 偏移接受 ±HHMM 与 ±HH:MM 两种写法。
    let mut offset_seconds = 0i64;
    if rest.starts_with('+') || rest.starts_with('-') {
        let negative = rest.starts_with('-');
        let suffix = &rest[1..];
        let (off_hour, off_minute): (i64, i64) =
            if let Some((hour_text, minute_text)) = suffix.split_once(':') {
                if hour_text.len() != 2 || minute_text.len() != 2 {
                    return None;
                }
                (hour_text.parse().ok()?, minute_text.parse().ok()?)
            } else if suffix.len() == 4 {
                (suffix[0..2].parse().ok()?, suffix[2..4].parse().ok()?)
            } else {
                return None;
            };
        if off_hour > 23 || off_minute > 59 {
            return None;
        }
        offset_seconds = off_hour * 3600 + off_minute * 60;
        if negative {
            offset_seconds = -offset_seconds;
        }
    } else if let Some(after) = rest.strip_prefix(['Z', 'z']) {
        if !after.is_empty() {
            return None;
        }
    } else if !rest.is_empty() {
        return None;
    }

    let epoch_seconds =
        days_from_civil(year, month, day) * 86_400 + hour * 3600 + minute * 60 + second
            - offset_seconds;
    Some(epoch_seconds * 1000 + fraction)
}

/// Howard Hinnant days_from_civil：返回 1970-01-01 起的天数。
fn days_from_civil(year: i64, month: u32, day: u32) -> i64 {
    let y = year - i64::from(month <= 2);
    let era = (if y >= 0 { y } else { y - 399 }) / 400;
    let yoe = y - era * 400;
    let adjusted_month = if month > 2 { month - 3 } else { month + 9 } as i64;
    let doy = (153 * adjusted_month + 2) / 5 + i64::from(day) - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// 读取嵌套字符串字段（只用于 recipe.workspaceRoot、result.outputPath）。
fn nested_string<'a>(value: &'a Value, first: &str, second: &str) -> Option<&'a str> {
    value
        .get(first)
        .and_then(|child| child.get(second))
        .and_then(Value::as_str)
}

fn string_field<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    value.get(key).and_then(Value::as_str)
}

/// status=running 且 heartbeatAt 仍新鲜；其余状态一律不算存活。
pub fn card_alive(card: &Value) -> bool {
    card_alive_at(card, now_millis())
}
fn card_alive_at(card: &Value, now: i64) -> bool {
    if string_field(card, "status") != Some("running") {
        return false;
    }
    string_field(card, "heartbeatAt")
        .and_then(parse_iso_millis)
        .map(|heartbeat| now - heartbeat < HEARTBEAT_STALE_SECS * 1000)
        .unwrap_or(false)
}

/// 锁存在时，锁自身的 startedAt 保护"刚抢到锁、首张运行卡片还没落盘"的间隙。
fn lock_alive_at(lock: &Value, card: Option<&Value>, now: i64) -> bool {
    if card.is_some_and(|card| card_alive_at(card, now)) {
        return true;
    }
    string_field(lock, "startedAt")
        .and_then(parse_iso_millis)
        .map(|started| now - started < HEARTBEAT_STALE_SECS * 1000)
        .unwrap_or(false)
}

fn read_json_file(path: &Path) -> Result<Option<Value>> {
    match fs::read_to_string(path) {
        Ok(content) => {
            if content.len() > CARD_LIMIT {
                return Err(NativeError::new("TOO_LARGE", "任务卡片超过大小限制"));
            }
            Ok(Some(serde_json::from_str(&content)?))
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.into()),
    }
}

fn busy() -> NativeError {
    NativeError::new(
        "TASK_BUSY",
        "命令行任务正在运行：请先在对应命令行窗口按 Ctrl+C 停止",
    )
}

// ---------------------------------------------------------------------------
// 写命令：仅 CLI_MODE（GUI 永不能写 cli-tasks）。
// ---------------------------------------------------------------------------

pub fn cli_task_upsert(
    id: String,
    card: String,
    require_existing: Option<bool>,
    paths: &Paths,
    locks: &TaskLocks,
) -> Result<()> {
    validate_uuid(&id)?;
    if card.len() > CARD_LIMIT {
        return Err(NativeError::new("TOO_LARGE", "任务卡片超过大小限制"));
    }
    let value: Value = serde_json::from_str(&card)?;
    if !value.is_object() {
        return Err(NativeError::new("INVALID_DATA", "任务卡片必须是 JSON 对象"));
    }
    if string_field(&value, "id") != Some(id.as_str()) {
        return Err(NativeError::new(
            "INVALID_DATA",
            "任务卡片 id 与文件名不一致",
        ));
    }
    let directory = tasks_dir(paths)?;
    let owned = locks
        .0
        .lock()
        .map_err(|_| NativeError::new("LOCK_ERROR", "任务锁状态不可用"))?;
    // pending 建卡也与执行/删除互斥；运行写必须持有当前进程的执行句柄。
    let _guard = if owned.contains_key(&id) {
        None
    } else if require_existing == Some(true) {
        return Err(busy());
    } else {
        Some(take_guard(&directory, &id)?)
    };
    let target = card_path(&directory, &id);
    // 卡片被用户/GUI/其他 CLI 删除后，残留进程的后续心跳/进度写入不得把它复活。
    if require_existing == Some(true) && !target.try_exists()? {
        return Err(NativeError::new(
            "CARD_GONE",
            "任务卡片已被删除，进程停止写入",
        ));
    }
    atomic::write(&target, card.as_bytes())
}

pub fn cli_batch_upsert(batch_id: String, manifest: String, paths: &Paths) -> Result<()> {
    validate_uuid(&batch_id)?;
    if manifest.len() > BATCH_LIMIT {
        return Err(NativeError::new("TOO_LARGE", "批量清单超过大小限制"));
    }
    let value: Value = serde_json::from_str(&manifest)?;
    if !value.is_object() {
        return Err(NativeError::new("INVALID_DATA", "批量清单必须是 JSON 对象"));
    }
    let directory = tasks_dir(paths)?;
    atomic::write(&batch_path(&directory, &batch_id), manifest.as_bytes())
}

fn create_lock_file(path: &Path) -> std::io::Result<()> {
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(path)?;
    let payload = serde_json::json!({
        "pid": std::process::id(),
        "startedAt": now_iso_date(),
        "guarded": true,
    });
    let bytes =
        serde_json::to_vec(&payload).map_err(|error| std::io::Error::other(error.to_string()))?;
    file.write_all(&bytes)?;
    file.sync_all()?;
    Ok(())
}

pub fn now_iso_date() -> String {
    // 锁内容的 ISO 时间戳；心跳以卡片为准，锁时间只用于启动间隙判活。
    format_iso_millis(now_millis())
}

/// 仅供锁 payload 使用的 UTC ISO 格式化（心跳以卡片为准，精度只用于判活）。
fn format_iso_millis(millis: i64) -> String {
    let seconds = millis.div_euclid(1000);
    let millis = millis.rem_euclid(1000);
    let days = seconds.div_euclid(86_400);
    let within = seconds.rem_euclid(86_400);
    let (year, month, day) = civil_from_days(days);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{millis:03}Z",
        within / 3600,
        (within % 3600) / 60,
        within % 60
    )
}

/// days_from_civil 的逆运算。
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = (if z >= 0 { z } else { z - 146_096 }) / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = (if mp < 10 { mp + 3 } else { mp - 9 }) as u32;
    (y + i64::from(m <= 2), m, d)
}

/// 取得并持有 OS 锁。旧锁元数据的陈旧接管在 guard 内完成，没有路径竞态。
pub fn cli_task_acquire_lock(id: String, paths: &Paths, locks: &TaskLocks) -> Result<()> {
    validate_uuid(&id)?;
    let directory = tasks_dir(paths)?;
    let lock = lock_path(&directory, &id);
    let card_file = card_path(&directory, &id);
    let mut owned = locks
        .0
        .lock()
        .map_err(|_| NativeError::new("LOCK_ERROR", "任务锁状态不可用"))?;
    if owned.contains_key(&id) {
        return Err(busy());
    }
    let guard = take_guard(&directory, &id)?;
    let card = read_json_file(&card_file)?;
    if let Some(existing) = read_json_file(&lock)? {
        // 新协议拿到 guard 即证明旧持有者已经结束，无需等待心跳超时。
        // 没有 guarded 标记的旧版本继续使用原有 30 秒兼容保护。
        if existing.get("guarded").and_then(Value::as_bool) != Some(true)
            && lock_alive_at(&existing, card.as_ref(), now_millis())
        {
            return Err(busy());
        }
        fs::remove_file(&lock)?;
    } else if card
        .as_ref()
        .is_some_and(|card| card_alive_at(card, now_millis()))
    {
        return Err(busy());
    }
    create_lock_file(&lock)?;
    owned.insert(id, guard);
    Ok(())
}

pub fn cli_task_release_lock(id: String, paths: &Paths, locks: &TaskLocks) -> Result<()> {
    validate_uuid(&id)?;
    let directory = tasks_dir(paths)?;
    let mut owned = locks
        .0
        .lock()
        .map_err(|_| NativeError::new("LOCK_ERROR", "任务锁状态不可用"))?;
    if !owned.contains_key(&id) {
        return Ok(());
    }
    // 元数据清理完成才关闭句柄；清理失败仍持锁，进程退出会自动回收。
    match fs::remove_file(lock_path(&directory, &id)) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(error.into()),
    }
    owned.remove(&id);
    Ok(())
}

// ---------------------------------------------------------------------------
// 读/删命令：CLI 与 GUI 均可调用（GUI 借此只读展示与清理）。
// ---------------------------------------------------------------------------

pub fn cli_task_read(id: String, paths: &Paths) -> Result<String> {
    validate_uuid(&id)?;
    let directory = tasks_dir(paths)?;
    match fs::read_to_string(card_path(&directory, &id)) {
        Ok(content) => Ok(content),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            Err(NativeError::new("NOT_FOUND", "任务卡片不存在"))
        }
        Err(error) => Err(error.into()),
    }
}

/// 查询投影与原始磁盘读取分开，派生 alive 不写回磁盘或改变旧记录契约。
pub fn cli_task_snapshot(id: String, paths: &Paths) -> Result<String> {
    let mut card: Value = serde_json::from_str(&cli_task_read(id, paths)?)?;
    if !card.is_object() {
        return Err(NativeError::new("INVALID_DATA", "任务卡片必须是对象"));
    }
    card["alive"] = Value::Bool(card_alive(&card));
    Ok(card.to_string())
}

/// 在系统资源管理器中展示 CLI 任务的成品目录（GUI 卡片"打开成品所在目录"）。
///
/// 安全边界：CLI `--out` 父目录只做进程会话级授权（不写 directory-grants.json），
/// GUI 作为另一进程无法通过通用 open_directory 的授权根校验。本命令另开一条
/// 更窄的展示通道——
/// - 前端只能传任务 UUID，不能指定任意路径；目录取自私有区卡片
///   （CLI 独占写、GUI 只读，见模块头注释），具备任务溯源；
/// - 仅调系统 Shell 打开资源管理器，不向 webview 回读任何目录内容或文件数据；
/// - 仍经 paths::resolve 拒绝相对路径 / `..` / 控制字符，并 canonicalize
///   最近存在祖先防符号链接逃逸；拒绝 private 私有区；要求真实存在且为目录。
///
/// 文件读/写/删类 IPC 的授权根模型不受影响。
pub fn cli_task_output_directory(id: String, paths: &Paths) -> Result<PathBuf> {
    validate_uuid(&id)?;
    let directory = tasks_dir(paths)?;
    let Some(card) = read_json_file(&card_path(&directory, &id))? else {
        return Err(NativeError::new("NOT_FOUND", "任务卡片不存在"));
    };
    // 优先 recipe.outputDirectory（与卡片按钮语义一致）；
    // 旧/异常卡片缺该字段时退回 result.outputPath 的父目录。
    let recorded = match nested_string(&card, "recipe", "outputDirectory") {
        Some(value) if !value.trim().is_empty() => value.to_owned(),
        _ => {
            let Some(output_path) = nested_string(&card, "result", "outputPath") else {
                return Err(NativeError::new("INVALID_DATA", "卡片未记录输出目录"));
            };
            let Some(parent) = Path::new(output_path).parent() else {
                return Err(NativeError::new(
                    "INVALID_DATA",
                    "卡片记录的成品路径无法定位目录",
                ));
            };
            if parent.as_os_str().is_empty() {
                return Err(NativeError::new(
                    "INVALID_DATA",
                    "卡片记录的成品路径无法定位目录",
                ));
            }
            parent.to_string_lossy().into_owned()
        }
    };
    let target = crate::files::paths::resolve(Path::new(&recorded))?;
    if target.starts_with(&paths.private) {
        return Err(NativeError::new("PATH_DENIED", "目标路径不允许打开"));
    }
    if !target.is_dir() {
        return Err(NativeError::new(
            "NOT_FOUND",
            "输出目录不存在（可能已被移动或删除）",
        ));
    }
    Ok(target)
}

pub fn cli_batch_read(batch_id: String, paths: &Paths) -> Result<String> {
    validate_uuid(&batch_id)?;
    let directory = tasks_dir(paths)?;
    match fs::read_to_string(batch_path(&directory, &batch_id)) {
        Ok(content) if content.len() <= BATCH_LIMIT => Ok(content),
        Ok(_) => Err(NativeError::new("TOO_LARGE", "批量清单超过大小限制")),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            Err(NativeError::new("NOT_FOUND", "批量清单不存在"))
        }
        Err(error) => Err(error.into()),
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CliTaskPage {
    total: usize,
    page: u32,
    limit: u32,
    /// 原始卡片 JSON；GUI 保持宽容投影，原生 CLI 可解析为结构化记录。
    pub items: Vec<String>,
}

pub fn cli_task_list(
    status: Option<String>,
    page: Option<u32>,
    limit: Option<u32>,
    paths: &Paths,
) -> Result<CliTaskPage> {
    if let Some(value) = &status {
        if !matches!(
            value.as_str(),
            "pending" | "running" | "paused" | "completed" | "failed"
        ) {
            return Err(NativeError::new("INVALID_ARGUMENT", "未知任务状态过滤"));
        }
    }
    let page = page.unwrap_or(1).max(1);
    let limit = limit.unwrap_or(100).clamp(1, 500);
    let directory = tasks_dir(paths)?;

    let mut cards: Vec<(Value, String)> = Vec::new();
    for entry in fs::read_dir(&directory)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        // 只要规范 <uuid>.json 卡片；锁、批量清单、临时文件全部忽略。
        if !is_card_entry(&name) {
            continue;
        }
        // 损坏/半写入卡片宽容跳过，不拖垮整个列表；保留原始 JSON 直接回传。
        let Ok(content) = fs::read_to_string(entry.path()) else {
            continue;
        };
        let Ok(mut value) = serde_json::from_str::<Value>(&content) else {
            continue;
        };
        if !value.is_object() {
            continue;
        }
        if let Some(filter) = &status {
            if string_field(&value, "status") != Some(filter.as_str()) {
                continue;
            }
        }
        value["alive"] = Value::Bool(card_alive(&value));
        let projected = value.to_string();
        cards.push((value, projected));
    }

    // updatedAt 倒序，缺字段退回 createdAt；ISO 字符串可直接字典序比较。
    fn sort_key(value: &Value) -> &str {
        string_field(value, "updatedAt")
            .or_else(|| string_field(value, "createdAt"))
            .unwrap_or_default()
    }
    cards.sort_by(|left, right| sort_key(&right.0).cmp(sort_key(&left.0)));

    let total = cards.len();
    let start = ((page - 1) as usize) * (limit as usize);
    let items = if start >= total {
        Vec::new()
    } else {
        cards
            .into_iter()
            .skip(start)
            .take(limit as usize)
            .map(|(_, content)| content)
            .collect()
    };
    Ok(CliTaskPage {
        total,
        page,
        limit,
        items,
    })
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct CliTaskCounts {
    pending: usize,
    running: usize,
    paused: usize,
    completed: usize,
    failed: usize,
}

/// 按状态统计卡片数量，供 GUI 任务页 tab 角标提前显示全分区总数。
/// 一次目录扫描完成（卡片历史无限保留，避免前端按状态发 5 次列表请求），
/// 与 cli_task_list 共用同一套卡片识别与宽容跳过规则，但不排序、不回传内容。
pub fn cli_task_counts(paths: &Paths) -> Result<CliTaskCounts> {
    let directory = tasks_dir(paths)?;
    let mut counts = CliTaskCounts::default();
    for entry in fs::read_dir(&directory)? {
        let entry = entry?;
        if !is_card_entry(&entry.file_name().to_string_lossy()) {
            continue;
        }
        // 损坏/半写入卡片宽容跳过，与列表行为一致。
        let Ok(content) = fs::read_to_string(entry.path()) else {
            continue;
        };
        let Ok(value) = serde_json::from_str::<Value>(&content) else {
            continue;
        };
        if !value.is_object() {
            continue;
        }
        match string_field(&value, "status") {
            Some("pending") => counts.pending += 1,
            Some("running") => counts.running += 1,
            Some("paused") => counts.paused += 1,
            Some("completed") => counts.completed += 1,
            Some("failed") => counts.failed += 1,
            _ => {}
        }
    }
    Ok(counts)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CliTaskDeleteResult {
    workspace_removed: bool,
    output_removed: bool,
}

/// 删除卡片及其工作目录；存活任务（心跳/锁新鲜）一律拒绝。
/// GUI 删除与 CLI `tasks rm` 共用此实现，判定规则只有一份。
pub async fn cli_task_delete(
    id: String,
    include_output: Option<bool>,
    paths: &Paths,
) -> Result<CliTaskDeleteResult> {
    validate_uuid(&id)?;
    let directory = tasks_dir(paths)?;
    // 持有到异步删除结束，防止判活之后另一个 CLI 恢复并写入同工作区。
    let _guard = take_guard(&directory, &id)?;
    let card_file = card_path(&directory, &id);
    let Some(card) = read_json_file(&card_file)? else {
        return Err(NativeError::new("NOT_FOUND", "任务卡片不存在"));
    };
    let lock_file = lock_path(&directory, &id);
    let lock = read_json_file(&lock_file)?;
    let guarded = lock
        .as_ref()
        .is_some_and(|value| value.get("guarded").and_then(Value::as_bool) == Some(true));
    if !guarded
        && (card_alive_at(&card, now_millis())
            || lock
                .as_ref()
                .is_some_and(|value| lock_alive_at(value, Some(&card), now_millis())))
    {
        return Err(busy());
    }

    // 工作目录：必须满足 tasks/cli/<id> 形态且位于授权根内，
    // 防止损坏/伪造卡片借删除通道碰到任意目录。
    let workspace_removed =
        if let Some(workspace_root) = nested_string(&card, "recipe", "workspaceRoot") {
            if workspace_root.trim().is_empty() {
                false
            } else {
                remove_task_workspace(paths, workspace_root, &id).await?
            }
        } else {
            false
        };

    // 成品：仅显式要求时才删（completed 默认保留）。
    let mut output_removed = false;
    if include_output == Some(true) {
        if let Some(output_path) = nested_string(&card, "result", "outputPath") {
            if !output_path.trim().is_empty() {
                let resolved = paths.mutable(output_path)?;
                // 独立弹幕的两个文件都属于主产物；仅接受 XML 的同名 ASS，
                // 不扩大旧媒体任务的伴随文件删除范围。
                if nested_string(&card, "recipe", "outputKind") == Some("danmaku") {
                    if let Some(ass) = nested_string(&card, "result", "danmakuAssPath") {
                        let ass = paths.mutable(ass)?;
                        if resolved.extension().is_none_or(|e| e != "xml")
                            || ass != resolved.with_extension("ass")
                        {
                            return Err(NativeError::new(
                                "INVALID_DATA",
                                "弹幕成品路径不一致，已拒绝删除",
                            ));
                        }
                        if tokio::fs::symlink_metadata(&ass).await.is_ok() {
                            remove_with_retry(&ass, false).await?;
                            output_removed = true;
                        }
                    }
                }
                if tokio::fs::symlink_metadata(&resolved).await.is_ok() {
                    remove_with_retry(&resolved, false).await?;
                    output_removed = true;
                }
            }
        }
    }

    // 最后删卡片与锁；顺序保证删卡片失败时工作目录不会变孤儿。
    let _ = fs::remove_file(&lock_file);
    fs::remove_file(&card_file)?;

    cleanup_batch_manifest(&directory, &card)?;

    Ok(CliTaskDeleteResult {
        workspace_removed,
        output_removed,
    })
}

/// 校验工作目录形态（tasks/cli/<id>）与授权根，再递归删除。
/// 卡片 recipe.workspaceRoot 与 GUI recipe 同义，存的是命名空间根 tasks/cli，
/// 每任务工作目录由 TS 侧 getTaskWorkingDirectory 拼成其直接子目录 <id>/。
async fn remove_task_workspace(paths: &Paths, workspace_root: &str, id: &str) -> Result<bool> {
    let namespace = crate::files::paths::resolve(Path::new(workspace_root))?;
    if namespace.file_name().and_then(|value| value.to_str()) != Some("cli")
        || namespace
            .parent()
            .and_then(|p| p.file_name())
            .and_then(|n| n.to_str())
            != Some("tasks")
    {
        return Err(NativeError::new(
            "INVALID_DATA",
            "卡片记录的临时目录形态异常，已拒绝删除",
        ));
    }
    // id 已通过 validate_uuid（无分隔符与 ..），join 结果必为命名空间内直接子目录。
    let candidate = namespace.join(id);
    // 授权：通常走当前进程的授权根。但卡片由 CLI 独占写入、路径不来自前端，
    // 换安装目录/换机器后历史卡片会记录别的 app_root 下的工作区，其命名空间不在
    // 当前授权根内。此时按已校验的 tasks/cli/<uuid> 形态只为本进程临时授予该
    // 命名空间（内存授权，退出即失效），否则这些旧卡片永远无法从界面删除。
    let authorized = match paths.mutable(&candidate) {
        Ok(path) => path,
        Err(error) if error.code == "PATH_DENIED" => {
            if paths.grant_session(&namespace).is_err() {
                // 命名空间已不存在（旧安装目录被删除）：没有可清理的临时目录。
                return Ok(false);
            }
            // mutable 同时排除私有目录与授权根本身。
            paths.mutable(&candidate)?
        }
        Err(error) => return Err(error),
    };
    if authorized.parent() != Some(namespace.as_path())
        || authorized.file_name().and_then(|n| n.to_str()) != Some(id)
    {
        return Err(NativeError::new(
            "INVALID_WORKSPACE",
            "任务目录不能经符号链接重定向",
        ));
    }
    if !authorized.exists() {
        return Ok(false);
    }
    let _execution_guard = crate::export::execution_guard(paths, &authorized)?;
    remove_with_retry(&authorized, true).await?;
    Ok(true)
}

async fn remove_with_retry(path: &Path, directory: bool) -> Result<()> {
    for delay in [0u64, 200, 500, 1000] {
        if delay > 0 {
            tokio::time::sleep(std::time::Duration::from_millis(delay)).await;
        }
        let result = if directory {
            tokio::fs::remove_dir_all(path).await
        } else {
            tokio::fs::remove_file(path).await
        };
        match result {
            Ok(()) => return Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(_) if delay < 1000 => continue,
            Err(error) => return Err(error.into()),
        }
    }
    unreachable!()
}

/// 若被删卡片是某批量的最后一张，连批量清单一起清掉。
fn cleanup_batch_manifest(directory: &Path, removed_card: &Value) -> Result<()> {
    let Some(batch_id) = string_field(removed_card, "batchId") else {
        return Ok(());
    };
    validate_uuid(batch_id)?;
    for entry in fs::read_dir(directory)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        let Some(uuid) = name.strip_suffix(".json") else {
            continue;
        };
        if uuid.starts_with("batch-") || validate_uuid(uuid).is_err() {
            continue;
        }
        let Ok(Some(other)) = read_json_file(&entry.path()) else {
            continue;
        };
        if string_field(&other, "batchId") == Some(batch_id) {
            return Ok(()); // 批量里还有卡片，保留清单。
        }
    }
    match fs::remove_file(batch_path(directory, batch_id)) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn legacy_disk_cards_kv_and_guard_are_shared_without_gui() {
        let root = std::env::temp_dir().join(format!("asoul-core-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();
        let paths = Paths::initialize(
            root.join("data"),
            root.join("cache"),
            root.join("Downloads"),
            root.clone(),
        )
        .unwrap();
        let golden: Value =
            serde_json::from_str(include_str!("../fixtures/legacy-golden.json")).unwrap();
        let card = &golden["disk"]["cliCard"];
        let batch = &golden["disk"]["batch"];
        let id = card["id"].as_str().unwrap().to_owned();
        let batch_id = batch["batchId"].as_str().unwrap().to_owned();
        let locks = TaskLocks::default();
        cli_task_upsert(id.clone(), card.to_string(), None, &paths, &locks).unwrap();
        cli_batch_upsert(batch_id.clone(), batch.to_string(), &paths).unwrap();
        assert_eq!(
            serde_json::from_str::<Value>(&cli_task_read(id.clone(), &paths).unwrap()).unwrap(),
            *card
        );
        assert_eq!(
            serde_json::from_str::<Value>(&cli_batch_read(batch_id, &paths).unwrap()).unwrap(),
            *batch
        );
        crate::storage::write_stored_data(
            "download-tasks-v6".into(),
            golden["disk"]["download-tasks-v6"].to_string(),
            &paths,
        )
        .unwrap();
        assert_eq!(
            serde_json::from_str::<Value>(
                &crate::storage::read_stored_data("download-tasks-v6".into(), &paths)
                    .unwrap()
                    .unwrap()
            )
            .unwrap(),
            golden["disk"]["download-tasks-v6"]
        );
        assert!(paths
            .check(paths.private.join("kv/download-tasks-v6.json"))
            .is_err());
        cli_task_acquire_lock(id.clone(), &paths, &locks).unwrap();
        let other = TaskLocks::default();
        assert_eq!(
            cli_task_acquire_lock(id.clone(), &paths, &other)
                .unwrap_err()
                .code,
            "TASK_BUSY"
        );
        cli_task_release_lock(id.clone(), &paths, &other).unwrap();
        assert_eq!(
            cli_task_acquire_lock(id.clone(), &paths, &other)
                .unwrap_err()
                .code,
            "TASK_BUSY"
        );
        cli_task_release_lock(id, &paths, &locks).unwrap();
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn iso_roundtrip_and_compare() {
        let value = "2026-10-11T08:43:21.123Z";
        let millis = parse_iso_millis(value).unwrap();
        assert_eq!(format_iso_millis(millis), value);

        let beijing = parse_iso_millis("2026-10-11T16:43:21.123+08:00").unwrap();
        assert_eq!(beijing, millis);

        let earlier = parse_iso_millis("2026-10-11T08:42:51Z").unwrap();
        assert_eq!(millis - earlier, 30_123);
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn delete_rejects_redirected_workspace() {
        let root = std::env::temp_dir().join(format!("asoul-delete-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();
        let paths = Paths::initialize(
            root.join("data"),
            root.join("cache"),
            root.join("Downloads"),
            root.clone(),
        )
        .unwrap();
        let namespace = paths.cache.join("tasks/cli");
        let target = paths.cache.join("other");
        fs::create_dir_all(&namespace).unwrap();
        fs::create_dir_all(&target).unwrap();
        fs::write(target.join("keep"), "unchanged").unwrap();
        let id = uuid::Uuid::new_v4().to_string();
        std::os::unix::fs::symlink(&target, namespace.join(&id)).unwrap();
        assert_eq!(
            remove_task_workspace(&paths, namespace.to_str().unwrap(), &id)
                .await
                .unwrap_err()
                .code,
            "INVALID_WORKSPACE"
        );
        assert_eq!(
            fs::read_to_string(target.join("keep")).unwrap(),
            "unchanged"
        );
        fs::remove_dir_all(root).unwrap();
    }

    /// 换安装目录后历史卡片记录的工作区不在当前授权根内；删除应清理临时目录而不是
    /// 报 PATH_DENIED（GUI 与 CLI tasks rm 都复用本实现）。
    #[tokio::test]
    async fn delete_foreign_installation_workspace() {
        let root = std::env::temp_dir().join(format!("asoul-foreign-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();
        let paths = Paths::initialize(
            root.join("data"),
            root.join("cache"),
            root.join("Downloads"),
            root.join("app"),
        )
        .unwrap();
        let namespace = root.join("old-install/cache/tasks/cli");
        let id = uuid::Uuid::new_v4().to_string();
        fs::create_dir_all(namespace.join(&id)).unwrap();
        fs::write(namespace.join(&id).join("checkpoint"), "partial").unwrap();
        assert!(paths.check(&namespace).is_err());
        let removed = remove_task_workspace(&paths, namespace.to_str().unwrap(), &id)
            .await
            .unwrap();
        assert!(removed);
        assert!(!namespace.join(&id).exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn uuid_validation() {
        assert!(validate_uuid("123e4567-e89b-42d3-a456-426614174000").is_ok());
        assert!(validate_uuid("").is_err());
        assert!(validate_uuid("../etc/passwd").is_err());
        assert!(validate_uuid("123e4567e89b42d3a456426614174000").is_err());
    }

    #[test]
    fn liveness_thresholds() {
        let now = parse_iso_millis("2026-10-11T08:43:21.000Z").unwrap();
        let fresh = serde_json::json!({
            "status": "running",
            "heartbeatAt": "2026-10-11T08:43:00.000Z"
        });
        let stale = serde_json::json!({
            "status": "running",
            "heartbeatAt": "2026-10-11T08:42:00.000Z"
        });
        let paused = serde_json::json!({
            "status": "paused",
            "heartbeatAt": "2026-10-11T08:43:20.000Z"
        });
        assert!(card_alive_at(&fresh, now));
        assert!(!card_alive_at(&stale, now));
        assert!(!card_alive_at(&paused, now));

        let new_lock = serde_json::json!({ "startedAt": "2026-10-11T08:43:05.000Z" });
        let old_lock = serde_json::json!({ "startedAt": "2026-10-11T08:42:00.000Z" });
        assert!(lock_alive_at(&new_lock, Some(&stale), now));
        assert!(!lock_alive_at(&old_lock, Some(&stale), now));
    }
}
