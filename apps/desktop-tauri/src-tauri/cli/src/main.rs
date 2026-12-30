//! Native console entry. No Tauri, JS, window or hidden WebView.
mod args;
mod auth;
mod diagnostics;
mod environment;
mod export;
mod help;
mod output;
mod resolve;
mod skill;
mod tasks;
use asoul_cut_core::{
    bilibili::Bilibili,
    error::{NativeError, Result},
    http::Http,
    jobs::{Job, Jobs},
};
use environment::Environment;
use output::{Document, Output};
use std::sync::Arc;

pub struct Context {
    env: Environment,
    http: Http,
    bili: Bilibili,
    jobs: Jobs,
    job_id: String,
    job: Job,
    out: Arc<Output>,
}
async fn dispatch(a: &args::Args, c: &Context, argv: &[String]) -> Result<Document> {
    match a.command.as_str() {
        "auth" => auth::run(a, c).await,
        "tasks" => tasks::run(a, c).await,
        "resolve" | "export" => {
            let user = c.bili.restore_login(&c.http, &c.job).await?;
            if user.is_none() && !(a.command == "resolve" && a.flag("allow-anonymous")) {
                return Err(NativeError::new("NOT_LOGGED_IN", "尚未登录或登录失效，请运行 asoul-cut-cli auth login。匿名通常最高480P且字幕可能缺失；登录后最高画质/音质仍由 B 站账号权限（大会员等）决定。"));
            }
            if a.command == "resolve" {
                resolve::run(a, c, user.is_some()).await
            } else {
                export::run(a, c, argv).await
            }
        }
        _ => Err(args::invalid("未知命令")),
    }
}
#[tokio::main]
async fn main() {
    set_console_utf8();
    let argv: Vec<String> = std::env::args().skip(1).collect();
    // Early errors still honor explicit machine flags; malformed flags cannot emit prose/help.
    let early_machine = argv.iter().any(|s| s == "--json" || s == "--json-events");
    let parsed = args::Args::parse(&argv);
    let a = match parsed {
        Ok(a) => a,
        Err(e) => {
            let out = Output::new(early_machine, false);
            std::process::exit(out.terminal(Document::failure(&e)));
        }
    };
    let out = Arc::new(Output::new(
        a.machine(),
        a.flag("json-events") || a.command == "auth" && a.sub == "login" && a.flag("json"),
    ));
    if a.command == "help" || a.flag("help") {
        out.stdout(&help::text(&a));
        return;
    }
    if a.command == "version" {
        out.stdout(&format!("asoul-cut-cli {}\n", env!("CARGO_PKG_VERSION")));
        return;
    }
    if a.command == "skill" {
        let document = skill::run(&a).unwrap_or_else(|error| Document::failure(&error));
        std::process::exit(out.terminal(document));
    }
    if a.command == "diagnostics" {
        let document = diagnostics::run(&a).unwrap_or_else(|error| Document::failure(&error));
        std::process::exit(out.terminal(document));
    }
    // 有值的布尔参数须在账号/设置 IO 前拒绝非法值，避免环境错误掩盖参数错误。
    if let Err(error) = a.boolean("name-with-range") {
        std::process::exit(out.terminal(Document::failure(&error)));
    }
    let env = match Environment::load(a.flag("accept-disclaimer")) {
        Ok(env) => env,
        Err(e) => {
            std::process::exit(out.terminal(Document::failure(&e)));
        }
    };
    let jobs = Jobs::default();
    let job_id = jobs.reserve().expect("empty registry");
    let job = jobs.start(&job_id).expect("reserved job");
    let (signal_jobs, signal_id, signal_out) = (jobs.clone(), job_id.clone(), out.clone());
    let signals = tokio::spawn(async move {
        let mut first = None;
        loop {
            if tokio::signal::ctrl_c().await.is_err() {
                break;
            }
            let now = std::time::Instant::now();
            if first.is_some_and(|t: std::time::Instant| now.duration_since(t).as_secs_f64() <= 3.0)
            {
                std::process::exit(130);
            }
            if first.is_none() {
                signal_jobs.cancel(&signal_id);
                signal_out.event("aborted",serde_json::json!({"message":"正在取消，等待 IO 和进程收尾；3秒内再次 Ctrl+C 强退","reason":"signal"}));
            }
            first = Some(now);
        }
    });
    let http = match Http::new() {
        Ok(http) => http,
        Err(e) => std::process::exit(out.terminal(Document::failure(&e))),
    };
    let c = Context {
        env,
        http,
        bili: Bilibili::default(),
        jobs,
        job_id,
        job,
        out: out.clone(),
    };
    let result = dispatch(&a, &c, &argv).await;
    signals.abort();
    let document = match result {
        Ok(doc) => doc,
        Err(e) if e.code == "CARD_GONE" => std::process::exit(1),
        Err(e) => Document::failure(&e),
    };
    let code = out.terminal(document);
    drop(c); // All IO and lifecycle handles have completed before exit.
    std::process::exit(code);
}
#[cfg(windows)]
fn set_console_utf8() {
    #[link(name = "kernel32")]
    extern "system" {
        fn SetConsoleOutputCP(code_page: u32) -> i32;
    }
    unsafe {
        SetConsoleOutputCP(65001);
    }
}
#[cfg(not(windows))]
fn set_console_utf8() {}
