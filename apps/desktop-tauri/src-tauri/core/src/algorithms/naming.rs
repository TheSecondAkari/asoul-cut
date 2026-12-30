//! 平台一致的文件名；保持旧 NFKC、72 个 Unicode codepoint 的规则。
use unicode_normalization::UnicodeNormalization;
pub fn output_filename(value: &str) -> String {
    let lower = value.to_ascii_lowercase();
    let value = if lower.ends_with(".mp4") || lower.ends_with(".m4a") {
        &value[..value.len() - 4]
    } else {
        value
    };
    let replaced: String = value
        .nfkc()
        .map(|ch| {
            if ch <= '\u{1f}' || "/\\:*?\"<>|".contains(ch) {
                ' '
            } else {
                ch
            }
        })
        .collect();
    // JS \s includes BOM but excludes NEL; retain that contract explicitly.
    let whitespace = |ch: char| ch == '\u{feff}' || (ch.is_whitespace() && ch != '\u{85}');
    let normalized = replaced
        .split(whitespace)
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    let normalized = normalized.trim_end_matches(['.', ' ']);
    let value = if normalized.is_empty() {
        "bilibili-clip"
    } else {
        normalized
    };
    value.chars().take(72).collect()
}
/// 在已规整的主文件名后追加切片时间后缀；总长仍守住 72 个 codepoint，
/// 截断只作用于主名，保证后缀不被裁掉。
pub fn with_clip_range(base: &str, suffix: &str) -> String {
    let base = output_filename(base);
    let budget = 72usize.saturating_sub(suffix.chars().count());
    let trimmed: String = base.chars().take(budget).collect();
    let trimmed = trimmed.trim_end_matches(['.', ' ']);
    let trimmed = if trimmed.is_empty() {
        "bilibili-clip"
    } else {
        trimmed
    };
    format!("{trimmed}{suffix}")
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn clip_range_suffix_never_truncated() {
        let base = "标".repeat(80);
        let named = with_clip_range(&base, "_00m30s-01m32s");
        assert!(named.ends_with("_00m30s-01m32s"));
        assert!(named.chars().count() <= 72);
    }
}
