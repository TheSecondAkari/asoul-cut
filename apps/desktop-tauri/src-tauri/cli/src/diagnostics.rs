//! diagnostics export：合并导出本地诊断日志；无需登录、声明、GUI 或 FFmpeg。
use crate::{args::Args, environment, output::Document};
use asoul_cut_core::{
    diagnostics::Diagnostics,
    error::Result,
    files::{atomic, paths},
};
use serde_json::json;

pub fn run(a: &Args) -> Result<Document> {
    let output = environment::absolute(a.value("output").expect("validated output"))?;
    // 只定位目录与随包工具，不读取设置、不校验软件声明。
    let locations = environment::Environment::locate()?;
    let diagnostics = Diagnostics::initialize(&locations.paths)?;
    let ffmpeg = format!(
        "随包（{}）",
        paths::display(&locations.tools.bundled_directory)
    );
    let report = diagnostics.report(env!("CARGO_PKG_VERSION"), &ffmpeg);
    // 父目录须已存在；同名文件不覆盖，避免误改用户已有导出。
    atomic::write_new(&output, report.as_bytes())?;
    let output_path = paths::display(&output);
    let log_directory = diagnostics.directory();
    let human = format!(
        "诊断日志已导出：{output_path}\n日志目录：{log_directory}\n大小：{} 字节",
        report.len()
    );
    Ok(Document::success(
        json!({
            "outputPath": output_path,
            "logDirectory": log_directory,
            "bytes": report.len(),
        }),
        human,
    ))
}
