// nguirim desktop shell: tray-resident Tauri app that drives the `nguirim-cli bridge` sidecar.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod autostart;
mod bridge;
mod files;
mod notify;
mod selftest;
mod tray;
mod window;

use std::time::Instant;
use tauri::Manager;

/// Tauri (tauri-runtime-wry 2.13) emits `ExitRequested { code: None }` only when a window was
/// destroyed and none is left, and tao's macOS Cmd+Q / Dock Quit goes straight to
/// `applicationWillTerminate` without it. So `window::on_event` flags a user close of the idle window,
/// and only that flagged case is kept alive. Verify Cmd+Q / Dock Quit at runtime.
///
/// Tray-resident rule: only "the user closed the last window" keeps the app alive. An explicit exit
/// code (tray Quit) or any exit nobody flagged as a window close (Cmd+Q, Dock Quit, logout, with or
/// without a window) really quits.
fn keep_alive(code: Option<i32>, last_window_closed: bool) -> bool {
    code.is_none() && last_window_closed
}

fn main() {
    if std::env::args().any(|a| a == "--self-test") {
        std::process::exit(selftest::run());
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(autostart::plugin())
        .on_window_event(window::on_event)
        .manage(bridge::Bridges::default())
        .manage(notify::Pending::default())
        .manage(window::UiState::new(Instant::now()))
        .invoke_handler(tauri::generate_handler![
            window::ui_ready,
            window::hide_window,
            bridge::transfer_start,
            bridge::transfer_write,
            files::reveal,
            files::open_folder,
            files::pick_files,
            files::pick_folder,
            files::pick_dest,
            autostart::set_launch_at_login
        ])
        .setup(|app| {
            tray::build(app.handle())?;
            notify::init(app.handle())?;
            if !autostart::started_hidden(std::env::args()) {
                window::create_main(app.handle())?;
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("failed to build the nguirim desktop app")
        .run(|app, event| match event {
            tauri::RunEvent::ExitRequested { api, code, .. }
                if keep_alive(code, app.state::<window::UiState>().take_last_closed()) =>
            {
                api.prevent_exit()
            }
            tauri::RunEvent::Exit => bridge::kill_all(app),
            _ => {}
        });
}

#[cfg(test)]
mod tests {
    use super::keep_alive;

    #[test]
    fn only_closing_the_last_window_keeps_the_app_alive() {
        assert!(keep_alive(None, true));
        assert!(!keep_alive(None, false)); // Cmd+Q / Dock Quit / logout
        assert!(!keep_alive(Some(0), true)); // tray Quit
    }
}
