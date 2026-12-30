//! 命令行入口 PATH 一键配置（GUI 设置页调用，非无头专用）。
//!
//! Windows：读写 `HKCU\Environment` 的用户 PATH，保持 REG_EXPAND_SZ 类型，
//! 按分号拆分、原样保留 `%USERPROFILE%` 等变量（不展开写回），仅追加/移除
//! launcher 所在目录并去重；写后广播 WM_SETTINGCHANGE 让新终端立即生效。
//! 不触碰系统 PATH、不需要提权。
//!
//! macOS：在 /opt/homebrew/bin（Apple Silicon）或 /usr/local/bin（Intel）
//! 创建指向 .app 内原生 CLI 的符号链接；不可写时回退 ~/.local/bin 并提示。
use crate::error::{NativeError, Result};
use serde::Serialize;
use std::path::{Path, PathBuf};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShellPathStatus {
    /// 是否已配置当前程序的原生 CLI 入口。
    pub configured: bool,
    /// 当前程序随包的原生 CLI 是否存在。
    pub target_exists: bool,
    /// 一键配置实际会写入/链接的目标。
    pub configured_path: String,
    /// 期望存在的原生 CLI 绝对路径。
    pub launcher_path: String,
    /// macOS 回退到 ~/.local/bin 时提示用户自行补 PATH。
    pub notice: Option<String>,
}

/// 随包原生 CLI 的绝对路径。
pub fn cli_launcher_path() -> Result<PathBuf> {
    let exe = std::env::current_exe()?;
    let exe_dir = exe
        .parent()
        .ok_or_else(|| NativeError::new("PATH_ERROR", "无法定位程序目录"))?;
    #[cfg(windows)]
    {
        Ok(exe_dir.join("asoul-cut-cli.exe"))
    }
    #[cfg(target_os = "macos")]
    {
        // dev 与 release 均和 GUI 可执行文件同目录；.app 可单独移入 Applications。
        Ok(exe_dir.join("asoul-cut-cli"))
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = exe_dir;
        Err(NativeError::new("UNSUPPORTED", "当前平台不支持 PATH 配置"))
    }
}

/// 命令名（macOS 符号链接与提示文案使用）。
#[cfg(target_os = "macos")]
pub fn cli_command_name() -> &'static str {
    "asoul-cut-cli"
}

#[tauri::command]
pub fn shell_path_status() -> Result<ShellPathStatus> {
    #[cfg(windows)]
    {
        win::status()
    }
    #[cfg(target_os = "macos")]
    {
        macos::status()
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        Err(NativeError::new("UNSUPPORTED", "当前平台不支持 PATH 配置"))
    }
}

#[tauri::command]
pub fn shell_path_configure() -> Result<ShellPathStatus> {
    #[cfg(windows)]
    {
        win::configure()
    }
    #[cfg(target_os = "macos")]
    {
        macos::configure()
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        Err(NativeError::new("UNSUPPORTED", "当前平台不支持 PATH 配置"))
    }
}

#[tauri::command]
pub fn shell_path_remove() -> Result<ShellPathStatus> {
    #[cfg(windows)]
    {
        win::remove()
    }
    #[cfg(target_os = "macos")]
    {
        macos::remove()
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        Err(NativeError::new("UNSUPPORTED", "当前平台不支持 PATH 配置"))
    }
}

#[cfg(windows)]
mod win {
    use super::*;
    use windows::core::{w, PCWSTR};
    use windows::Win32::Foundation::{LPARAM, WPARAM};
    use windows::Win32::System::Environment::ExpandEnvironmentStringsW;
    use windows::Win32::System::Registry::{
        RegCloseKey, RegOpenKeyExW, RegQueryValueExW, RegSetValueExW, HKEY, HKEY_CURRENT_USER,
        KEY_READ, KEY_WRITE, REG_EXPAND_SZ, REG_VALUE_TYPE,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        SendMessageTimeoutW, HWND_BROADCAST, SMTO_ABORTIFHUNG, WM_SETTINGCHANGE,
    };

    /// ERROR_FILE_NOT_FOUND，避免在不同 feature 组合下再引一个常量来源。
    const ERROR_FILE_NOT_FOUND: u32 = 2;

    struct RegistryKey(HKEY);
    impl Drop for RegistryKey {
        fn drop(&mut self) {
            unsafe {
                let _ = RegCloseKey(self.0);
            }
        }
    }

    fn check(error: windows::Win32::Foundation::WIN32_ERROR) -> Result<()> {
        if error.is_ok() {
            Ok(())
        } else {
            Err(NativeError::new(
                "REGISTRY_ERROR",
                format!("注册表操作失败（错误码 {}）", error.0),
            ))
        }
    }

    fn open_user_environment(write: bool) -> Result<RegistryKey> {
        let access = if write {
            KEY_READ | KEY_WRITE
        } else {
            KEY_READ
        };
        let mut hkey = HKEY::default();
        // windows 0.61 的注册表函数保持原始签名：返回 WIN32_ERROR + out 句柄。
        let error = unsafe {
            RegOpenKeyExW(
                HKEY_CURRENT_USER,
                w!("Environment"),
                None,
                access,
                &mut hkey,
            )
        };
        check(error)?;
        Ok(RegistryKey(hkey))
    }

    /// 读取用户 PATH 的原始值（保留变量不展开）及其注册表类型。
    fn read_path_raw() -> Result<(String, REG_VALUE_TYPE)> {
        let key = open_user_environment(false)?;
        let mut value_type = REG_VALUE_TYPE(0);
        let mut byte_len = 0u32;
        let error = unsafe {
            RegQueryValueExW(
                key.0,
                w!("Path"),
                None,
                Some(&mut value_type),
                None,
                Some(&mut byte_len),
            )
        };
        if error.0 == ERROR_FILE_NOT_FOUND {
            return Ok((String::new(), REG_EXPAND_SZ));
        }
        check(error)?;
        let mut bytes = vec![0u8; byte_len as usize];
        check(unsafe {
            RegQueryValueExW(
                key.0,
                w!("Path"),
                None,
                Some(&mut value_type),
                Some(bytes.as_mut_ptr()),
                Some(&mut byte_len),
            )
        })?;
        bytes.truncate(byte_len as usize);
        // REG_VALUE_TYPE 保证字符串值为偶数字节；尾部奇数残片无语义，直接丢弃。
        let (u16_pairs, _remainder) = bytes.as_chunks::<2>();
        let wide: Vec<u16> = u16_pairs
            .iter()
            .map(|chunk| u16::from_le_bytes(*chunk))
            .collect();
        // 去掉结尾 NUL。
        let trimmed = wide.strip_suffix(&[0]).map_or(wide.as_slice(), |rest| rest);
        Ok((String::from_utf16_lossy(trimmed), value_type))
    }

    fn write_path_expand_sz(path: &str) -> Result<()> {
        let key = open_user_environment(true)?;
        let wide: Vec<u16> = path.encode_utf16().chain(std::iter::once(0)).collect();
        let bytes: Vec<u8> = wide.iter().flat_map(|value| value.to_le_bytes()).collect();
        check(unsafe { RegSetValueExW(key.0, w!("Path"), None, REG_EXPAND_SZ, Some(&bytes)) })
    }

    /// 展开 `%VAR%` 仅用于状态检测比较；写回时永远使用原始字符串。
    fn expand(value: &str) -> String {
        let input: Vec<u16> = value.encode_utf16().chain(std::iter::once(0)).collect();
        let mut output = vec![0u16; 32768];
        let len = unsafe {
            ExpandEnvironmentStringsW(PCWSTR::from_raw(input.as_ptr()), Some(&mut output))
        };
        if len == 0 {
            return value.to_owned();
        }
        String::from_utf16_lossy(&output[..(len as usize).saturating_sub(1)])
    }

    fn broadcast_change() {
        // 通知资源管理器与新终端环境变量已变化；失败不影响已落盘的 PATH。
        let environment: Vec<u16> = "Environment\0".encode_utf16().collect();
        unsafe {
            let _ = SendMessageTimeoutW(
                HWND_BROADCAST,
                WM_SETTINGCHANGE,
                WPARAM(0),
                LPARAM(environment.as_ptr() as isize),
                SMTO_ABORTIFHUNG,
                5000,
                None,
            );
        }
    }

    fn target_dir() -> Result<PathBuf> {
        Ok(super::cli_launcher_path()?
            .parent()
            .ok_or_else(|| NativeError::new("PATH_ERROR", "无法定位程序目录"))?
            .to_path_buf())
    }

    fn split_entries(path: &str) -> Vec<String> {
        path.split(';').map(str::to_string).collect()
    }

    fn dir_configured(entries: &[String], dir: &Path) -> bool {
        entries
            .iter()
            .any(|entry| Path::new(&expand(entry)).eq(dir))
    }

    pub(super) fn status() -> Result<super::ShellPathStatus> {
        let launcher = super::cli_launcher_path()?;
        let dir = target_dir()?;
        let (raw, _) = read_path_raw()?;
        let configured = dir_configured(&split_entries(&raw), &dir);
        Ok(super::ShellPathStatus {
            configured,
            target_exists: launcher.is_file(),
            configured_path: dir.display().to_string(),
            launcher_path: launcher.display().to_string(),
            notice: None,
        })
    }

    pub(super) fn configure() -> Result<super::ShellPathStatus> {
        let dir = target_dir()?;
        let (raw, _) = read_path_raw()?;
        let mut entries: Vec<String> = split_entries(&raw)
            .into_iter()
            .filter(|entry| !entry.trim().is_empty())
            .collect();
        // 已存在（含变量形式）则保持原样幂等返回。
        if !dir_configured(&entries, &dir) {
            entries.push(dir.display().to_string());
        }
        // 原 PATH 通常是 REG_EXPAND_SZ；REG_SZ（少见）也统一写回 EXPAND_SZ，
        // 追加字面路径的同时保留其他条目里的变量不展开。
        write_path_expand_sz(&entries.join(";"))?;
        broadcast_change();
        status()
    }

    pub(super) fn remove() -> Result<super::ShellPathStatus> {
        let dir = target_dir()?;
        let (raw, _) = read_path_raw()?;
        let kept: Vec<String> = split_entries(&raw)
            .into_iter()
            .filter(|entry| !Path::new(&expand(entry)).eq(&dir))
            .collect();
        write_path_expand_sz(&kept.join(";"))?;
        broadcast_change();
        status()
    }
}

#[cfg(target_os = "macos")]
mod macos {
    use super::*;
    use std::os::unix::fs::symlink;

    fn link_dirs() -> Vec<PathBuf> {
        if std::env::consts::ARCH == "aarch64" {
            vec!["/opt/homebrew/bin".into(), "/usr/local/bin".into()]
        } else {
            vec!["/usr/local/bin".into(), "/opt/homebrew/bin".into()]
        }
    }

    fn link_paths() -> Vec<PathBuf> {
        [link_dirs(), vec![dirs::home_local_bin()]]
            .concat()
            .into_iter()
            .map(|dir| dir.join(super::cli_command_name()))
            .collect()
    }

    fn actual_link_path(launcher: &Path) -> PathBuf {
        let candidates = link_paths();
        // 两个系统 bin 与用户回退目录都要检测，优先显示指向当前应用的入口。
        candidates
            .iter()
            .find(|path| std::fs::read_link(path).is_ok_and(|target| target == launcher))
            .or_else(|| {
                candidates
                    .iter()
                    .find(|path| path.is_symlink() || path.exists())
            })
            .unwrap_or(&candidates[0])
            .clone()
    }

    pub(super) fn status() -> Result<super::ShellPathStatus> {
        let launcher = super::cli_launcher_path()?;
        let link = actual_link_path(&launcher);
        let points_here = std::fs::read_link(&link)
            .map(|target| target == launcher)
            .unwrap_or(false);
        let configured = points_here;
        Ok(super::ShellPathStatus {
            configured,
            target_exists: launcher.is_file(),
            configured_path: link.display().to_string(),
            launcher_path: launcher.display().to_string(),
            notice: (configured && link.parent() == Some(dirs::home_local_bin().as_path())).then(
                || {
                    format!(
                        "已在 {} 创建链接；请确认该目录已加入 PATH，再在新终端使用 {}",
                        dirs::home_local_bin().display(),
                        super::cli_command_name()
                    )
                },
            ),
        })
    }

    pub(super) fn configure() -> Result<super::ShellPathStatus> {
        let launcher = super::cli_launcher_path()?;
        if !launcher.exists() {
            return Err(NativeError::new(
                "PATH_ERROR",
                "随包命令行入口不存在，请重新安装完整应用包",
            ));
        }
        // 清理可能存在的旧链接（含指向旧位置的失效链接）。
        for candidate in link_paths() {
            if candidate.is_symlink() {
                let _ = std::fs::remove_file(&candidate);
            }
        }
        let mut notice = None;
        let link_dir = 'pick: {
            for dir in link_dirs() {
                let _ = std::fs::create_dir_all(&dir);
                if symlink(&launcher, dir.join(super::cli_command_name())).is_ok() {
                    break 'pick dir;
                }
            }
            // 回退 ~/.local/bin：无特权且默认不在 PATH，需要提示用户追加。
            let fallback = dirs::home_local_bin();
            std::fs::create_dir_all(&fallback).map_err(|e| {
                NativeError::new("PATH_ERROR", format!("无法创建 {fallback:?}：{e}"))
            })?;
            symlink(&launcher, fallback.join(super::cli_command_name()))
                .map_err(|e| NativeError::new("PATH_ERROR", e.to_string()))?;
            notice = Some(format!(
                "系统 bin 目录不可写，已在 {} 创建链接；请把该目录加入 PATH 后在新终端使用 {}",
                fallback.display(),
                super::cli_command_name()
            ));
            fallback
        };
        let _ = link_dir;
        status().map(|mut status| {
            status.notice = notice;
            status
        })
    }

    pub(super) fn remove() -> Result<super::ShellPathStatus> {
        for candidate in link_paths() {
            if candidate.is_symlink() {
                std::fs::remove_file(&candidate)
                    .map_err(|e| NativeError::new("PATH_ERROR", e.to_string()))?;
            }
        }
        status()
    }

    mod dirs {
        use std::path::PathBuf;
        pub(super) fn home_local_bin() -> PathBuf {
            dirs_sys().join(".local").join("bin")
        }
        #[allow(unreachable_code)]
        fn dirs_sys() -> PathBuf {
            // 不引入 dirs 依赖：HOME 在 macOS GUI 进程也由 launchd 提供。
            if let Ok(home) = std::env::var("HOME") {
                return PathBuf::from(home);
            }
            PathBuf::from("/tmp")
        }
    }
}
