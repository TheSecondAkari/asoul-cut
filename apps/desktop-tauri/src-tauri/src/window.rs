//! 窗口模式、持久化与 ready-show。Win32 命中细节集中在 windows_frame。
use std::sync::OnceLock;
use tauri::WebviewWindow;
use tauri_plugin_window_state::{StateFlags, WindowExt};

pub const STATE_FLAGS: StateFlags = StateFlags::SIZE
    .union(StateFlags::POSITION)
    .union(StateFlags::MAXIMIZED)
    .union(StateFlags::FULLSCREEN);

static FRAME: OnceLock<&'static str> = OnceLock::new();

pub fn frame() -> &'static str {
    FRAME.get().copied().unwrap_or("native")
}

#[cfg(windows)]
fn decide_frame() -> &'static str {
    if std::env::var_os("ASOUL_TAURI_NATIVE_FRAME").is_some() {
        "native"
    } else if std::env::var_os("ASOUL_TAURI_FORCE_COMPAT").is_some() {
        "compat"
    } else if crate::windows_frame::runtime_supports_nc_regions() {
        "custom"
    } else {
        "compat"
    }
}

pub fn initialize(window: &WebviewWindow) -> Result<(), Box<dyn std::error::Error>> {
    // 在隐藏状态下决定装饰；恢复用户状态不能覆盖帧模式或提前显示窗口。
    #[cfg(windows)]
    {
        let mode = decide_frame();
        let _ = FRAME.set(mode);
        match mode {
            "native" => window.set_decorations(true)?,
            "custom" => crate::windows_frame::install(window)?,
            _ => {}
        }
    }
    #[cfg(not(windows))]
    {
        let _ = FRAME.set("native");
        window.set_decorations(true)?;
    }
    window.restore_state(STATE_FLAGS)?;
    Ok(())
}

#[tauri::command]
pub fn set_modal_open(open: bool) {
    #[cfg(windows)]
    if frame() == "custom" {
        crate::windows_frame::set_modal_open(open);
    }
    #[cfg(not(windows))]
    let _ = open;
}

/// 未文档化的 `SetWindowCompositionAttribute` 封装：Win10/11 通用的 Acrylic。
/// DWM 的 `DWMSBT_TRANSIENTWINDOW` 浓度不可调、失焦还会退化成不透明，
/// 因此跟随桌面优先走这条带着色浓度的路径；不可用时再回退 DWM。
#[cfg(windows)]
mod accent {
    use std::sync::OnceLock;
    use windows::core::{s, w};
    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::LibraryLoader::{GetModuleHandleW, GetProcAddress};

    const WCA_ACCENT_POLICY: i32 = 19;
    const ACCENT_DISABLED: i32 = 0;
    const ACCENT_ENABLE_ACRYLICBLURBEHIND: i32 = 4;

    #[repr(C)]
    struct AccentPolicy {
        state: i32,
        flags: i32,
        gradient_color: u32,
        animation_id: i32,
    }

    #[repr(C)]
    struct WindowCompositionAttributeData {
        attribute: i32,
        data: *mut core::ffi::c_void,
        size: usize,
    }

    type SetWindowCompositionAttributeFn =
        unsafe extern "system" fn(HWND, *mut WindowCompositionAttributeData) -> i32;

    /// user32.lib 不导出这个未文档化符号，静态链接会 LNK2019，只能运行时取地址。
    fn resolve() -> Option<SetWindowCompositionAttributeFn> {
        static RESOLVED: OnceLock<Option<SetWindowCompositionAttributeFn>> = OnceLock::new();
        *RESOLVED.get_or_init(|| unsafe {
            let module = GetModuleHandleW(w!("user32.dll")).ok()?;
            let address = GetProcAddress(module, s!("SetWindowCompositionAttribute"))?;
            Some(std::mem::transmute::<
                unsafe extern "system" fn() -> isize,
                SetWindowCompositionAttributeFn,
            >(address))
        })
    }

    /// `color` 为 AABBGGRR；`None` 表示关闭。返回系统是否接受本次设置。
    pub fn apply(hwnd: HWND, color: Option<u32>) -> bool {
        let Some(set_accent) = resolve() else {
            return false;
        };
        let mut policy = AccentPolicy {
            state: match color {
                Some(_) => ACCENT_ENABLE_ACRYLICBLURBEHIND,
                None => ACCENT_DISABLED,
            },
            flags: 0,
            gradient_color: color.unwrap_or(0),
            animation_id: 0,
        };
        let mut data = WindowCompositionAttributeData {
            attribute: WCA_ACCENT_POLICY,
            data: (&mut policy as *mut AccentPolicy).cast(),
            size: std::mem::size_of::<AccentPolicy>(),
        };
        unsafe { set_accent(hwnd, &mut data) != 0 }
    }
}

/// 跟随桌面时的窗口背衬：`#rrggbb` 着色 + 0–255 浓度，透出并模糊窗口位置的壁纸。
/// 浓度为 0 时彻底关闭背衬，窗口完全透明（壁纸清晰、不做磨砂）。
/// 返回是否走通了可调浓度的 Acrylic；回退或清除时返回 false，前端不阻塞主题切换。
#[tauri::command]
pub fn set_window_backdrop(
    window: WebviewWindow,
    backdrop: String,
    tint: String,
    alpha: u32,
) -> tauri::Result<bool> {
    #[cfg(windows)]
    {
        use windows::Win32::Graphics::Dwm::{
            DwmExtendFrameIntoClientArea, DwmSetWindowAttribute, DWMSBT_NONE,
            DWMSBT_TRANSIENTWINDOW, DWMWA_SYSTEMBACKDROP_TYPE, DWM_SYSTEMBACKDROP_TYPE,
        };
        use windows::Win32::UI::Controls::MARGINS;
        let hwnd = window.hwnd()?;
        // Acrylic 即使着色浓度为 0 也自带模糊与系统底纹，要“真正透明”必须整体关闭。
        let acrylic = backdrop == "acrylic" && alpha > 0;
        // 先清掉上一轮可能残留的 DWM 材质，避免两套背衬叠加。
        let none: DWM_SYSTEMBACKDROP_TYPE = DWMSBT_NONE;
        let _ = unsafe {
            DwmSetWindowAttribute(
                hwnd,
                DWMWA_SYSTEMBACKDROP_TYPE,
                (&none as *const DWM_SYSTEMBACKDROP_TYPE).cast(),
                std::mem::size_of::<DWM_SYSTEMBACKDROP_TYPE>() as u32,
            )
        };
        if !acrylic {
            accent::apply(hwnd, None);
            let _ = unsafe { DwmExtendFrameIntoClientArea(hwnd, &MARGINS::default()) };
            return Ok(false);
        }
        // 自绘标题栏窗口没有原生边框：用 -1 边距把玻璃背衬扩展到整个客户区。
        let expanded = MARGINS {
            cxLeftWidth: -1,
            cxRightWidth: -1,
            cyTopHeight: -1,
            cyBottomHeight: -1,
        };
        let _ = unsafe { DwmExtendFrameIntoClientArea(hwnd, &expanded) };
        let (r, g, b) = parse_hex(&tint);
        let argb = ((alpha.min(255)) << 24) | ((b as u32) << 16) | ((g as u32) << 8) | r as u32;
        if accent::apply(hwnd, Some(argb)) {
            return Ok(true);
        }
        // 旧接口不可用（极少数系统策略禁用了它）：退回 DWM 系统材质保底。
        let transient: DWM_SYSTEMBACKDROP_TYPE = DWMSBT_TRANSIENTWINDOW;
        let applied = unsafe {
            DwmSetWindowAttribute(
                hwnd,
                DWMWA_SYSTEMBACKDROP_TYPE,
                (&transient as *const DWM_SYSTEMBACKDROP_TYPE).cast(),
                std::mem::size_of::<DWM_SYSTEMBACKDROP_TYPE>() as u32,
            )
        };
        Ok(applied.is_ok())
    }
    #[cfg(not(windows))]
    {
        let _ = (window, backdrop, tint, alpha);
        Ok(false)
    }
}

/// `#rrggbb` → (r, g, b)；非法输入按白色处理，避免整窗背衬发黑。
#[cfg(windows)]
fn parse_hex(tint: &str) -> (u8, u8, u8) {
    let hex = tint
        .strip_prefix('#')
        .filter(|value| value.len() == 6)
        .and_then(|value| u32::from_str_radix(value, 16).ok())
        .unwrap_or(0xffffff);
    (
        ((hex >> 16) & 0xff) as u8,
        ((hex >> 8) & 0xff) as u8,
        (hex & 0xff) as u8,
    )
}

#[tauri::command]
pub fn is_titlebar_native_ready() -> bool {
    // custom 模式以外的平台/帧不需要原生标题栏切换，前端据此直接走固定路径。
    #[cfg(windows)]
    {
        frame() == "custom" && crate::windows_frame::is_native_ready()
    }
    #[cfg(not(windows))]
    {
        true
    }
}

#[tauri::command]
pub fn window_ready(window: WebviewWindow) -> tauri::Result<()> {
    // 页面已渲染、浏览器宿主窗口此时大概率已创建：显示前再扫一次，
    // 尽量让窗口首次出现时原生标题栏就已接管，消除启动死区。
    #[cfg(windows)]
    if frame() == "custom" {
        crate::windows_frame::refresh_webview_attachments();
    }
    if !window.is_visible()? {
        window.show()?;
    }
    Ok(())
}
