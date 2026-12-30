//! 文件授权唯一入口。授权根来自应用目录或系统选择器，绝不从前端绝对路径推导。
//! 校验真实祖先路径以阻止 ../ 与符号链接逃逸；授权记录与 KV 位于不开放给文件 IPC 的私有目录。
use crate::error::{NativeError, Result};
use std::{
    fs,
    path::{Component, Path, PathBuf},
    sync::Mutex,
};

pub struct Paths {
    pub private: PathBuf,
    pub data: PathBuf,
    pub cache: PathBuf,
    pub temp: PathBuf,
    pub downloads: PathBuf,
    /// 持久授权根（应用目录 + 系统选择器授权，落 directory-grants.json）。
    roots: Mutex<Vec<PathBuf>>,
    /// CLI 进程会话级授权根：只存内存，进程退出即失效，永不进入持久清单。
    session_roots: Mutex<Vec<PathBuf>>,
}

fn denied() -> NativeError {
    NativeError::new("PATH_DENIED", "此路径未授权，请通过系统目录选择器重新选择")
}

/// Windows canonicalize 的 verbatim 前缀仅用于原生 IO/授权比较。
/// 返回界面时转回盘符/UNC 表示，避免把本地目录误识别成网络共享。
pub fn display(path: &Path) -> String {
    let value = path.to_string_lossy();
    if cfg!(windows) {
        if let Some(rest) = value.strip_prefix(r"\\?\UNC\") {
            return format!(r"\\{rest}");
        }
        if let Some(rest) = value.strip_prefix(r"\\?\") {
            let bytes = rest.as_bytes();
            if bytes.len() >= 3 && bytes[0].is_ascii_alphabetic() && bytes[1..3] == *b":\\" {
                return rest.to_owned();
            }
        }
    }
    value.into_owned()
}

/// 对不存在的叶子，解析最近的已存在祖先；不允许悬空符号链接借 NotFound 逃过检查。
pub fn resolve(path: &Path) -> Result<PathBuf> {
    if !path.is_absolute()
        || path
            .components()
            .any(|part| matches!(part, Component::ParentDir))
        || path.to_string_lossy().contains(['\0', '\r', '\n'])
    {
        return Err(denied());
    }
    let mut ancestor = path;
    let mut missing = Vec::new();
    loop {
        match fs::symlink_metadata(ancestor) {
            Ok(_) => break,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                missing.push(ancestor.file_name().ok_or_else(denied)?.to_owned());
                ancestor = ancestor.parent().ok_or_else(denied)?;
            }
            Err(error) => return Err(error.into()),
        }
    }
    let mut result = fs::canonicalize(ancestor)?;
    for part in missing.into_iter().rev() {
        result.push(part);
    }
    Ok(result)
}

impl Paths {
    /// 适配层只提供平台目录，不参与 canonical 授权规则。
    pub fn initialize(
        app_data: PathBuf,
        app_cache: PathBuf,
        downloads: PathBuf,
        app_root: PathBuf,
    ) -> Result<Self> {
        let private = app_data.join("private");
        let data = app_data.join("files");
        let cache = app_cache.join("files");
        let temp = app_cache.join("temp");
        // 默认输出只授权应用自己的子目录，不隐式开放用户整个 Downloads。
        let downloads = downloads.join("A-SOUL Cut");
        for dir in [&private, &data, &cache, &temp] {
            fs::create_dir_all(dir)?;
            restrict(dir, true)?;
        }
        let private = resolve(&private)?;
        let mut roots = vec![
            resolve(&data)?,
            resolve(&cache)?,
            resolve(&temp)?,
            resolve(&downloads)?,
        ];
        if cfg!(debug_assertions) {
            roots.push(resolve(&app_root.join(".tmp"))?);
        } else if cfg!(windows) {
            // 只授权便携 cache，不授权 exe 所在目录；不可写时由业务层探测后回退。
            roots.push(resolve(&app_root.join("cache"))?);
        }
        let stored = private.join("directory-grants.json");
        match fs::read(&stored) {
            Ok(bytes) => {
                let grants: Vec<PathBuf> = serde_json::from_slice(&bytes)?;
                for grant in grants {
                    // 外置盘暂不可用不导致整个应用启动失败，也不扩大授权。
                    if let Ok(canonical) = resolve(&grant) {
                        if canonical == grant {
                            roots.push(grant);
                        }
                    }
                }
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(error.into()),
        }
        Ok(Self {
            private,
            data,
            cache,
            temp,
            downloads,
            roots: Mutex::new(roots),
            session_roots: Mutex::new(Vec::new()),
        })
    }

    pub fn check(&self, path: impl AsRef<Path>) -> Result<PathBuf> {
        let resolved = resolve(path.as_ref())?;
        if resolved.starts_with(&self.private) {
            return Err(denied());
        }
        let roots = self.roots.lock().unwrap();
        let session_roots = self.session_roots.lock().unwrap();
        if roots
            .iter()
            .chain(session_roots.iter())
            .any(|root| resolved.starts_with(root))
        {
            Ok(resolved)
        } else {
            Err(denied())
        }
    }

    pub fn mutable(&self, path: impl AsRef<Path>) -> Result<PathBuf> {
        let path = self.check(path)?;
        let is_root = self.roots.lock().unwrap().contains(&path)
            || self.session_roots.lock().unwrap().contains(&path);
        if self.private.starts_with(&path) || is_root {
            return Err(denied());
        }
        Ok(path)
    }

    /// CLI 会话级授权：同一套 canonical 校验，但只加入内存 roots，
    /// 不写 directory-grants.json，进程结束自动收回。
    pub fn grant_session(&self, path: &Path) -> Result<PathBuf> {
        let path = resolve(path)?;
        if !path.is_dir() || path.starts_with(&self.private) {
            return Err(denied());
        }
        let roots = self.roots.lock().unwrap();
        let mut session_roots = self.session_roots.lock().unwrap();
        if !roots.contains(&path) && !session_roots.contains(&path) {
            session_roots.push(path.clone());
        }
        Ok(path)
    }

    pub fn grant(&self, path: &Path) -> Result<PathBuf> {
        let path = resolve(path)?;
        if !path.is_dir() || path.starts_with(&self.private) {
            return Err(denied());
        }
        let mut roots = self.roots.lock().unwrap();
        if !roots.contains(&path) {
            let mut next = roots.clone();
            next.push(path.clone());
            super::atomic::write(
                &self.private.join("directory-grants.json"),
                &serde_json::to_vec(&next)?,
            )?;
            *roots = next;
        }
        Ok(path)
    }

    pub fn child(&self, cwd: &str, filename: &str) -> Result<PathBuf> {
        if filename.is_empty()
            || filename == "."
            || filename == ".."
            || !filename
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
        {
            return Err(NativeError::new("INVALID_FILENAME", "内部文件名不合法"));
        }
        self.mutable(self.check(cwd)?.join(filename))
    }
}

pub fn restrict(path: &Path, directory: bool) -> Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(
            path,
            fs::Permissions::from_mode(if directory { 0o700 } else { 0o600 }),
        )?;
    }
    #[cfg(windows)]
    let _ = (path, directory); // 使用系统目录/用户所选目录的继承 ACL。
    Ok(())
}
