//! 共享业务错误；适配层按 code 分类，不暴露 Cookie 或签名 URL。
use serde::Serialize;

#[derive(Debug, Serialize)]
pub struct NativeError {
    pub code: &'static str,
    pub message: String,
}
pub type Result<T> = std::result::Result<T, NativeError>;

impl NativeError {
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }
    pub fn cancelled() -> Self {
        Self::new("CANCELLED", "任务已暂停或取消")
    }
}
impl std::fmt::Display for NativeError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.code, self.message)
    }
}
impl std::error::Error for NativeError {}
impl From<std::io::Error> for NativeError {
    fn from(error: std::io::Error) -> Self {
        Self::new("IO_ERROR", error.to_string())
    }
}
impl From<serde_json::Error> for NativeError {
    fn from(error: serde_json::Error) -> Self {
        Self::new("INVALID_DATA", error.to_string())
    }
}
