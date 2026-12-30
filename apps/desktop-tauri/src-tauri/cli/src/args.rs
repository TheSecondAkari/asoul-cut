//! CLI syntax only. Export semantics and recipe validation belong to the kernel.
use asoul_cut_core::{
    bilibili::normalize,
    error::{NativeError, Result},
    tasks::spec::{self, Spec},
};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};

pub fn invalid(message: impl Into<String>) -> NativeError {
    NativeError::new("INVALID_ARGUMENT", message)
}
pub struct Args {
    pub command: String,
    pub sub: String,
    pub positional: Vec<String>,
    pub values: BTreeMap<String, String>,
    pub flags: BTreeSet<String>,
}
impl Args {
    pub fn flag(&self, key: &str) -> bool {
        self.flags.contains(key)
    }
    pub fn value(&self, key: &str) -> Option<&str> {
        self.values.get(key).map(String::as_str)
    }
    pub fn number(&self, key: &str) -> Result<Option<u32>> {
        self.value(key)
            .map(|s| {
                s.parse::<u32>()
                    .ok()
                    .filter(|n| *n > 0)
                    .ok_or_else(|| invalid(format!("--{key} 必须是正整数")))
            })
            .transpose()
    }
    pub fn boolean(&self, key: &str) -> Result<Option<bool>> {
        self.value(key)
            .map(|value| match value {
                "true" => Ok(true),
                "false" => Ok(false),
                _ => Err(invalid(format!("--{key} 只接受 true 或 false"))),
            })
            .transpose()
    }
    pub fn machine(&self) -> bool {
        self.flag("json") || self.flag("json-events")
    }
    pub fn parse(argv: &[String]) -> Result<Self> {
        let mut a = Self {
            command: argv.first().cloned().unwrap_or_else(|| "help".into()),
            sub: String::new(),
            positional: vec![],
            values: BTreeMap::new(),
            flags: BTreeSet::new(),
        };
        if ["-h", "--help", "help"].contains(&a.command.as_str()) {
            if argv.len() > 1 {
                return Err(invalid("根帮助不接受额外参数"));
            }
            a.command = "help".into();
            return Ok(a);
        }
        if ["-v", "--version"].contains(&a.command.as_str()) {
            if argv.len() > 1 {
                return Err(invalid("版本不接受额外参数"));
            }
            a.command = "version".into();
            return Ok(a);
        }
        let mut index = 1;
        let (values, flags): (&[&str], &[&str]) = match a.command.as_str() {
            "auth" | "tasks" | "skill" | "diagnostics" => {
                a.sub = argv.get(index).cloned().unwrap_or_default();
                if ["-h", "--help"].contains(&a.sub.as_str()) {
                    if argv.len() != 2 {
                        return Err(invalid("帮助不接受额外参数或机器模式"));
                    }
                    a.sub.clear();
                    a.flags.insert("help".into());
                    return Ok(a);
                }
                index += 1;
                match (a.command.as_str(), a.sub.as_str()) {
                    ("skill", "export") => (&["output"], &["json", "help"]),
                    ("diagnostics", "export") => (&["output"], &["json", "help"]),
                    ("auth", "login") => (
                        &["qr-file"],
                        &["force", "json", "accept-disclaimer", "help"],
                    ),
                    ("auth", "status" | "logout") => (&[], &["json", "accept-disclaimer", "help"]),
                    ("tasks", "list") => (
                        &["status", "page", "limit"],
                        &["json", "accept-disclaimer", "help"],
                    ),
                    ("tasks", "rm" | "clean") => (
                        &[],
                        &["include-output", "json", "accept-disclaimer", "help"],
                    ),
                    _ => {
                        return Err(invalid(format!(
                            "未知或缺少子命令：{} {}",
                            a.command, a.sub
                        )))
                    }
                }
            }
            "resolve" => (
                &["page"],
                &[
                    "all-parts",
                    "boundaries",
                    "allow-anonymous",
                    "json",
                    "accept-disclaimer",
                    "help",
                ],
            ),
            "export" => (
                &[
                    "page",
                    "kind",
                    "start",
                    "end",
                    "quality",
                    "height-max",
                    "video-codec",
                    "audio-codec",
                    "subtitle-id",
                    "subtitle-lang",
                    "out",
                    "name",
                    "name-with-range",
                    "recipe-file",
                    "resume",
                    "resume-batch",
                    "ffmpeg-source",
                ],
                &[
                    "full",
                    "clip",
                    "no-fallback",
                    "strict-boundaries",
                    "no-audio",
                    "with-subtitle",
                    "with-danmaku",
                    "json",
                    "json-events",
                    "accept-disclaimer",
                    "help",
                ],
            ),
            _ => return Err(invalid(format!("未知命令：{}", a.command))),
        };
        while index < argv.len() {
            let token = &argv[index];
            index += 1;
            if token == "--" {
                a.positional.extend_from_slice(&argv[index..]);
                break;
            }
            if !token.starts_with('-') || token == "-" {
                a.positional.push(token.clone());
                continue;
            }
            let (key, inline) = token
                .split_once('=')
                .map_or((token.as_str(), None), |(k, v)| (k, Some(v)));
            let key = match key {
                "-h" => "help",
                "-P" => "page",
                "-k" => "kind",
                _ => key
                    .strip_prefix("--")
                    .ok_or_else(|| invalid(format!("未知参数：{token}")))?,
            };
            if values.contains(&key) {
                let value = if let Some(v) = inline {
                    v.to_owned()
                } else {
                    let v = argv
                        .get(index)
                        .ok_or_else(|| invalid(format!("--{key} 缺少取值")))?;
                    index += 1;
                    v.clone()
                };
                if value.is_empty() || value.starts_with('-') {
                    return Err(invalid(format!("--{key} 缺少有效取值")));
                }
                if a.values.insert(key.into(), value).is_some() {
                    return Err(invalid(format!("--{key} 重复指定")));
                }
            } else if flags.contains(&key) && inline.is_none() {
                a.flags.insert(key.into());
            } else {
                return Err(invalid(format!("未知或无效参数：{token}")));
            }
        }
        if a.flag("json") && a.flag("json-events") {
            return Err(invalid("--json 与 --json-events 互斥"));
        }
        if a.flag("help") {
            if a.machine() {
                return Err(invalid("帮助不支持机器模式"));
            }
            return Ok(a);
        }
        match a.command.as_str() {
            "skill" => {
                if !a.positional.is_empty() {
                    return Err(invalid("skill export 不接受位置参数"));
                }
                let output = a
                    .value("output")
                    .ok_or_else(|| invalid("skill export 需要 --output <ZIP路径>"))?;
                if !output.to_ascii_lowercase().ends_with(".zip") {
                    return Err(invalid("--output 必须是 .zip 文件路径"));
                }
            }
            "diagnostics" => {
                if !a.positional.is_empty() {
                    return Err(invalid("diagnostics export 不接受位置参数"));
                }
                let output = a
                    .value("output")
                    .ok_or_else(|| invalid("diagnostics export 需要 --output <TXT路径>"))?;
                if !output.to_ascii_lowercase().ends_with(".txt") {
                    return Err(invalid("--output 必须是 .txt 文件路径"));
                }
            }
            "auth" if !a.positional.is_empty() => return Err(invalid("auth 不接受位置参数")),
            "resolve" => {
                if a.positional.len() != 1 {
                    return Err(invalid("resolve 需要一个 BV 号/视频/合集链接"));
                }
                a.number("page")?;
            }
            "tasks" => {
                if a.sub == "rm" {
                    if a.positional.is_empty() {
                        return Err(invalid("tasks rm 需要完整任务 UUID"));
                    }
                    for id in &a.positional {
                        uuid::Uuid::parse_str(id)
                            .map_err(|_| invalid("任务 ID 必须是完整 UUID"))?;
                    }
                } else if !a.positional.is_empty() {
                    return Err(invalid("tasks list/clean 不接受位置参数"));
                }
                a.number("page")?;
                if a.number("limit")?.is_some_and(|n| n > 500) {
                    return Err(invalid("--limit 范围为 1–500"));
                }
                if a.value("status").is_some_and(|s| {
                    !["pending", "running", "paused", "completed", "failed"].contains(&s)
                }) {
                    return Err(invalid("未知任务状态"));
                }
            }
            "export" => {
                if a.value("ffmpeg-source")
                    .is_some_and(|s| !["bundled", "system"].contains(&s))
                {
                    return Err(invalid("--ffmpeg-source 为 bundled/system"));
                }
                let modes = a.positional.len()
                    + ["recipe-file", "resume", "resume-batch"]
                        .iter()
                        .filter(|k| a.values.contains_key(**k))
                        .count();
                if modes != 1 {
                    return Err(invalid(
                        "export 视频、recipe-file、resume、resume-batch 必须且只能指定一种",
                    ));
                }
                if a.value("resume").is_some() || a.value("resume-batch").is_some() {
                    for key in a.values.keys().chain(a.flags.iter()) {
                        if ![
                            "resume",
                            "resume-batch",
                            "ffmpeg-source",
                            "json",
                            "json-events",
                            "accept-disclaimer",
                        ]
                        .contains(&key.as_str())
                        {
                            return Err(invalid(format!("续传不能指定 --{key}")));
                        }
                    }
                    uuid::Uuid::parse_str(a.value("resume").or(a.value("resume-batch")).unwrap())
                        .map_err(|_| invalid("续传 ID 必须是完整 UUID"))?;
                } else if a.value("recipe-file").is_none() {
                    a.source_spec()?;
                } else {
                    // 配方携带选轨/时间，命令行仅允许输出覆盖和通用开关，避免悄悄忽略输入。
                    for key in a.values.keys().chain(a.flags.iter()) {
                        if ![
                            "recipe-file",
                            "out",
                            "name",
                            "name-with-range",
                            "ffmpeg-source",
                            "strict-boundaries",
                            "json",
                            "json-events",
                            "accept-disclaimer",
                        ]
                        .contains(&key.as_str())
                        {
                            return Err(invalid(format!("配方模式不能指定 --{key}，请写入配方")));
                        }
                    }
                }
            }
            _ => {}
        }
        Ok(a)
    }
    pub fn source_spec(&self) -> Result<Spec> {
        let (bvid, page) = normalize::reference(&self.positional[0])?;
        let mut v = json!({"bvid":bvid,"page":self.number("page")?.unwrap_or(page)});
        for (arg, field) in [
            ("kind", "kind"),
            ("video-codec", "videoCodec"),
            ("audio-codec", "audioCodec"),
            ("subtitle-id", "subtitleId"),
            ("subtitle-lang", "subtitleLang"),
            ("out", "out"),
            ("name", "name"),
            ("start", "start"),
            ("end", "end"),
        ] {
            if let Some(s) = self.value(arg) {
                v[field] = json!(s);
            }
        }
        for (arg, field) in [("quality", "quality"), ("height-max", "heightMax")] {
            if let Some(n) = self.number(arg)? {
                v[field] = json!(n);
            }
        }
        for (arg, field) in [
            ("no-audio", "noAudio"),
            ("with-subtitle", "withSubtitle"),
            ("with-danmaku", "withDanmaku"),
        ] {
            v[field] = json!(self.flag(arg));
        }
        v["allowFallback"] = json!(!self.flag("no-fallback"));
        if self.flag("full") && self.flag("clip") {
            return Err(invalid("--full 与 --clip 互斥"));
        }
        if self.flag("full") || self.flag("clip") {
            v["scope"] = Value::String(if self.flag("clip") { "clip" } else { "full" }.into());
        }
        Ok(spec::recipes(&v.to_string())?.remove(0))
    }
}
pub fn invocation(args: &[String]) -> String {
    std::iter::once("asoul-cut-cli".to_owned())
        .chain(args.iter().cloned())
        .map(|s| {
            if cfg!(windows) {
                format!("'{}'", s.replace('\'', "''"))
            } else {
                format!("'{}'", s.replace('\'', "'\\''"))
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}
#[cfg(test)]
mod tests {
    use super::*;
    fn parse(items: &[&str]) -> Result<Args> {
        let argv: Vec<String> = items.iter().map(|item| (*item).to_owned()).collect();
        Args::parse(&argv)
    }
    #[test]
    fn name_with_range_accepts_separated_and_inline_booleans() {
        let separated = parse(&[
            "export",
            "BV1rR4y157pq",
            "--name-with-range",
            "false",
            "--json",
        ])
        .unwrap();
        assert_eq!(separated.boolean("name-with-range").unwrap(), Some(false));
        assert_eq!(separated.value("name-with-range"), Some("false"));
        assert!(!separated.flag("name-with-range"));
        let inline = parse(&[
            "export",
            "BV1rR4y157pq",
            "--name-with-range=true",
            "--json",
        ])
        .unwrap();
        assert_eq!(inline.boolean("name-with-range").unwrap(), Some(true));
    }
    #[test]
    fn diagnostics_export_requires_txt_output() {
        assert!(parse(&["diagnostics", "export", "--json"]).is_err());
        assert!(parse(&["diagnostics", "export", "--output", "./a.json"]).is_err());
        let ok = parse(&[
            "diagnostics",
            "export",
            "--output",
            "./logs.txt",
            "--json",
        ])
        .unwrap();
        assert_eq!(ok.value("output"), Some("./logs.txt"));
    }
    #[test]
    fn name_with_range_requires_boolean_value() {
        let missing = parse(&[
            "export",
            "BV1rR4y157pq",
            "--name-with-range",
            "--json",
        ]);
        assert!(missing.is_err());
        let invalid = parse(&[
            "export",
            "BV1rR4y157pq",
            "--name-with-range=weird",
            "--json",
        ])
        .unwrap()
        .boolean("name-with-range");
        assert!(invalid.is_err());
    }
}
