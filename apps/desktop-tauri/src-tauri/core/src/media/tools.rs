//! 工具来源由原生适配层选择；固定绝对路径，不执行 shell 或脚本包装器。
use crate::error::{NativeError, Result};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
};

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum FfmpegSource {
    #[default]
    Bundled,
    System,
}

/// 由 GUI/CLI 的原生启动代码提供，绝不从 IPC 接收工具路径/哈希。
#[derive(Clone)]
pub struct ToolEnvironment {
    pub bundled_directory: PathBuf,
    pub bundled_sha256: String,
    pub development_probe_sha256: Option<String>,
    pub development_tools: Option<PathBuf>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolInfo {
    pub source: FfmpegSource,
    pub path: PathBuf,
    pub version: String,
}

fn invalid(message: &str) -> NativeError {
    NativeError::new("TOOL_INCOMPATIBLE", message)
}

fn native_executable(path: &Path) -> Result<PathBuf> {
    let path = fs::canonicalize(path)?;
    let metadata = fs::metadata(&path)?;
    if !metadata.is_file() {
        return Err(invalid("FFmpeg 不是普通可执行文件"));
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if metadata.permissions().mode() & 0o111 == 0 {
            return Err(invalid("FFmpeg 缺少执行权限"));
        }
    }
    let mut magic = [0; 4];
    fs::File::open(&path)?.read_exact(&mut magic)?;
    let native = if cfg!(windows) {
        magic[..2] == *b"MZ"
    } else {
        matches!(
            magic,
            [0xfe, 0xed, 0xfa, 0xce]
                | [0xce, 0xfa, 0xed, 0xfe]
                | [0xfe, 0xed, 0xfa, 0xcf]
                | [0xcf, 0xfa, 0xed, 0xfe]
                | [0xca, 0xfe, 0xba, 0xbe]
                | [0xbe, 0xba, 0xfe, 0xca]
                | [0xca, 0xfe, 0xba, 0xbf]
                | [0xbf, 0xba, 0xfe, 0xca]
        )
    };
    if !native {
        return Err(invalid("FFmpeg 必须是原生二进制，不支持脚本包装器"));
    }
    Ok(path)
}

pub(crate) fn resolve(environment: &ToolEnvironment, source: FfmpegSource) -> Result<PathBuf> {
    let filename = if cfg!(windows) {
        "ffmpeg.exe"
    } else {
        "ffmpeg"
    };
    if source == FfmpegSource::System {
        let search = std::env::var_os("PATH").unwrap_or_default();
        return system_from_path(&search, filename);
    }
    verified(environment, filename, &environment.bundled_sha256)
}

fn system_from_path(search: &std::ffi::OsStr, filename: &str) -> Result<PathBuf> {
    for directory in std::env::split_paths(search) {
        let candidate = directory.join(filename);
        if candidate.is_file() {
            return native_executable(&candidate);
        }
    }
    Err(NativeError::new(
        "TOOL_MISSING",
        "PATH 中未找到 FFmpeg，请安装或使用 --ffmpeg-source bundled",
    ))
}

fn verified(environment: &ToolEnvironment, filename: &str, expected: &str) -> Result<PathBuf> {
    let path = environment.bundled_directory.join(filename);
    if expected.len() != 64 || !expected.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(NativeError::new("TOOL_INTEGRITY", "随包媒体工具清单不完整"));
    }
    let mut input = fs::File::open(&path)
        .map_err(|_| NativeError::new("TOOL_MISSING", "未找到随包 FFmpeg，请恢复完整应用文件"))?;
    let mut hash = Sha256::new();
    let mut buffer = vec![0; 1024 * 1024];
    loop {
        let bytes = input.read(&mut buffer)?;
        if bytes == 0 {
            break;
        }
        hash.update(&buffer[..bytes]);
    }
    if format!("{:x}", hash.finalize()) != expected.to_ascii_lowercase() {
        return Err(NativeError::new(
            "TOOL_INTEGRITY",
            "媒体工具校验失败，请恢复完整应用文件",
        ));
    }
    #[cfg(target_os = "macos")]
    {
        use std::os::unix::fs::PermissionsExt;
        if fs::metadata(&path)?.permissions().mode() & 0o111 == 0 {
            if let Some(directory) = &environment.development_tools {
                let directory = directory.join(expected);
                fs::create_dir_all(&directory)?;
                let target = directory.join(filename);
                let next = directory.join(uuid::Uuid::new_v4().to_string());
                let result = (|| -> Result<()> {
                    fs::copy(&path, &next)?;
                    fs::set_permissions(&next, fs::Permissions::from_mode(0o700))?;
                    crate::files::atomic::rename(&next, &target, true)
                })();
                if result.is_err() {
                    let _ = fs::remove_file(next);
                }
                result?;
                return native_executable(&target);
            }
        }
    }
    native_executable(&path)
}

pub(crate) fn probe(environment: &ToolEnvironment) -> Result<PathBuf> {
    if !cfg!(debug_assertions) {
        return Err(NativeError::new("DEV_ONLY", "生产版本不提供媒体探测"));
    }
    let name = if cfg!(windows) {
        "ffprobe.exe"
    } else {
        "ffprobe"
    };
    let expected = environment
        .development_probe_sha256
        .as_deref()
        .ok_or_else(|| NativeError::new("TOOL_INTEGRITY", "开发探测工具清单不完整"))?;
    verified(environment, name, expected)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn system_path_rejects_script_without_falling_back() {
        let directory = std::env::temp_dir().join(format!("asoul tool {}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&directory).unwrap();
        let name = if cfg!(windows) {
            "ffmpeg.exe"
        } else {
            "ffmpeg"
        };
        let path = directory.join(name);
        fs::write(&path, b"#!/bin/sh\nexit 0\n").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&path, fs::Permissions::from_mode(0o700)).unwrap();
        }
        let search = std::env::join_paths([&directory]).unwrap();
        assert_eq!(
            system_from_path(&search, name).unwrap_err().code,
            "TOOL_INCOMPATIBLE"
        );
        fs::remove_file(&path).unwrap();
        assert_eq!(
            system_from_path(&search, name).unwrap_err().code,
            "TOOL_MISSING"
        );
        fs::remove_dir_all(directory).unwrap();
    }
}
