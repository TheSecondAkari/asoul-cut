//! 字幕身份默认选择；GUI catalog 与 CLI 实时清单使用同一排序。
use serde::{Deserialize, Serialize};

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Candidate {
    pub id: String,
    pub language: String,
    pub source_kind: String,
}
pub fn pick(candidates: &[Candidate], preference: &str) -> Option<String> {
    let chinese = |s: &&Candidate| s.language.to_lowercase().starts_with("zh");
    let auto = || {
        candidates
            .iter()
            .find(|s| s.source_kind == "user" && chinese(s))
            .or_else(|| {
                candidates.iter().find(|s| {
                    ["ai-transcribe", "ai-translate"].contains(&s.source_kind.as_str())
                        && chinese(s)
                })
            })
            .or_else(|| candidates.iter().find(|s| !chinese(s)))
            .or_else(|| candidates.first())
    };
    let chosen = match preference {
        "auto" => auto(),
        "original" => candidates.iter().find(|s| !chinese(s)).or_else(auto),
        "zh" | "en" | "ja" => candidates
            .iter()
            .find(|s| s.language.to_lowercase().starts_with(preference)),
        _ => None,
    };
    chosen.map(|s| s.id.clone())
}
