//! 应用组装入口。业务能力在各模块实现，此处只注册状态、插件与命令。
mod ai_skills;
mod bilibili;
mod cli_tasks;
mod diagnostics;
mod error;
mod export;
mod files;
mod http;
mod jobs;
mod media;
mod runtime;
mod shell;
mod shell_path;
mod storage;
mod tasks;
mod window;
#[cfg(windows)]
mod windows_frame;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(jobs::Jobs::default())
        .manage(asoul_cut_core::bilibili::Bilibili::default())
        .plugin(
            tauri_plugin_window_state::Builder::new()
                .with_state_flags(window::STATE_FLAGS)
                .skip_initial_state("main")
                .build(),
        )
        .setup(move |app| {
            app.manage(http::Http::new()?);
            let paths = files::paths::initialize(app.handle())?;
            let diagnostics = diagnostics::initialize(&paths)?;
            diagnostics::install_panic_hook(diagnostics.clone());
            let ffmpeg = match media::tools::environment(app.handle()) {
                Ok(tools) => files::paths::display(&tools.bundled_directory),
                Err(error) => format!("不可用（{}）", error.message),
            };
            diagnostics.write(
                "INFO",
                "app.start",
                None,
                None,
                None,
                Some(&format!(
                    "version={} os={} arch={} ffmpeg={} logs={}",
                    env!("CARGO_PKG_VERSION"),
                    std::env::consts::OS,
                    std::env::consts::ARCH,
                    ffmpeg,
                    diagnostics.directory()
                )),
            );
            app.manage(paths);
            app.manage(diagnostics);
            let window = app
                .get_webview_window("main")
                .ok_or("main window was not created")?;
            window::initialize(&window)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            runtime::get_runtime_info,
            window::set_modal_open,
            window::set_window_backdrop,
            window::is_titlebar_native_ready,
            window::window_ready,
            jobs::reserve_job,
            jobs::cancel_job,
            jobs::release_job,
            bilibili::restore_login,
            bilibili::logout_login,
            bilibili::login_qr,
            bilibili::resolve_video,
            bilibili::resolve_playable,
            bilibili::resolve_collection,
            export::create_export_plan,
            export::match_batch_tracks,
            export::resolve_clip_boundaries,
            export::restore_task_input,
            export::export_task,
            tasks::create_download_task,
            tasks::pick_companion_subtitle,
            tasks::default_workspace_info,
            tasks::task_workspace_root,
            tasks::structural_portable_root,
            tasks::prepare_task_directory,
            tasks::load_download_history,
            tasks::save_download_history,
            tasks::next_download_task,
            tasks::transition_download_task,
            tasks::validate_task_withdrawal,
            tasks::remove_task_artifacts,
            files::known_directory,
            files::join_path,
            files::parent_directory,
            files::create_directory,
            files::read_text_file,
            files::write_text_file,
            files::read_binary_file,
            files::write_binary_file,
            files::path_exists,
            files::file_size,
            files::move_file,
            files::remove_path,
            files::restrict_path,
            files::read_directory,
            files::select_directory,
            files::save_text_file,
            storage::read_stored_data,
            storage::write_stored_data,
            shell::open_external_url,
            shell::open_directory,
            http::fetch_text,
            http::fetch_image,
            cli_tasks::cli_task_read,
            cli_tasks::cli_task_reveal_directory,
            cli_tasks::cli_task_list,
            cli_tasks::cli_task_counts,
            cli_tasks::cli_task_delete,
            shell_path::shell_path_status,
            shell_path::shell_path_configure,
            shell_path::shell_path_remove,
            ai_skills::ai_skills_status,
            ai_skills::ai_skills_export_package,
            diagnostics::append_diagnostics,
            diagnostics::export_diagnostics
        ])
        .run(tauri::generate_context!())
        .expect("failed to run A-SOUL Cut");
}
