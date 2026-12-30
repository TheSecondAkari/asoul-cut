//! 编译期内嵌的 CLI skill 模板；GUI 与 CLI 共用渲染和 ZIP 生成，不扫描外部安装目录。
use crate::error::{NativeError, Result};
use std::io::{Cursor, Write};
use zip::{write::FileOptions, CompressionMethod, ZipWriter};

const TEMPLATES: &[(&str, &str)] = &[
    (
        "SKILL.md",
        include_str!("../../../skills/asoul-cut-cli/SKILL.md"),
    ),
    (
        "references/cli-reference.md",
        include_str!("../../../skills/asoul-cut-cli/references/cli-reference.md"),
    ),
    (
        "examples/recipe.example.json",
        include_str!("../../../skills/asoul-cut-cli/examples/recipe.example.json"),
    ),
];

/// 版本由调用方的应用 crate 提供，不能使用独立发布的 core crate 版本。
pub fn archive(version: &str, cli_path: &str) -> Result<Vec<u8>> {
    // JSON 字符串也是合法 YAML 标量，能保留 Windows 反斜杠、引号与 Unicode 路径。
    let version = serde_json::to_string(version)?;
    let cli_path = serde_json::to_string(cli_path)?;
    let mut archive = ZipWriter::new(Cursor::new(Vec::new()));
    let options = FileOptions::default()
        .compression_method(CompressionMethod::Deflated)
        .unix_permissions(0o644);
    for (path, source) in TEMPLATES {
        let content = source
            .replace("'__ASOUL_CUT_VERSION__'", &version)
            .replace("'__ASOUL_CUT_CLI_PATH__'", &cli_path);
        archive
            .start_file(format!("asoul-cut-cli/{path}"), options)
            .map_err(zip_error)?;
        archive.write_all(content.as_bytes())?;
    }
    Ok(archive.finish().map_err(zip_error)?.into_inner())
}

fn zip_error(error: zip::result::ZipError) -> NativeError {
    NativeError::new("SKILL_EXPORT_FAILED", error.to_string())
}
