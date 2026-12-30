//! 固定磁盘契约与媒体纯计算；阶段切换前用旧 TS golden 对照。
pub mod download;
pub mod matching;
pub mod naming;
pub mod planner;
pub mod sidx;
pub mod space;
pub mod subtitle_choice;
#[cfg(test)]
mod tests;
