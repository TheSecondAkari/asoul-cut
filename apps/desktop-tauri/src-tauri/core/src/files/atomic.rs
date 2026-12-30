//! 共享同目录事务写入与不覆盖发布；Windows 与 POSIX 差异集中处理。
use crate::error::Result;
use std::{
    fs::{self, OpenOptions},
    io::Write,
    path::Path,
};

pub fn write(path: &Path, bytes: &[u8]) -> Result<()> {
    write_with_replace(path, bytes, true)
}

/// 同目录事务发布新文件；目标已存在时失败，不覆盖用户已有内容。
pub fn write_new(path: &Path, bytes: &[u8]) -> Result<()> {
    write_with_replace(path, bytes, false)
}

fn write_with_replace(path: &Path, bytes: &[u8], replace: bool) -> Result<()> {
    let next = path.with_extension(format!("{}.next", uuid::Uuid::new_v4()));
    let result = (|| {
        let mut options = OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options.open(&next)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        drop(file);
        rename(&next, path, replace)
    })();
    if result.is_err() {
        let _ = fs::remove_file(next);
    }
    result
}

pub fn rename(source: &Path, destination: &Path, replace: bool) -> Result<()> {
    #[cfg(target_os = "macos")]
    {
        use std::{ffi::CString, os::unix::ffi::OsStrExt};
        let source = CString::new(source.as_os_str().as_bytes()).map_err(std::io::Error::other)?;
        let destination =
            CString::new(destination.as_os_str().as_bytes()).map_err(std::io::Error::other)?;
        let flags = if replace { 0 } else { libc::RENAME_EXCL };
        if unsafe { libc::renamex_np(source.as_ptr(), destination.as_ptr(), flags) } != 0 {
            return Err(std::io::Error::last_os_error().into());
        }
        Ok(())
    }
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        use windows::{
            core::PCWSTR,
            Win32::Storage::FileSystem::{MoveFileExW, MOVEFILE_REPLACE_EXISTING, MOVE_FILE_FLAGS},
        };
        let source: Vec<u16> = source.as_os_str().encode_wide().chain(Some(0)).collect();
        let destination: Vec<u16> = destination
            .as_os_str()
            .encode_wide()
            .chain(Some(0))
            .collect();
        let flags = if replace {
            MOVEFILE_REPLACE_EXISTING
        } else {
            MOVE_FILE_FLAGS(0)
        };
        unsafe { MoveFileExW(PCWSTR(source.as_ptr()), PCWSTR(destination.as_ptr()), flags) }
            .map_err(|e| crate::error::NativeError::new("IO_ERROR", e.to_string()))
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = (source, destination, replace);
        Err(crate::error::NativeError::new(
            "UNSUPPORTED_OS",
            "不支持当前平台",
        ))
    }
}
