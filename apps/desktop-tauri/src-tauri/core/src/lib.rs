//! GUI 与原生 CLI 的共享业务内核。不依赖 Tauri、窗口或 JS 生命周期。
//! 原生入口提供平台目录/随包信任根；路径、HTTP、工具、取消由内核校验。
pub mod algorithms;
pub mod bilibili;
pub mod cli_tasks;
pub mod credentials;
pub mod diagnostics;
pub mod error;
pub mod export;
pub mod files;
pub mod http;
pub mod jobs;
pub mod media;
pub mod skills;
pub mod storage;
pub mod tasks;
