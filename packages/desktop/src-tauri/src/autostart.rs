//! Launch at login. The login item starts the app with `--hidden`: tray only, no webview.
use tauri::AppHandle;
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};

/// Argument the login item passes; `launch::parse` reads it and `main` skips the window.
pub const HIDDEN_ARG: &str = "--hidden";

/// The autostart plugin, wired to launch with [`HIDDEN_ARG`].
pub fn plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, Some(vec![HIDDEN_ARG]))
}

#[tauri::command]
pub fn set_launch_at_login(app: AppHandle, on: bool) -> Result<(), String> {
    let manager = app.autolaunch();
    let result = if on { manager.enable() } else { manager.disable() };
    result.map_err(|e| format!("set launch at login: {e}"))
}
