//! Platform locations and trusted packaged tools; no GUI initialization.
use asoul_cut_core::{
    error::{NativeError, Result},
    files::paths::{self, Paths},
    media::tools::ToolEnvironment,
    storage,
};
use serde_json::{json, Value};
use std::{
    path::{Component, Path, PathBuf},
    sync::Arc,
};
const ID: &str = "com.asoulcut.desktop.tauri";
pub struct Environment {
    pub paths: Arc<Paths>,
    pub settings: Value,
    pub tools: ToolEnvironment,
    pub app_root: PathBuf,
}
/// 只含系统目录与随包工具；不读设置、不校验声明。
pub struct Locations {
    pub paths: Arc<Paths>,
    pub tools: ToolEnvironment,
    pub app_root: PathBuf,
}
pub fn absolute(path: &str) -> Result<PathBuf> {
    let path = Path::new(path);
    let path = if path.is_absolute() {
        path.to_owned()
    } else {
        std::env::current_dir()?.join(path)
    };
    let mut clean = PathBuf::new();
    for part in path.components() {
        match part {
            Component::ParentDir => {
                if !clean.pop() {
                    return Err(NativeError::new("INVALID_ARGUMENT", "路径越过根目录"));
                }
            }
            Component::CurDir => {}
            other => clean.push(other),
        }
    }
    paths::resolve(&clean)
}
/// Grant the nearest existing parent only for explicit argv/recorded CLI paths.
pub fn grant(paths: &Paths, path: &Path) -> Result<()> {
    let mut parent = path
        .parent()
        .ok_or_else(|| NativeError::new("INVALID_ARGUMENT", "路径没有父目录"))?;
    while !parent.is_dir() {
        parent = parent
            .parent()
            .ok_or_else(|| NativeError::new("INVALID_ARGUMENT", "找不到已有路径祖先"))?;
    }
    paths.grant_session(parent)?;
    paths.check(path)?;
    Ok(())
}
impl Environment {
    /// 定位系统目录与随包工具；诊断导出等纯本地命令无需声明与设置。
    pub fn locate() -> Result<Locations> {
        let missing = || NativeError::new("PATH_ERROR", "无法定位用户系统目录");
        let app_root = if cfg!(debug_assertions) {
            std::fs::canonicalize(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.."))?
        } else {
            let executable = std::env::current_exe()?;
            // macOS 通过 PATH 符号链接调用时，资源必须相对真实 .app 查找。
            #[cfg(target_os = "macos")]
            let executable = std::fs::canonicalize(executable)?;
            executable.parent().ok_or_else(missing)?.to_owned()
        };
        let paths = Arc::new(Paths::initialize(
            dirs::data_dir().ok_or_else(missing)?.join(ID),
            dirs::cache_dir().ok_or_else(missing)?.join(ID),
            dirs::download_dir().ok_or_else(missing)?,
            app_root.clone(),
        )?);
        let platform = if cfg!(windows) {
            "win32-x64"
        } else {
            "darwin-universal"
        };
        let manifest: Value = serde_json::from_str(include_str!("../../../ffmpeg-manifest.json"))?;
        let tools = ToolEnvironment {
            bundled_directory: if cfg!(debug_assertions) {
                PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                    .join("../../../../vendor/ffmpeg")
                    .join(platform)
            } else if cfg!(windows) {
                app_root.join("tools/ffmpeg")
            } else {
                app_root.join("../Resources/tools/ffmpeg")
            },
            bundled_sha256: if cfg!(debug_assertions) {
                manifest[platform][if cfg!(windows) {
                    "ffmpeg.exe"
                } else {
                    "ffmpeg"
                }]
                .as_str()
                .unwrap_or("")
                .into()
            } else {
                env!("ASOUL_FFMPEG_SHA256").into()
            },
            development_probe_sha256: cfg!(debug_assertions).then(|| {
                manifest[platform][if cfg!(windows) {
                    "ffprobe.exe"
                } else {
                    "ffprobe"
                }]
                .as_str()
                .unwrap_or("")
                .into()
            }),
            development_tools: cfg!(debug_assertions).then(|| app_root.join(".tmp/native-tools")),
        };
        Ok(Locations {
            paths,
            tools,
            app_root,
        })
    }
    pub fn load(accept: bool) -> Result<Self> {
        let Locations {
            paths,
            tools,
            app_root,
        } = Self::locate()?;
        let mut settings: Value = storage::read_stored_data("desktop-settings-v2".into(), &paths)?
            .and_then(|v| serde_json::from_str(&v).ok())
            .filter(Value::is_object)
            .unwrap_or_else(|| json!({}));
        if settings["disclaimerAccepted"] != true {
            if !accept {
                return Err(NativeError::new("DISCLAIMER_REQUIRED", "首次使用需确认软件声明。请先阅读 GUI 软件声明，或运行相同命令追加 --accept-disclaimer（表示确认全部声明并保存）；不会自动接受。"));
            }
            settings["disclaimerAccepted"] = json!(true);
            storage::write_stored_data("desktop-settings-v2".into(), settings.to_string(), &paths)?;
        }
        Ok(Self {
            paths,
            settings,
            tools,
            app_root,
        })
    }
    pub fn output_directory(&self) -> Result<PathBuf> {
        if let Some(path) = self.settings["defaultDownloadDirectory"]
            .as_str()
            .filter(|s| !s.trim().is_empty())
        {
            let path = absolute(path)?;
            self.paths.check(&path)?;
            Ok(path)
        } else {
            Ok(self.paths.downloads.clone())
        }
    }
    /// CLI 工作区：与 GUI 共享默认目录与便携探测，再隔离到 `cli` 子目录。
    pub fn workspace(&self) -> Result<PathBuf> {
        let custom = self.settings["temporaryDirectory"]
            .as_str()
            .filter(|s| !s.trim().is_empty())
            .map(absolute)
            .transpose()?;
        let root = asoul_cut_core::tasks::workspace::root(
            &self.paths,
            &self.app_root,
            custom.as_deref().and_then(|p| p.to_str()),
        )?;
        let root = root.join("cli");
        std::fs::create_dir_all(&root)?;
        paths::restrict(&root, true)?;
        paths::resolve(&root)
    }
    /// 设置项 `exportCompanions.subtitle.language`，非法值回退 `auto`（与 GUI 归一化一致）。
    pub fn subtitle_preference(&self) -> String {
        match self.settings["exportCompanions"]["subtitle"]["language"].as_str() {
            Some(value) if matches!(value, "auto" | "zh" | "en" | "ja" | "original") => {
                value.into()
            }
            _ => "auto".into(),
        }
    }
}
