#[cfg(windows)]
fn embed_icon() {
    embed_resource::compile("cli-icon.rc", embed_resource::NONE)
        .manifest_optional()
        .expect("embed CLI icon resource");
    println!("cargo:rerun-if-changed=cli-icon.rc");
    println!("cargo:rerun-if-changed=../icons/icon.ico");
}

#[cfg(not(windows))]
fn embed_icon() {}

fn main() {
    println!("cargo:rerun-if-env-changed=ASOUL_FFMPEG_SHA256");
    let digest = std::env::var("ASOUL_FFMPEG_SHA256").unwrap_or_default();
    if std::env::var("PROFILE").as_deref() == Ok("release") {
        assert!(
            digest.len() == 64 && digest.bytes().all(|c| c.is_ascii_hexdigit()),
            "release CLI requires prepared FFmpeg hash (pnpm build:desktop)"
        );
    }
    println!("cargo:rustc-env=ASOUL_FFMPEG_SHA256={digest}");
    embed_icon();
}
