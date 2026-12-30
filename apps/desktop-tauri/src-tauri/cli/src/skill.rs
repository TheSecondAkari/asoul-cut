//! 内嵌 skill ZIP 导出；不初始化账号、应用数据目录、HTTP 或媒体工具。
use crate::{args::Args, environment, output::Document};
use asoul_cut_core::{
    error::Result,
    files::{atomic, paths},
    skills,
};
use serde_json::json;

pub fn run(args: &Args) -> Result<Document> {
    let output = environment::absolute(args.value("output").expect("validated output"))?;
    let cli = std::fs::canonicalize(std::env::current_exe()?)?;
    let cli_path = paths::display(&cli);
    let version = env!("CARGO_PKG_VERSION");
    let archive = skills::archive(version, &cli_path)?;
    // 显式输出路径是本次写入授权；不创建应用数据目录、不扫描或修改 Agent 安装目录。
    // 父目录须已存在，发布失败清理临时文件，已有 ZIP 不覆盖。
    atomic::write_new(&output, &archive)?;
    let output_path = paths::display(&output);
    Ok(Document::success(
        json!({"version":version, "cliPath":cli_path, "outputPath":output_path}),
        format!("Skill 压缩包已导出：{output_path}\n版本：{version}\n调用入口：{cli_path}"),
    ))
}
