use std::sync::atomic::{AtomicBool, AtomicI32, AtomicU32, AtomicU8, Ordering};
use std::sync::OnceLock;

use tauri::{Emitter, WebviewWindow};
use windows::core::BOOL;
use windows::Win32::{
    Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM},
    UI::{
        Controls::{NMHDR, TTN_SHOW},
        HiDpi::GetDpiForWindow,
        Input::KeyboardAndMouse::{
            GetDoubleClickTime, TrackMouseEvent, TME_LEAVE, TME_NONCLIENT, TRACKMOUSEEVENT,
        },
        Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass},
        WindowsAndMessaging::{
            EnumChildWindows, GetClassNameW, GetMessageTime, GetSystemMetrics, GetWindowRect,
            IsZoomed, KillTimer, PostMessageW, SetTimer, ShowWindow, HTCAPTION, HTCLIENT, HTCLOSE,
            HTMAXBUTTON, HTMINBUTTON, SC_MAXIMIZE, SC_MINIMIZE, SC_RESTORE, SM_CXDOUBLECLK,
            SM_CYDOUBLECLK, SW_HIDE, WM_CLOSE, WM_NCDESTROY, WM_NCHITTEST, WM_NCLBUTTONDBLCLK,
            WM_NCLBUTTONDOWN, WM_NCLBUTTONUP, WM_NCMOUSELEAVE, WM_NOTIFY, WM_SYSCOMMAND, WM_TIMER,
        },
    },
};

const SUBCLASS_ID: usize = 0x4153_4f55;
const WEBVIEW_SUBCLASS_ID: usize = 0x4153_4f56;
const WEBVIEW_SCAN_TIMER_ID: usize = 0x4153_0001;
// 浏览器宿主窗口是异步长出来的，扫描分三阶段：
// 1) 前 5s 每 100ms 快速扫描（覆盖绝大多数冷启动）；
// 2) 之后降为 1s 一次直到约 65s（极端负载/杀软拖慢）；
// 3) 确认挂接后再以 500ms 补扫 4s，接住晚创建的 Chrome_* 窗口。
// 即使最终超时，前端会一直保留 JS 窗口 API 兜底，不会出现窗口无法操作。
const SCAN_FAST_INTERVAL_MS: u32 = 100;
const SCAN_FAST_TICKS: u32 = 50;
const SCAN_SLOW_INTERVAL_MS: u32 = 1000;
const SCAN_SLOW_TICKS: u32 = 60;
const SCAN_POST_INTERVAL_MS: u32 = 500;
const SCAN_POST_TICKS: u32 = 8;
const TITLEBAR_HEIGHT_DIP: i32 = 40;
const WINDOW_BUTTON_WIDTH_DIP: i32 = 46;

static MODAL_OPEN: AtomicBool = AtomicBool::new(false);
static WEBVIEW_SCAN_TICKS: AtomicU32 = AtomicU32::new(0);
/// Scan phase: 0 = fast, 1 = slow, 2 = post-ready catch-up, 3 = finished.
static WEBVIEW_SCAN_PHASE: AtomicU8 = AtomicU8::new(0);
/// Whether the native-ready event has already been emitted (one-shot).
static NATIVE_READY_EMITTED: AtomicBool = AtomicBool::new(false);
static LAST_CAPTION_CLICK_TICK: AtomicI32 = AtomicI32::new(i32::MIN);
static LAST_CAPTION_CLICK_X: AtomicI32 = AtomicI32::new(0);
static LAST_CAPTION_CLICK_Y: AtomicI32 = AtomicI32::new(0);
/// Hit code of the caption button currently reported as hovered (0 = none).
static HOVERED_BUTTON: AtomicI32 = AtomicI32::new(0);
/// Whether TrackMouseEvent is armed for the current hover session.
static HOVER_TRACKING: AtomicBool = AtomicBool::new(false);
/// Window handle used to push caption hover events back to the webview.
static WEBVIEW_WINDOW: OnceLock<WebviewWindow> = OnceLock::new();

const HOVER_EVENT: &str = "titlebar:hover";
/// Emitted once after the subclass is attached to a Chrome_* host window.
/// The frontend keeps JS-API caption controls until this arrives, so the
/// window is always operable even if native attachment never completes.
const NATIVE_READY_EVENT: &str = "titlebar:native-ready";

pub fn set_modal_open(open: bool) {
    MODAL_OPEN.store(open, Ordering::Relaxed);
    // The CSS app-region is intentionally NOT toggled while a dialog is
    // open: switching it forced Chromium to tear down and rebuild the
    // caption host window on every open/close. With the flag set, our
    // hit test returns HTCLIENT for the whole strip, which only
    // deactivates the caption buttons. The runtime's own region handler
    // (called via DefSubclassProc) still answers HTCAPTION, so the
    // window remains draggable while a dialog is shown — harmless and
    // matches common desktop behavior.
}

/// Minimum WebView2 Runtime that supports the Non-Client Region API
/// (`ICoreWebView2Settings9::IsNonClientRegionSupportEnabled`, GA with SDK
/// 1.0.2420.47, requires Runtime 123.0.2420.47+). The whole CSS
/// `app-region` -> native hit-test fallback depends on it.
const MIN_NONCLIENT_RUNTIME: (u32, u32, u32, u32) = (123, 0, 2420, 47);

/// Reports whether the installed WebView2 Runtime supports CSS app-region
/// non-client regions. Queried synchronously before the window is shown; on
/// any error (runtime missing/too old) the caller must fall back to the
/// standard `data-tauri-drag-region` title bar instead of installing this
/// module's subclass machinery.
pub fn runtime_supports_nc_regions() -> bool {
    let Ok(version) = wry::webview_version() else {
        return false;
    };

    parse_runtime_version(&version)
        .map(|parts| parts >= MIN_NONCLIENT_RUNTIME)
        .unwrap_or(false)
}

fn parse_runtime_version(version: &str) -> Option<(u32, u32, u32, u32)> {
    let mut numbers = version.split('.').filter_map(|part| {
        // Runtime strings can carry a trailing suffix; take the digits.
        let digits: String = part.chars().take_while(|c| c.is_ascii_digit()).collect();
        digits.parse::<u32>().ok()
    });

    match (
        numbers.next(),
        numbers.next(),
        numbers.next(),
        numbers.next(),
    ) {
        (Some(a), Some(b), Some(c), Some(d)) => Some((a, b, c, d)),
        _ => None,
    }
}

/// tao 窗口类没有注册 CS_DBLCLKS，系统永远不会产生 WM_NCLBUTTONDBLCLK。
/// 这里按系统双击时间与双击矩形自行判定标题栏双击；命中第二次按下时
/// 直接向顶层窗口投递 SC_MAXIMIZE / SC_RESTORE，交由 DefWindowProc 执行。
/// 返回 true 表示已作为双击消费，本次按下不应再进入拖拽流程。
///
/// 只能在 WebView 子窗口 subclass 中调用：命中标题栏的非客户区消息都
/// 经由该 subclass 转发给顶层窗口，若顶层再判一次会把同一次点击计两遍。
unsafe fn handle_caption_press(top: HWND, lparam: LPARAM) -> bool {
    let now = GetMessageTime();
    let screen_x = (lparam.0 & 0xffff) as u16 as i16 as i32;
    let screen_y = ((lparam.0 >> 16) & 0xffff) as u16 as i16 as i32;

    let last_tick = LAST_CAPTION_CLICK_TICK.load(Ordering::Relaxed);
    let last_x = LAST_CAPTION_CLICK_X.load(Ordering::Relaxed);
    let last_y = LAST_CAPTION_CLICK_Y.load(Ordering::Relaxed);

    LAST_CAPTION_CLICK_TICK.store(now, Ordering::Relaxed);
    LAST_CAPTION_CLICK_X.store(screen_x, Ordering::Relaxed);
    LAST_CAPTION_CLICK_Y.store(screen_y, Ordering::Relaxed);

    let elapsed = (now as u32).wrapping_sub(last_tick as u32) as i32;
    let is_double = last_tick != i32::MIN
        && elapsed >= 0
        && elapsed <= GetDoubleClickTime() as i32
        && (screen_x - last_x).abs() <= GetSystemMetrics(SM_CXDOUBLECLK)
        && (screen_y - last_y).abs() <= GetSystemMetrics(SM_CYDOUBLECLK);

    if is_double {
        LAST_CAPTION_CLICK_TICK.store(i32::MIN, Ordering::Relaxed);
        let command = if IsZoomed(top).as_bool() {
            SC_RESTORE
        } else {
            SC_MAXIMIZE
        };
        let _ = PostMessageW(
            Some(top),
            WM_SYSCOMMAND,
            WPARAM(command as usize),
            LPARAM(0),
        );
        true
    } else {
        false
    }
}

/// Maps a native hit code to the frontend button identifier.
fn hover_button_name(hit: u32) -> Option<&'static str> {
    match hit {
        HTMINBUTTON => Some("minimize"),
        HTMAXBUTTON => Some("maximize"),
        HTCLOSE => Some("close"),
        _ => None,
    }
}

/// Pushes caption-button hover changes to the webview. CSS :hover never fires
/// inside an app-region drag area (the browser receives no mouse events), so
/// the highlight state has to be driven from the native hit test.
unsafe fn update_hover(hit: u32) {
    let code = hit as i32;
    if HOVERED_BUTTON.swap(code, Ordering::Relaxed) == code {
        return;
    }

    if let Some(window) = WEBVIEW_WINDOW.get() {
        let payload = hover_button_name(hit).unwrap_or("");
        let _ = window.emit(HOVER_EVENT, payload);
    }
}

/// Arms non-client leave tracking; the system posts WM_NCMOUSELEAVE once the
/// cursor leaves the title bar strip.
unsafe fn arm_hover_tracking(hwnd: HWND) {
    if HOVER_TRACKING.swap(true, Ordering::Relaxed) {
        return;
    }

    let mut event = TRACKMOUSEEVENT {
        cbSize: size_of::<TRACKMOUSEEVENT>() as u32,
        dwFlags: TME_NONCLIENT | TME_LEAVE,
        hwndTrack: hwnd,
        dwHoverTime: 0,
    };
    let _ = TrackMouseEvent(&mut event);
}

pub fn install(window: &WebviewWindow) -> Result<(), Box<dyn std::error::Error>> {
    let hwnd = window.hwnd()?;

    unsafe {
        let _ = WEBVIEW_WINDOW.set(window.clone());

        SetWindowSubclass(hwnd, Some(window_subclass_proc), SUBCLASS_ID, 0).ok()?;

        // WebView2 browser windows are created asynchronously and cover the
        // whole client area; they swallow WM_NCHITTEST before it reaches the
        // top-level window. Scan the HWND tree now and again on a timer.
        if attach_webview_subclasses(hwnd) {
            mark_native_ready();
        }
        WEBVIEW_SCAN_TICKS.store(0, Ordering::Relaxed);
        WEBVIEW_SCAN_PHASE.store(0, Ordering::Relaxed);
        SetTimer(
            Some(hwnd),
            WEBVIEW_SCAN_TIMER_ID,
            SCAN_FAST_INTERVAL_MS,
            None,
        );
    }

    Ok(())
}

/// Reports whether the native caption subclass path is live. Queried by the
/// frontend on startup in case the ready event was emitted before listening.
pub fn is_native_ready() -> bool {
    NATIVE_READY_EMITTED.load(Ordering::Relaxed)
}

/// Re-scans the window tree immediately. Called right before the window is
/// shown: the page has rendered by then, so the Chrome_* host usually exists
/// and the ready event can be emitted before the first user click.
pub fn refresh_webview_attachments() {
    if let Some(window) = WEBVIEW_WINDOW.get() {
        if let Ok(hwnd) = window.hwnd() {
            unsafe {
                if attach_webview_subclasses(hwnd) {
                    mark_native_ready();
                }
            }
        }
    }
}

/// Emits the one-shot native-ready event to the frontend.
fn mark_native_ready() {
    if NATIVE_READY_EMITTED
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_ok()
    {
        if let Some(window) = WEBVIEW_WINDOW.get() {
            let _ = window.emit(NATIVE_READY_EVENT, ());
        }
    }
}

/// Drives the phased child-window scan. Returns false when scanning can stop.
unsafe fn pump_webview_scan(hwnd: HWND) -> bool {
    let saw_chrome = attach_webview_subclasses(hwnd);
    if saw_chrome {
        mark_native_ready();
    }
    let phase = WEBVIEW_SCAN_PHASE.load(Ordering::Relaxed);

    match phase {
        0 => {
            // Fast phase: keep scanning until a Chrome_* host is attached or
            // the phase budget runs out.
            if saw_chrome {
                WEBVIEW_SCAN_PHASE.store(2, Ordering::Relaxed);
                WEBVIEW_SCAN_TICKS.store(0, Ordering::Relaxed);
                let _ = SetTimer(
                    Some(hwnd),
                    WEBVIEW_SCAN_TIMER_ID,
                    SCAN_POST_INTERVAL_MS,
                    None,
                );
                true
            } else {
                let ticks = WEBVIEW_SCAN_TICKS.fetch_add(1, Ordering::Relaxed) + 1;
                if ticks >= SCAN_FAST_TICKS {
                    WEBVIEW_SCAN_PHASE.store(1, Ordering::Relaxed);
                    WEBVIEW_SCAN_TICKS.store(0, Ordering::Relaxed);
                    let _ = SetTimer(
                        Some(hwnd),
                        WEBVIEW_SCAN_TIMER_ID,
                        SCAN_SLOW_INTERVAL_MS,
                        None,
                    );
                }
                true
            }
        }
        1 => {
            // Slow phase: cold machines / AV scans may delay the host window.
            if saw_chrome {
                WEBVIEW_SCAN_PHASE.store(2, Ordering::Relaxed);
                WEBVIEW_SCAN_TICKS.store(0, Ordering::Relaxed);
                let _ = SetTimer(
                    Some(hwnd),
                    WEBVIEW_SCAN_TIMER_ID,
                    SCAN_POST_INTERVAL_MS,
                    None,
                );
                true
            } else {
                let ticks = WEBVIEW_SCAN_TICKS.fetch_add(1, Ordering::Relaxed) + 1;
                if ticks >= SCAN_SLOW_TICKS {
                    // Give up silently; the frontend JS fallback stays active.
                    WEBVIEW_SCAN_PHASE.store(3, Ordering::Relaxed);
                    false
                } else {
                    true
                }
            }
        }
        2 => {
            // Post-ready catch-up for late-created Chrome_* windows.
            let ticks = WEBVIEW_SCAN_TICKS.fetch_add(1, Ordering::Relaxed) + 1;
            if ticks >= SCAN_POST_TICKS {
                WEBVIEW_SCAN_PHASE.store(3, Ordering::Relaxed);
                false
            } else {
                true
            }
        }
        _ => false,
    }
}

/// Re-attach subclasses to the WebView2 child HWNDs; safe to call repeatedly.
/// Returns true when at least one Chrome_* browser host window was attached
/// on this pass (WRY_WEBVIEW alone only means the container exists).
unsafe fn attach_webview_subclasses(parent: HWND) -> bool {
    let mut context = AttachContext {
        parent,
        saw_chrome_host: false,
    };
    let _ = EnumChildWindows(
        Some(parent),
        Some(enum_webview_child_proc),
        LPARAM(&mut context as *mut AttachContext as isize),
    );
    context.saw_chrome_host
}

struct AttachContext {
    parent: HWND,
    saw_chrome_host: bool,
}

unsafe extern "system" fn enum_webview_child_proc(child: HWND, lparam: LPARAM) -> BOOL {
    let context = &mut *(lparam.0 as *mut AttachContext);
    if is_webview_window(child) {
        let attached = SetWindowSubclass(
            child,
            Some(webview_subclass_proc),
            WEBVIEW_SUBCLASS_ID,
            context.parent.0 as usize,
        )
        .as_bool();
        if attached && is_chrome_host_window(child) {
            context.saw_chrome_host = true;
        }
    }

    BOOL(1)
}

unsafe fn is_webview_window(hwnd: HWND) -> bool {
    class_name(hwnd)
        .map(|class| class == "WRY_WEBVIEW" || class.starts_with("Chrome_"))
        .unwrap_or(false)
}

/// The browser-process-adjacent Chrome_* host is the window whose subclass
/// actually owns the caption hit tests; WRY_WEBVIEW is just the container.
unsafe fn is_chrome_host_window(hwnd: HWND) -> bool {
    class_name(hwnd)
        .map(|class| class.starts_with("Chrome_"))
        .unwrap_or(false)
}

unsafe fn class_name(hwnd: HWND) -> Option<String> {
    let mut buffer = [0u16; 64];
    let len = GetClassNameW(hwnd, &mut buffer);
    if len <= 0 {
        return None;
    }
    Some(String::from_utf16_lossy(&buffer[..len as usize]))
}

unsafe extern "system" fn window_subclass_proc(
    hwnd: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    _subclass_id: usize,
    _reference_data: usize,
) -> LRESULT {
    if message == WM_NCHITTEST {
        // Let the default frame procedure answer first: on Windows 11 tauri's
        // resize-border window only owns the top edge, while the other three
        // edges and all eight corners are served by the native frame hit test
        // (invisible shadow margin). Only override plain client points so the
        // custom title bar strip gets caption/button codes.
        let default = DefSubclassProc(hwnd, message, wparam, lparam);
        if default.0 == HTCLIENT as isize {
            if let Some(hit_test) = hit_test(hwnd, lparam) {
                return LRESULT(hit_test as isize);
            }
        }
        return default;
    } else if message == WM_NOTIFY && lparam.0 != 0 {
        // Suppress the native "Minimize / Maximize / Close" tooltip bubbles
        // that the DWM caption controller shows on long hover.
        let header = &*(lparam.0 as *const NMHDR);
        if header.code == TTN_SHOW {
            let _ = ShowWindow(header.hwndFrom, SW_HIDE);
            return LRESULT(0);
        }
    } else if message == WM_TIMER && wparam.0 == WEBVIEW_SCAN_TIMER_ID {
        if !pump_webview_scan(hwnd) {
            let _ = KillTimer(Some(hwnd), WEBVIEW_SCAN_TIMER_ID);
        }
    } else if message == WM_NCDESTROY {
        let _ = KillTimer(Some(hwnd), WEBVIEW_SCAN_TIMER_ID);
        let _ = RemoveWindowSubclass(hwnd, Some(window_subclass_proc), SUBCLASS_ID);
    }

    DefSubclassProc(hwnd, message, wparam, lparam)
}

/// Subclass installed on every WRY/Chromium child HWND. WM_NCHITTEST results
/// for the custom title bar and resize borders are answered here because the
/// browser windows cover the whole client area and never let those messages
/// reach the top-level window. Non-client button messages are forwarded to the
/// top-level window so the default frame procedure drives moving, resizing,
/// double-click maximize and the Windows 11 Snap Layouts flyout.
unsafe extern "system" fn webview_subclass_proc(
    hwnd: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    _subclass_id: usize,
    reference_data: usize,
) -> LRESULT {
    let parent = HWND(reference_data as *mut core::ffi::c_void);

    if message == WM_NOTIFY && lparam.0 != 0 {
        let header = &*(lparam.0 as *const NMHDR);
        if header.code == TTN_SHOW {
            let _ = ShowWindow(header.hwndFrom, SW_HIDE);
            return LRESULT(0);
        }
    }

    match message {
        WM_NCHITTEST => {
            // WM_NCMOUSEMOVE is not delivered reliably while the pointer stays
            // inside a native caption button (the DWM caption-button controller
            // owns those points), so hover state is refreshed on every hit
            // test, which the OS runs continuously as the mouse moves.
            match non_client_hit(parent, lparam) {
                Some(hit @ (HTMINBUTTON | HTMAXBUTTON | HTCLOSE)) => {
                    update_hover(hit);
                    arm_hover_tracking(hwnd);
                    return LRESULT(hit as isize);
                }
                Some(hit) => {
                    update_hover(0);
                    return LRESULT(hit as isize);
                }
                None => {
                    update_hover(0);
                }
            }
        }
        WM_NCMOUSELEAVE => {
            HOVER_TRACKING.store(false, Ordering::Relaxed);
            update_hover(0);
        }
        WM_NCLBUTTONDOWN => {
            if let Some(hit) = non_client_hit(parent, lparam) {
                // Caption double-click must be detected here (single place) and
                // must not start a drag move loop.
                if hit == HTCAPTION && handle_caption_press(parent, lparam) {
                    return LRESULT(0);
                }
                // All three caption buttons are handled explicitly on UP. Do
                // not forward DOWN: the parent DefWindowProc then starts a
                // modal capture loop that races our synthetic messages across
                // HWNDs (minimize never fired, close was intermittent).
                if matches!(hit, HTMINBUTTON | HTMAXBUTTON | HTCLOSE) {
                    return LRESULT(0);
                }
                let _ = PostMessageW(Some(parent), message, WPARAM(hit as usize), lparam);
                return LRESULT(0);
            }
        }
        WM_NCLBUTTONUP => {
            if let Some(hit) = non_client_hit(parent, lparam) {
                match hit {
                    HTMINBUTTON => {
                        let _ = PostMessageW(
                            Some(parent),
                            WM_SYSCOMMAND,
                            WPARAM(SC_MINIMIZE as usize),
                            LPARAM(0),
                        );
                    }
                    HTMAXBUTTON => {
                        let command = if IsZoomed(parent).as_bool() {
                            SC_RESTORE
                        } else {
                            SC_MAXIMIZE
                        };
                        let _ = PostMessageW(
                            Some(parent),
                            WM_SYSCOMMAND,
                            WPARAM(command as usize),
                            LPARAM(0),
                        );
                    }
                    HTCLOSE => {
                        // WM_CLOSE runs Tauri's normal CloseRequested path.
                        let _ = PostMessageW(Some(parent), WM_CLOSE, WPARAM(0), LPARAM(0));
                    }
                    _ => {}
                }
                return LRESULT(0);
            }
        }
        // DBLCLK is forwarded as well in case the class gains CS_DBLCLKS.
        WM_NCLBUTTONDBLCLK => {
            if let Some(hit) = non_client_hit(parent, lparam) {
                let _ = PostMessageW(Some(parent), message, WPARAM(hit as usize), lparam);
                return LRESULT(0);
            }
        }
        WM_NCDESTROY => {
            let _ = RemoveWindowSubclass(hwnd, Some(webview_subclass_proc), WEBVIEW_SUBCLASS_ID);
        }
        _ => {}
    }

    DefSubclassProc(hwnd, message, wparam, lparam)
}

/// Runs the shared geometry check and only keeps non-client results; HTCLIENT
/// means the point belongs to normal web content and must not be intercepted.
unsafe fn non_client_hit(parent: HWND, lparam: LPARAM) -> Option<u32> {
    hit_test(parent, lparam).filter(|hit| *hit != HTCLIENT)
}

unsafe fn hit_test(hwnd: HWND, lparam: LPARAM) -> Option<u32> {
    let mut window_rect = RECT::default();
    if GetWindowRect(hwnd, &mut window_rect).is_err() {
        return None;
    }

    let screen_x = (lparam.0 & 0xffff) as u16 as i16 as i32;
    let screen_y = ((lparam.0 >> 16) & 0xffff) as u16 as i16 as i32;
    let x = screen_x - window_rect.left;
    let y = screen_y - window_rect.top;
    let width = window_rect.right - window_rect.left;
    let dpi = GetDpiForWindow(hwnd).max(96) as i32;
    let scale = |dip: i32| dip * dpi / 96;

    let titlebar_height = scale(TITLEBAR_HEIGHT_DIP);
    if y < 0 || y >= titlebar_height {
        return Some(HTCLIENT);
    }

    // Modal open: the strip reports client content from our subclass, so the
    // caption buttons cannot activate. Dragging still works — after our
    // HTCLIENT the runtime's own region handler answers HTCAPTION (see
    // set_modal_open for why we keep that behavior).
    if MODAL_OPEN.load(Ordering::Relaxed) {
        return Some(HTCLIENT);
    }

    // Geometry mirrored by .window-controls in styles.css (three 46 DIP
    // buttons: minimize | maximize | close). Returning the native codes lets
    // the OS drive hover states, click actions and, for HTMAXBUTTON, the
    // Windows 11 Snap Layouts flyout.
    let button_width = scale(WINDOW_BUTTON_WIDTH_DIP);
    if x >= width - button_width * 3 && x < width {
        let hit = if x < width - button_width * 2 {
            HTMINBUTTON
        } else if x < width - button_width {
            HTMAXBUTTON
        } else {
            HTCLOSE
        };
        return Some(hit);
    }

    if x >= 0 {
        return Some(HTCAPTION);
    }

    Some(HTCLIENT)
}
