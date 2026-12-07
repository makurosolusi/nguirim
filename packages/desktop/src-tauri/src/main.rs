// nguirim desktop shell: tray-resident Tauri app that drives the `nguirim-cli bridge` sidecar.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod bridge;
mod selftest;
mod tray;
mod window;

use std::time::Instant;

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
            // Tray-resident: closing the last window must not quit; only an explicit exit(code) does.
            tauri::RunEvent::ExitRequested { api, code, .. } if code.is_none() => {
                api.prevent_exit()
            }
            tauri::RunEvent::Exit => bridge::kill_all(app),
            _ => {}
        });
}
