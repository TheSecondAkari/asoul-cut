//! IPC 直接使用共享错误形状，避免 GUI 与 CLI 各自分类业务失败。
pub use asoul_cut_core::error::{NativeError, Result};
