//! 私有 KV：每键独立事务文件；没有旧版目录兼容逻辑，授权记录不能通过 KV 键覆盖。
use crate::{
    error::{NativeError, Result},
    files::{atomic, paths::Paths},
};
use std::{fs, io::Read};

fn key_path(paths: &Paths, key: &str) -> Result<std::path::PathBuf> {
    if key.is_empty()
        || key.len() > 80
        || !key.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
    {
        return Err(NativeError::new("INVALID_KEY", "存储键无效"));
    }
    let directory = paths.private.join("kv");
    fs::create_dir_all(&directory)?;
    Ok(directory.join(format!("{key}.json")))
}

pub fn read_stored_data(key: String, paths: &Paths) -> Result<Option<String>> {
    let file = match fs::File::open(key_path(paths, &key)?) {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.into()),
    };
    let mut value = String::new();
    file.take(16 * 1024 * 1024 + 1).read_to_string(&mut value)?;
    if value.len() > 16 * 1024 * 1024 {
        return Err(NativeError::new("TOO_LARGE", "存储内容过大"));
    }
    Ok(Some(value))
}

pub fn write_stored_data(key: String, value: String, paths: &Paths) -> Result<()> {
    if value.len() > 16 * 1024 * 1024 {
        return Err(NativeError::new("TOO_LARGE", "存储内容过大"));
    }
    atomic::write(&key_path(paths, &key)?, value.as_bytes())
}
