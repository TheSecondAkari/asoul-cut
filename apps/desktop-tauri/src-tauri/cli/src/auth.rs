use crate::{
    args::Args,
    environment::{absolute, grant},
    output::Document,
    Context,
};
use asoul_cut_core::{
    error::{NativeError, Result},
    files::atomic,
};
use qrcode::{Color, QrCode};
use serde_json::json;
use std::path::Path;
fn qr(url: &str, path: &Path) -> Result<String> {
    let code = QrCode::new(url).map_err(|_| NativeError::new("QR_FAILED", "二维码生成失败"))?;
    let width = code.width();
    let size = (width + 8) * 8;
    let dark = |x: usize, y: usize| {
        x >= 4 && y >= 4 && x < width + 4 && y < width + 4 && code[(x - 4, y - 4)] == Color::Dark
    };
    let mut pixels = vec![255u8; size * size];
    for y in 0..size {
        for x in 0..size {
            if dark(x / 8, y / 8) {
                pixels[y * size + x] = 0;
            }
        }
    }
    let mut bytes = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut bytes, size as u32, size as u32);
        encoder.set_color(png::ColorType::Grayscale);
        encoder.set_depth(png::BitDepth::Eight);
        encoder
            .write_header()
            .and_then(|mut w| w.write_image_data(&pixels))
            .map_err(|_| NativeError::new("QR_FAILED", "二维码 PNG 编码失败"))?;
    }
    atomic::write(path, &bytes)?;
    let mut text = String::new();
    for y in (0..width + 8).step_by(2) {
        for x in 0..width + 8 {
            text.push(match (dark(x, y), dark(x, y + 1)) {
                (true, true) => '█',
                (true, false) => '▀',
                (false, true) => '▄',
                _ => ' ',
            });
        }
        text.push('\n');
    }
    Ok(text)
}
pub async fn run(a: &Args, c: &Context) -> Result<Document> {
    if a.sub == "logout" {
        c.bili.logout().await?;
        return Ok(Document::success(
            json!({"loggedIn":false,"user":null}),
            "已清除登录凭据。".into(),
        ));
    }
    if a.sub == "login" && a.flag("force") {
        c.out.event("login",json!({"status":"switching","message":"先退出当前账号，再扫码换号","requiresHuman":true,"qrFile":null,"expiresInSeconds":null}));
        c.bili.logout().await?;
    } else {
        let user = c.bili.restore_login(&c.http, &c.job).await?;
        if a.sub == "status" {
            return Ok(match user {
                Some(user) => Document::success(
                    json!({"loggedIn":true,"user":user}),
                    format!(
                        "已登录：{}{}",
                        user.name,
                        if user.is_vip { "（大会员）" } else { "" }
                    ),
                ),
                None => {
                    let mut d = Document::failure(&NativeError::new(
                        "NOT_LOGGED_IN",
                        "未登录，请运行 asoul-cut-cli auth login",
                    ));
                    d.value["loggedIn"] = json!(false);
                    d.value["user"] = json!(null);
                    d
                }
            });
        }
        if let Some(user) = user {
            return Ok(Document::success(
                json!({"loggedIn":true,"user":user}),
                format!("已登录：{}；换号请加 --force。", user.name),
            ));
        }
    }
    let qr_file = if let Some(path) = a.value("qr-file") {
        absolute(path)?
    } else {
        c.env
            .paths
            .temp
            .join(format!("login-{}.png", uuid::Uuid::new_v4()))
    };
    grant(&c.env.paths, &qr_file)?;
    let qr_failed = std::sync::atomic::AtomicBool::new(false);
    let result = c.bili.login_qr(&c.http,&c.job,|p| {
        if let Some(url) = p.qr_url.as_ref() {
            if p.status == "waiting" {
                match qr(url,&qr_file) {
                    Ok(text) => c.out.qr_text(&text),
                    Err(_) => {
                        c.out.warning("二维码 PNG 写入失败；请检查 --qr-file 的父目录权限或在 GUI 登录");
                        qr_failed.store(true, std::sync::atomic::Ordering::Relaxed);
                        c.jobs.cancel(&c.job_id);
                    }
                }
            }
        }
        c.out.event("login",json!({"status":if p.status == "success" {"confirmed"} else {p.status},"message":p.message,"requiresHuman":p.requires_human,"qrFile":if qr_file.is_file() {Some(qr_file.to_string_lossy())} else {None},"expiresInSeconds":p.expires_in_seconds,"user":p.user}));
    }).await;
    if qr_failed.load(std::sync::atomic::Ordering::Relaxed) {
        return Err(NativeError::new(
            "QR_FILE_WRITE_FAILED",
            "二维码 PNG 写入失败，请检查目录权限后重试",
        ));
    }
    let user = result?;
    Ok(Document::success(
        json!({"loggedIn":true,"user":user}),
        format!("登录成功：{}", user.name),
    ))
}
