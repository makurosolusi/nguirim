// nguirim desktop shell: tray-resident Tauri app that drives the `nguirim-cli bridge` sidecar.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod bridge;
mod selftest;
mod tray;
mod window;

use std::time::Instant;
use tauri::Manager;

/// Tray-resident rule: only "the last window closed" keeps the app alive. An explicit exit code
/// (tray Quit) or a quit with windows still open (Cmd+Q, Dock Quit, logout) really quits.
fn keep_alive(code: Option<i32>, open_windows: usize) -> bool {
    code.is_none() && open_windows == 0
}

fn main() {
    if std::env::args().any(|a| a == "--self-test") {
        std::process::exit(selftest::run());
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .manage(bridge::Bridges::default())
        .manage(window::UiState::new(Instant::now()))
        .invoke_handler(tauri::generate_handler![
            window::ui_ready,
            bridge::transfer_start,
            bridge::transfer_write
        ])
        .setup(|app| {
            tray::build(app.handle())?;
            window::create_main(app.handle())?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("failed to build the nguirim desktop app")
        .run(|app, event| match event {
            tauri::RunEvent::ExitRequested { api, code, .. }
                if keep_alive(code, app.webview_windows().len()) =>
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
        assert!(keep_alive(None, 0));
        assert!(!keep_alive(None, 1)); // Cmd+Q / Dock Quit / logout
        assert!(!keep_alive(Some(0), 0)); // tray Quit
    }
}
