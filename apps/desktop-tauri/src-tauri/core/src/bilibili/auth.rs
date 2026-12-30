//! 扫码与凭据恢复唯一业务入口；适配层只能收到用户摘要和扫码状态。
use super::{wait, Bilibili};
use crate::{
    credentials,
    error::{NativeError, Result},
    http::Http,
    jobs::Job,
};
use serde::Serialize;
use std::{collections::BTreeMap, time::Duration};

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct User {
    pub id: u64,
    pub name: String,
    pub avatar_url: String,
    pub is_vip: bool,
}
pub(super) struct Session {
    pub cookie: String,
    pub user: User,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoginProgress {
    pub status: &'static str,
    pub qr_url: Option<String>,
    pub user: Option<User>,
    pub message: &'static str,
    pub expires_in_seconds: u64,
    pub requires_human: bool,
}
fn schema() -> NativeError {
    NativeError::new("API_SCHEMA", "登录接口数据格式发生变化")
}
/// 扫码成功后的跳转域名：主站与游戏通行证（biligame）都可能出现。
fn trusted_host(host: &str) -> bool {
    ["bilibili.com", "biligame.com"]
        .iter()
        .any(|domain| host == *domain || host.ends_with(&format!(".{domain}")))
}
fn cookies(headers: &str, redirect: &str) -> Result<String> {
    const ALLOWED: &[&str] = &[
        "SESSDATA",
        "bili_jct",
        "DedeUserID",
        "DedeUserID__ckMd5",
        "sid",
    ];
    let mut values = BTreeMap::new();
    for line in headers.lines() {
        if let Some((header, value)) = line.split_once(':') {
            if header.eq_ignore_ascii_case("set-cookie") {
                if let Some((name, value)) =
                    value.trim().split(';').next().unwrap_or("").split_once('=')
                {
                    if ALLOWED.contains(&name) {
                        values.insert(name.to_owned(), value.to_owned());
                    }
                }
            }
        }
    }
    // 跳转 URL 只是补充来源：不可信域名直接忽略，不据此判定接口异常。
    if !redirect.is_empty() {
        if let Ok(url) = url::Url::parse(redirect) {
            let trusted = url.scheme() == "https" && url.host_str().is_some_and(trusted_host);
            if trusted {
                // 保留值的 percent encoding，与 B 站 Cookie 格式及原插件一致。
                for pair in url.query().unwrap_or("").split('&') {
                    if let Some((name, value)) = pair.split_once('=') {
                        if ALLOWED.contains(&name) && !value.is_empty() {
                            values.insert(name.to_owned(), value.to_owned());
                        }
                    }
                }
            }
        }
    }
    if !["SESSDATA", "bili_jct"]
        .iter()
        .all(|name| values.get(*name).is_some_and(|v| !v.is_empty()))
    {
        return Err(NativeError::new(
            "INVALID_CREDENTIAL",
            "扫码成功但未取得完整登录凭据",
        ));
    }
    let cookie = values
        .into_iter()
        .map(|(k, v)| format!("{k}={v}"))
        .collect::<Vec<_>>()
        .join("; ");
    if cookie.contains(['\0', '\r', '\n']) || cookie.encode_utf16().count() * 2 > 2560 {
        return Err(schema());
    }
    Ok(cookie)
}
impl Bilibili {
    async fn verify_session(&self, http: &Http, job: &Job, cookie: String) -> Result<User> {
        let (data, _) = self
            .request(
                http,
                job,
                "https://api.bilibili.com/x/web-interface/nav".into(),
                "https://www.bilibili.com/",
                Some(cookie),
            )
            .await?;
        if data["isLogin"].as_bool() == Some(false) {
            return Err(NativeError::new("NOT_LOGGED_IN", "登录凭据已失效"));
        }
        if data["isLogin"].as_bool() != Some(true) {
            return Err(schema());
        }
        Ok(User {
            id: data["mid"]
                .as_u64()
                .filter(|id| *id > 0)
                .ok_or_else(schema)?,
            name: data["uname"].as_str().ok_or_else(schema)?.into(),
            avatar_url: data["face"].as_str().unwrap_or("").into(),
            is_vip: data["vipStatus"].as_u64() == Some(1)
                || data["vipType"].as_u64().unwrap_or(0) > 0,
        })
    }
    pub async fn restore_login(&self, http: &Http, job: &Job) -> Result<Option<User>> {
        let _operation = tokio::select! { biased;
            _ = job.cancelled() => return Err(NativeError::cancelled()),
            lock = self.auth_operation.lock() => lock,
        };
        job.check()?;
        let Some(cookie) = credentials::read_credential().await? else {
            *self.session.lock().await = None;
            return Ok(None);
        };
        match self.verify_session(http, job, cookie.clone()).await {
            Ok(user) => {
                job.check()?;
                *self.session.lock().await = Some(Session {
                    cookie,
                    user: user.clone(),
                });
                Ok(Some(user))
            }
            Err(error) if error.code == "NOT_LOGGED_IN" => {
                credentials::delete_credential().await?;
                *self.session.lock().await = None;
                Ok(None)
            }
            Err(error) => Err(error),
        }
    }
    pub async fn login_user(&self) -> Option<User> {
        self.session.lock().await.as_ref().map(|s| s.user.clone())
    }
    pub async fn logout(&self) -> Result<()> {
        let _operation = self.auth_operation.lock().await;
        // 离线也能退出；系统删除失败显式报错，不声称持久凭据已清除。
        *self.session.lock().await = None;
        credentials::delete_credential().await
    }
    pub async fn login_qr(
        &self,
        http: &Http,
        job: &Job,
        on_progress: impl Fn(LoginProgress) + Send + Sync,
    ) -> Result<User> {
        let _operation = tokio::select! { biased;
            _ = job.cancelled() => return Err(NativeError::cancelled()),
            lock = self.auth_operation.lock() => lock,
        };
        let (data, _) = self
            .request(
                http,
                job,
                "https://passport.bilibili.com/x/passport-login/web/qrcode/generate".into(),
                "https://www.bilibili.com/",
                None,
            )
            .await?;
        let qr_url = data["url"].as_str().ok_or_else(schema)?.to_owned();
        let parsed = url::Url::parse(&qr_url).map_err(|_| schema())?;
        // 扫码落地页由 passport 迁到 account-h5，只约束 https 与 bilibili 域，拒绝其他站点。
        let trusted = parsed
            .host_str()
            .is_some_and(|h| h == "bilibili.com" || h.ends_with(".bilibili.com"));
        if parsed.scheme() != "https" || !trusted {
            return Err(schema());
        }
        let key = data["qrcode_key"]
            .as_str()
            .filter(|k| k.len() == 32 && k.bytes().all(|b| b.is_ascii_hexdigit()))
            .ok_or_else(schema)?;
        on_progress(LoginProgress {
            status: "waiting",
            qr_url: Some(qr_url.clone()),
            user: None,
            message: "等待扫码",
            expires_in_seconds: 180,
            requires_human: true,
        });
        let expires = tokio::time::Instant::now() + Duration::from_secs(180);
        loop {
            wait(job, Duration::from_secs(2)).await?;
            let remaining = expires
                .saturating_duration_since(tokio::time::Instant::now())
                .as_secs();
            if remaining == 0 {
                break;
            }
            let (data, response) = self.request(http, job, format!("https://passport.bilibili.com/x/passport-login/web/qrcode/poll?qrcode_key={key}"), "https://www.bilibili.com/", None).await?;
            match data["code"].as_i64().ok_or_else(schema)? {
                86101 => {}
                86090 => on_progress(LoginProgress {
                    status: "scanned",
                    qr_url: Some(qr_url.clone()),
                    user: None,
                    message: "已扫码，请在手机确认",
                    expires_in_seconds: remaining,
                    requires_human: true,
                }),
                86038 => break,
                0 => {
                    let cookie = cookies(
                        &response.response_headers,
                        data["url"].as_str().unwrap_or(""),
                    )?;
                    let user = self.verify_session(http, job, cookie.clone()).await?;
                    job.check()?;
                    // 不 select-drop 系统库写任务；返回前等到写入结束。
                    credentials::write_credential(cookie.clone()).await?;
                    *self.session.lock().await = Some(Session {
                        cookie,
                        user: user.clone(),
                    });
                    on_progress(LoginProgress {
                        status: "success",
                        qr_url: None,
                        user: Some(user.clone()),
                        message: "登录成功",
                        expires_in_seconds: 0,
                        requires_human: false,
                    });
                    return Ok(user);
                }
                code => {
                    return Err(NativeError::new(
                        "LOGIN_FAILED",
                        format!("登录失败（{code}）"),
                    ))
                }
            }
        }
        on_progress(LoginProgress {
            status: "expired",
            qr_url: None,
            user: None,
            message: "二维码已过期，请重新获取",
            expires_in_seconds: 0,
            requires_human: true,
        });
        Err(NativeError::new("QR_EXPIRED", "二维码已过期，请重新获取"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cookies_remain_encoded_and_reject_incomplete_or_untrusted() {
        assert_eq!(cookies("set-cookie: SESSDATA=abc%2Cxyz; Secure\r\nset-cookie: bili_jct=csrf; HttpOnly\r\nset-cookie: other=secret", "").unwrap(), "SESSDATA=abc%2Cxyz; bili_jct=csrf");
        assert!(cookies("set-cookie: SESSDATA=x", "").is_err());
        assert!(cookies("", "https://evil.test/?SESSDATA=x&bili_jct=y").is_err());
        assert_eq!(
            cookies("", "https://www.bilibili.com/?SESSDATA=a%2Cb&bili_jct=x").unwrap(),
            "SESSDATA=a%2Cb; bili_jct=x"
        );
        // 游戏通行证账号的扫码跳转落在 biligame 域，仍需取到同一份凭据。
        assert_eq!(
            cookies(
                "",
                "https://passport.biligame.com/?ticket=1&SESSDATA=a&bili_jct=x"
            )
            .unwrap(),
            "SESSDATA=a; bili_jct=x"
        );
    }
}
