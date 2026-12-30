// Prevents additional console window on Windows in release, DO NOT REMOVE!!
// release 构建使用 windows 子系统，双击运行时不挂出控制台窗口；debug 保留控制台。
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    asoul_cut_lib::run();
}
