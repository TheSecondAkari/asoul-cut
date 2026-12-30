//! One terminal document, ordered synchronous event writes. Never send native logs to stdout.
use asoul_cut_core::error::NativeError;
use serde_json::{json, Value};
use std::{
    io::{self, IsTerminal, Write},
    sync::Mutex,
    time::Instant,
};
pub fn exit_code(e: &NativeError) -> i32 {
    match e.code {
        "CANCELLED" => 130,
        "INVALID_ARGUMENT" | "INVALID_SOURCE" | "INVALID_RECIPE" | "DISCLAIMER_REQUIRED" => 2,
        "NOT_LOGGED_IN" => 3,
        "RATE_LIMITED" | "NETWORK_ERROR" | "HTTP_ERROR" | "DOWNLOAD_FAILED" => 4,
        "TASK_BUSY" | "BUSY" => 6,
        c if c.starts_with("TOOL_") || c == "MEDIA_FAILED" => 5,
        _ => 1,
    }
}
pub fn error(e: &NativeError) -> Value {
    let code = exit_code(e);
    json!({"code":code,"kind":e.code,"message":e.message,"retryable":matches!(code,4|6)})
}
pub struct Document {
    pub value: Value,
    pub human: String,
    pub code: i32,
}
impl Document {
    pub fn success(value: Value, human: String) -> Self {
        Self {
            value,
            human,
            code: 0,
        }
    }
    pub fn failure(e: &NativeError) -> Self {
        Self {
            value: json!({"error":error(e)}),
            human: format!("错误：{}", e.message),
            code: exit_code(e),
        }
    }
}
struct State {
    seq: u64,
    stage: String,
    last: Instant,
}
pub struct Output {
    pub machine: bool,
    pub events: bool,
    tty: bool,
    state: Mutex<State>,
}
fn write(channel: &mut dyn Write, text: &str) {
    if let Err(e) = channel
        .write_all(text.as_bytes())
        .and_then(|_| channel.flush())
    {
        // Broken channel cannot carry a final document. Quiet exit is the protocol exception.
        std::process::exit(if e.kind() == io::ErrorKind::BrokenPipe {
            0
        } else {
            1
        });
    }
}
impl Output {
    pub fn new(machine: bool, events: bool) -> Self {
        Self {
            machine,
            events,
            tty: io::stderr().is_terminal(),
            state: Mutex::new(State {
                seq: 0,
                stage: String::new(),
                last: Instant::now(),
            }),
        }
    }
    pub fn stdout(&self, text: &str) {
        write(&mut io::stdout().lock(), text);
    }
    pub fn event(&self, kind: &str, mut data: Value) {
        let mut state = self.state.lock().unwrap();
        if self.events {
            state.seq += 1;
            data["v"] = json!(1);
            data["seq"] = json!(state.seq);
            data["type"] = json!(kind);
            write(&mut io::stderr().lock(), &format!("{data}\n"));
        } else if !self.machine {
            if kind == "progress" {
                let stage = data["stage"].as_str().unwrap_or("");
                let changed = state.stage != stage;
                if !changed && (!self.tty || state.last.elapsed().as_millis() < 1000) {
                    return;
                }
                state.stage = stage.into();
                state.last = Instant::now();
            }
            let line = data["message"]
                .as_str()
                .map(str::to_owned)
                .unwrap_or_else(|| match kind {
                    "taskIdentity" => format!(
                        "任务 {} · 批次 {}\n续传：{}",
                        data["taskId"].as_str().unwrap_or(""),
                        data["batchId"].as_str().unwrap_or("无"),
                        data["resumeCommand"].as_str().unwrap_or("")
                    ),
                    "batch" => format!(
                        "批次 {}\n续跑：{}",
                        data["batchId"].as_str().unwrap_or(""),
                        data["resumeCommand"].as_str().unwrap_or("")
                    ),
                    "tool" => format!(
                        "FFmpeg {} · {} · {}",
                        data["source"].as_str().unwrap_or(""),
                        data["version"].as_str().unwrap_or(""),
                        data["path"].as_str().unwrap_or("")
                    ),
                    "boundary" => format!(
                        "切片范围 {} → {} 秒{}",
                        data["actual"]["startSeconds"],
                        data["actual"]["endSeconds"],
                        if data["snapped"] == true {
                            "（已吸附）"
                        } else {
                            ""
                        }
                    ),
                    _ => String::new(),
                });
            if !line.is_empty() {
                write(&mut io::stderr().lock(), &format!("{line}\n"));
            }
        }
    }
    pub fn warning(&self, message: &str) {
        self.event("warning", json!({"message":message}));
    }
    pub fn terminal(&self, mut d: Document) -> i32 {
        d.value["v"] = json!(1);
        d.value["exitCode"] = json!(d.code);
        if d.value.get("status").is_none() {
            d.value["status"] = json!(if d.code == 0 {
                "success"
            } else if d.code == 130 {
                "cancelled"
            } else {
                "failed"
            });
        }
        if self.machine {
            self.stdout(&format!("{}\n", d.value));
        } else if d.code == 0 || d.value.get("results").is_some() {
            self.stdout(&format!("{}\n", d.human));
        } else {
            write(&mut io::stderr().lock(), &format!("{}\n", d.human));
        }
        d.code
    }
    pub fn qr_text(&self, text: &str) {
        if !self.machine {
            write(&mut io::stderr().lock(), text);
        }
    }
}
