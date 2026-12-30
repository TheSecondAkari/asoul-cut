//! 固定 vendor 的本地媒体 smoke，不访问 B 站，也不启动 WebView。
use super::*;
use crate::files::atomic;
use crate::jobs::Jobs;
use std::{fs, time::Duration};

struct Fixture(PathBuf);
impl Fixture {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!("媒体 smoke {}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&path).unwrap();
        Self(path)
    }
    fn tool(&self, name: &str) -> PathBuf {
        let triple = if cfg!(windows) {
            "win32-x64"
        } else {
            "darwin-universal"
        };
        let filename = if cfg!(windows) {
            format!("{name}.exe")
        } else {
            name.into()
        };
        let source = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../../../vendor/ffmpeg")
            .join(triple)
            .join(&filename);
        let target = self.0.join(filename);
        fs::copy(source, &target).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&target, fs::Permissions::from_mode(0o755)).unwrap();
        }
        target
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[tokio::test]
async fn local_flac_publish_probe_and_cancel() {
    let fixture = Fixture::new();
    let ffmpeg = fixture.tool("ffmpeg");
    let ffprobe = fixture.tool("ffprobe");
    // 2 秒静音 AAC/MP4；生产精简版不带 WAV demuxer。实际执行生产 plan 的参数。
    fs::write(
        fixture.0.join("audio.m4s"),
        include_bytes!("../../../fixtures/audio.m4a"),
    )
    .unwrap();
    let jobs = Jobs::default();
    let id = jobs.reserve().unwrap();
    let job = jobs.start(&id).unwrap();
    let manifest: serde_json::Value =
        serde_json::from_str(include_str!("../../../../ffmpeg-manifest.json")).unwrap();
    let triple = if cfg!(windows) {
        "win32-x64"
    } else {
        "darwin-universal"
    };
    let filename = if cfg!(windows) {
        "ffmpeg.exe"
    } else {
        "ffmpeg"
    };
    let tool = verify(
        &job,
        ToolEnvironment {
            bundled_directory: fixture.0.clone(),
            bundled_sha256: manifest[triple][filename].as_str().unwrap().into(),
            development_probe_sha256: None,
            development_tools: None,
        },
        FfmpegSource::Bundled,
        &fixture.0,
        true,
    )
    .await
    .unwrap();
    assert_eq!(tool.path, std::fs::canonicalize(&ffmpeg).unwrap());
    assert!(!tool.version.is_empty());
    let commands = plan::audio(None, &plan::AudioFormat::Flac).unwrap();
    for args in commands {
        let result = process::run(&job, &ffmpeg, &fixture.0, &args, Arc::new(|_| {}))
            .await
            .unwrap();
        assert_eq!(result.exit_code, 0, "{}", result.stderr);
    }
    let published = fixture.0.join("中文成品.flac");
    atomic::rename(&fixture.0.join("output.flac"), &published, false).unwrap();
    let args = [
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        "中文成品.flac",
    ]
    .map(str::to_owned);
    let result = process::run(&job, &ffprobe, &fixture.0, &args, Arc::new(|_| {}))
        .await
        .unwrap();
    assert_eq!(result.exit_code, 0, "{}", result.stderr);
    let duration: f64 = result.stdout.trim().parse().unwrap();
    assert!((duration - 2.0).abs() < 0.05, "{duration}");
    // -re 让短样本按实时速度读；取消后返回必须已 wait，输出句柄不再占用。
    let args = [
        "-hide_banner",
        "-nostdin",
        "-y",
        "-re",
        "-i",
        "audio.m4s",
        "-c:a",
        "flac",
        "cancel.flac",
    ]
    .map(str::to_owned);
    let cancel = async {
        tokio::time::sleep(Duration::from_millis(100)).await;
        jobs.cancel(&id);
    };
    let (result, _) = tokio::join!(
        process::run(&job, &ffmpeg, &fixture.0, &args, Arc::new(|_| {})),
        cancel
    );
    assert_eq!(result.unwrap_err().code, "CANCELLED");
}
