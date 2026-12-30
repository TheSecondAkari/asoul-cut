//! Cookie 只进入系统凭据库。固定独立 service/target；不接收前端自定义键、不使用命令行。
use crate::error::{NativeError, Result};

const SERVICE: &str = "com.asoulcut.desktop.tauri:bilibili";
const ACCOUNT: &str = "bilibili";

fn entry() -> Result<keyring::Entry> {
    #[cfg(windows)]
    {
        keyring::Entry::new_with_target(SERVICE, SERVICE, ACCOUNT).map_err(map_error)
    }
    #[cfg(not(windows))]
    {
        keyring::Entry::new(SERVICE, ACCOUNT).map_err(map_error)
    }
}
fn map_error(error: keyring::Error) -> NativeError {
    // 不把系统错误中的潜在凭据细节回传给界面/日志。
    let message = match error {
        keyring::Error::NoStorageAccess(_) => "无法访问系统凭据库，请检查系统授权",
        _ => "系统凭据操作失败",
    };
    NativeError::new("CREDENTIAL_ERROR", message)
}
fn validate(value: &str) -> Result<()> {
    if value.is_empty()
        || value.contains(['\0', '\r', '\n'])
        || value.encode_utf16().count() * 2 > 2560
    {
        return Err(NativeError::new(
            "INVALID_CREDENTIAL",
            "凭据包含非法字符或超过长度限制",
        ));
    }
    Ok(())
}
pub async fn read_credential() -> Result<Option<String>> {
    tokio::task::spawn_blocking(|| match entry()?.get_password() {
        Ok(value) => {
            validate(&value)?;
            Ok(Some(value))
        }
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(error) => Err(map_error(error)),
    })
    .await
    .map_err(|_| NativeError::new("CREDENTIAL_ERROR", "凭据任务失败"))?
}
pub async fn write_credential(credential: String) -> Result<()> {
    validate(&credential)?;
    tokio::task::spawn_blocking(move || entry()?.set_password(&credential).map_err(map_error))
        .await
        .map_err(|_| NativeError::new("CREDENTIAL_ERROR", "凭据任务失败"))?
}
pub async fn delete_credential() -> Result<()> {
    tokio::task::spawn_blocking(|| match entry()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(error) => Err(map_error(error)),
    })
    .await
    .map_err(|_| NativeError::new("CREDENTIAL_ERROR", "凭据任务失败"))?
}
