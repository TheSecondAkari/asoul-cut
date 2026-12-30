//! 媒体 argv 纯构造；顺序与旧桌面/插件一致，容器、负音频偏移与 seek 位置不能随意互换。
use crate::error::{NativeError, Result};
use serde::{Deserialize, Serialize};

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Clip {
    pub ffmpeg_start_seconds: f64,
    pub ffmpeg_duration_seconds: f64,
}
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum AudioFormat {
    M4a,
    Flac,
    Ec3,
}

fn seconds(value: f64, negative: bool) -> Result<String> {
    let bound = 31.0 * 24.0 * 3600.0;
    if !value.is_finite() || value > bound || value < if negative { -bound } else { 0.0 } {
        return Err(NativeError::new("INVALID_TIME", "媒体时间参数不合法"));
    }
    Ok(format!("{value:.3}"))
}
fn command(args: &[&str]) -> Vec<String> {
    ["-hide_banner", "-nostdin", "-loglevel", "error", "-y"]
        .iter()
        .chain(args)
        .map(|arg| (*arg).into())
        .collect()
}

/// 视频合流的两条轨道：`video` 为 None 表示完整分 P，`audio` 为 None 表示不要音频（纯画面）。
/// `audio_lead` 只在完整分 P 使用，表示音频相对视频的起点差（正数表示音频更早）；切片由各自计划处理。
#[derive(Clone, Copy, Debug)]
pub struct VideoTracks<'a> {
    pub video: Option<&'a Clip>,
    pub audio: Option<&'a Clip>,
    pub audio_lead: Option<f64>,
}

/// 视频导出链；完整分 P 与切片共用同一入口，各段参数顺序不可随意互换。
pub fn video(tracks: VideoTracks<'_>) -> Result<Vec<Vec<String>>> {
    let VideoTracks {
        video,
        audio,
        audio_lead,
    } = tracks;
    let Some(video) = video else {
        // 音频更早时裁掉前置部分，让两条轨道都从 0 开始；差值不可判定或视频更早时保留源时间轴。
        // 默认行为会按每个输入各自归零，把两轨起点差抹平成整体音画偏移。
        // 视频更早时刻意不裁视频：音频可裁到包边界（误差约一帧），视频只能从关键帧起裁，
        // 硬裁会花屏或引入 GOP 级误差；保留源时间轴只让开头缺一段声音，不会产生累计偏移。
        let trim = audio_lead
            .filter(|value| value.is_finite() && *value > 0.0005)
            .map(|value| seconds(value, false))
            .transpose()?;
        let preserve = audio.is_some()
            && trim.is_none()
            && audio_lead.is_none_or(|value| !value.is_finite() || value < -0.0005);
        let mut args: Vec<&str> = Vec::new();
        if preserve {
            args.push("-copyts");
        }
        args.extend(["-i", "video.m4s"]);
        if audio.is_some() {
            if let Some(trim) = trim.as_deref() {
                args.extend(["-ss", trim]);
            }
            args.extend(["-i", "audio.m4s"]);
        }
        args.extend(["-map", "0:v:0"]);
        if audio.is_some() {
            args.extend(["-map", "1:a:0"]);
        }
        args.extend([
            "-c", "copy", "-movflags", "+faststart", "-f", "mp4", "output.mp4",
        ]);
        return Ok(vec![command(&args)]);
    };
    let video_start = seconds(video.ffmpeg_start_seconds, false)?;
    let video_duration = seconds(video.ffmpeg_duration_seconds, false)?;
    let mut commands = vec![
        command(&[
            "-i",
            "concat:video-head.m4s|video-media.m4s",
            "-map",
            "0:v:0",
            "-c",
            "copy",
            "-f",
            "mp4",
            "temp-video.mp4",
        ]),
        // 有音频时裁剪结果留作合并输入；无音频时直接产出成片，省掉一次封装。
        command(&[
            "-ss",
            &video_start,
            "-i",
            "temp-video.mp4",
            "-t",
            &video_duration,
            "-map",
            "0:v:0",
            "-c",
            "copy",
            "-f",
            "mp4",
            if audio.is_some() {
                "clipped-video.mp4"
            } else {
                "output.mp4"
            },
        ]),
    ];
    let Some(audio) = audio else {
        return Ok(commands);
    };
    let audio_start = seconds(audio.ffmpeg_start_seconds, true)?;
    let audio_duration = seconds(audio.ffmpeg_duration_seconds, false)?;
    let offset = seconds(audio.ffmpeg_start_seconds.abs(), false)?;
    let mut final_args = vec!["-i", "clipped-video.mp4"];
    if audio.ffmpeg_start_seconds < 0.0 {
        final_args.extend(["-itsoffset", &offset]);
    }
    final_args.extend([
        "-i",
        "clipped-audio.m4a",
        "-map",
        "0:v:0",
        "-map",
        "1:a:0",
        "-c",
        "copy",
        "-movflags",
        "+faststart",
        "-f",
        "mp4",
        "output.mp4",
    ]);
    commands.extend([
        command(&[
            "-i",
            "concat:audio-head.m4s|audio-media.m4s",
            "-map",
            "0:a:0",
            "-c",
            "copy",
            "-f",
            "mp4",
            "temp-audio.m4a",
        ]),
        command(&[
            "-i",
            "temp-audio.m4a",
            "-ss",
            &audio_start,
            "-t",
            &audio_duration,
            "-map",
            "0:a:0",
            "-c",
            "copy",
            "-f",
            "mp4",
            "clipped-audio.m4a",
        ]),
        command(&final_args),
    ]);
    Ok(commands)
}

pub fn audio(clip: Option<&Clip>, format: &AudioFormat) -> Result<Vec<Vec<String>>> {
    let (output, temporary, codec, muxer, intermediate): (_, _, &[&str], &[&str], &[&str]) =
        match format {
            AudioFormat::Flac => (
                "output.flac",
                "temp-audio.flac",
                &["-c:a", "flac"],
                &[],
                &[],
            ),
            AudioFormat::Ec3 => (
                "output.m4a",
                "temp-audio.m4a",
                &["-c", "copy"],
                &["-f", "mp4", "-movflags", "+faststart"],
                &["-f", "mp4"],
            ),
            AudioFormat::M4a => (
                "output.m4a",
                "temp-audio.m4a",
                &["-c", "copy"],
                &["-movflags", "+faststart"],
                &[],
            ),
        };
    if let Some(clip) = clip {
        let start = seconds(clip.ffmpeg_start_seconds, true)?;
        let duration = seconds(clip.ffmpeg_duration_seconds, false)?;
        let mut first = vec![
            "-i",
            "concat:audio-head.m4s|audio-media.m4s",
            "-map",
            "0:a:0",
        ];
        first.extend(codec);
        first.extend(intermediate);
        first.push(temporary);
        let mut second = vec![
            "-i", temporary, "-ss", &start, "-t", &duration, "-map", "0:a:0",
        ];
        second.extend(codec);
        second.extend(muxer);
        second.push(output);
        Ok(vec![command(&first), command(&second)])
    } else {
        let mut args = vec!["-i", "audio.m4s", "-map", "0:a:0"];
        args.extend(codec);
        args.extend(muxer);
        args.push(output);
        Ok(vec![command(&args)])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn clip(start: f64, duration: f64) -> Clip {
        Clip {
            ffmpeg_start_seconds: start,
            ffmpeg_duration_seconds: duration,
        }
    }
    fn has(command: &[String], arg: &str) -> bool {
        command.iter().any(|value| value == arg)
    }

    /// “不要音频”只影响输入与最终封装，不改变有音频链路的既有参数。
    #[test]
    fn video_plan_supports_pure_picture_export() {
        let full = video(VideoTracks {
            video: None,
            audio: None,
            audio_lead: None,
        })
        .unwrap();
        assert_eq!(full.len(), 1);
        assert!(!has(&full[0], "audio.m4s"));
        assert!(!has(&full[0], "-copyts"));
        assert!(has(&full[0], "output.mp4"));

        let audio = clip(0.0, 5.0);
        // 两轨同起点：保持既有单 pass 行为，不带任何时间轴参数。
        let aligned = video(VideoTracks {
            video: None,
            audio: Some(&audio),
            audio_lead: Some(0.0),
        })
        .unwrap();
        assert!(has(&aligned[0], "audio.m4s") && has(&aligned[0], "1:a:0"));
        assert!(!has(&aligned[0], "-copyts") && !has(&aligned[0], "-ss"));

        // 音频更早：在音频输入前裁掉前置部分，视频轨不动。
        let trimmed = video(VideoTracks {
            video: None,
            audio: Some(&audio),
            audio_lead: Some(3.825),
        })
        .unwrap();
        let position = |arg: &str| trimmed[0].iter().position(|value| value == arg).unwrap();
        assert!(has(&trimmed[0], "-ss"));
        assert!(!has(&trimmed[0], "-copyts"));
        assert!(position("-ss") < position("audio.m4s"));
        assert_eq!(trimmed[0][position("-ss") + 1], "3.825");

        // 视频更早或起点不可判定：保留源时间轴，避免整体平移。
        for lead in [Some(-2.0), None] {
            let preserved = video(VideoTracks {
                video: None,
                audio: Some(&audio),
                audio_lead: lead,
            })
            .unwrap();
            assert!(has(&preserved[0], "-copyts"));
            assert!(!has(&preserved[0], "-ss"));
        }

        let silent_clip = video(VideoTracks {
            video: Some(&clip(1.0, 4.0)),
            audio: None,
            audio_lead: None,
        })
        .unwrap();
        assert_eq!(silent_clip.len(), 2);
        assert!(has(&silent_clip[1], "output.mp4"));
        assert!(!silent_clip.iter().any(|c| has(c, "clipped-audio.m4a")));

        let with_audio = video(VideoTracks {
            video: Some(&clip(1.0, 4.0)),
            audio: Some(&clip(0.0, 4.0)),
            audio_lead: None,
        })
        .unwrap();
        assert_eq!(with_audio.len(), 5);
        assert!(has(&with_audio[4], "clipped-audio.m4a"));
    }
}
