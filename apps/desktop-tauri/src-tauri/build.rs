fn main() {
    // macOS 签名会改变 FFmpeg 字节；发布脚本先校验原 vendor，再签名并传入实际哈希。
    // 哈希编入应用，不能由运行时旁置 JSON 替换信任根。
    println!("cargo:rerun-if-env-changed=ASOUL_FFMPEG_SHA256");
    let digest = std::env::var("ASOUL_FFMPEG_SHA256").unwrap_or_default();
    if std::env::var("PROFILE").as_deref() == Ok("release") {
        assert!(
            digest.len() == 64 && digest.bytes().all(|c| c.is_ascii_hexdigit()),
            "release must be built with pnpm build:desktop (prepared FFmpeg hash missing)"
        );
    }
    println!("cargo:rustc-env=ASOUL_FFMPEG_SHA256={digest}");
    // 显式命令 ACL：只有 main 窗口的本地页面能调用，iframe/远端页面没有原生权限。
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "get_runtime_info",
            "set_modal_open",
            "set_window_backdrop",
            "is_titlebar_native_ready",
            "window_ready",
            "reserve_job",
            "cancel_job",
            "release_job",
            "restore_login",
            "logout_login",
            "login_qr",
            "resolve_video",
            "resolve_playable",
            "resolve_collection",
            "create_export_plan",
            "match_batch_tracks",
            "resolve_clip_boundaries",
            "restore_task_input",
            "export_task",
            "create_download_task",
            "pick_companion_subtitle",
            "default_workspace_info",
            "task_workspace_root",
            "structural_portable_root",
            "prepare_task_directory",
            "load_download_history",
            "save_download_history",
            "next_download_task",
            "transition_download_task",
            "validate_task_withdrawal",
            "remove_task_artifacts",
            "known_directory",
            "join_path",
            "parent_directory",
            "create_directory",
            "read_text_file",
            "write_text_file",
            "read_binary_file",
            "write_binary_file",
            "path_exists",
            "file_size",
            "move_file",
            "remove_path",
            "restrict_path",
            "read_directory",
            "select_directory",
            "save_text_file",
            "read_stored_data",
            "write_stored_data",
            "open_external_url",
            "open_directory",
            "fetch_text",
            "fetch_image",
            "cli_task_read",
            "cli_task_reveal_directory",
            "cli_task_list",
            "cli_task_counts",
            "cli_task_delete",
            "shell_path_status",
            "shell_path_configure",
            "shell_path_remove",
            "ai_skills_status",
            "ai_skills_export_package",
            "append_diagnostics",
            "export_diagnostics",
        ]),
    ))
    .expect("failed to build Tauri command permissions")
}
