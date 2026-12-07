//! Main window: created hidden, shown once the UI reports `ui_ready` (no white flash on cold start).
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Instant;
use crate::bridge::Bridges;
use tauri::{
    AppHandle, Emitter, Manager, State, Window, WindowEvent, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};

pub const MAIN: &str = "main";
const TIMING_ENV: &str = "NGUIRIM_DESKTOP_TIMING";

/// Process start time and a `navigate` target waiting for a freshly created window.
pub struct UiState {
    started: Instant,
    pending_nav: Mutex<Option<String>>,
    /// Set when the user closed the idle window (it is being destroyed, not hidden).
    last_closed: AtomicBool,
}

impl UiState {
    pub fn new(started: Instant) -> Self {
        Self { started, pending_nav: Mutex::new(None), last_closed: AtomicBool::new(false) }
    }

    /// True once per window close: tells `ExitRequested` this exit is only "last window closed".
    pub fn take_last_closed(&self) -> bool {
        self.last_closed.swap(false, Ordering::SeqCst)
    }

    fn set_pending(&self, to: Option<String>) {
        *self.pending_nav.lock().unwrap_or_else(|e| e.into_inner()) = to;
    }

    fn take_pending(&self) -> Option<String> {
        self.pending_nav.lock().unwrap_or_else(|e| e.into_inner()).take()
    }
}

/// Closing the window while a transfer runs hides it (the transfer keeps going); when idle it is destroyed.
fn hides_on_close(busy: bool) -> bool {
    busy
}

/// Window event hook: implements hide-on-close for the main window.
pub fn on_event(window: &Window, event: &WindowEvent) {
    if window.label() != MAIN {
        return;
    }
    let app = window.app_handle();
    if matches!(event, WindowEvent::Destroyed) {
        app.state::<crate::launch::Prefill>().window_gone();
        return;
    }
    let WindowEvent::CloseRequested { api, .. } = event else { return };
    if hides_on_close(app.state::<Bridges>().is_busy()) {
        api.prevent_close();
        let _ = window.hide();
    } else {
        app.state::<UiState>().last_closed.store(true, Ordering::SeqCst);
    }
}

/// Builds the hidden main window.
pub fn create_main(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    WebviewWindowBuilder::new(app, MAIN, WebviewUrl::App("index.html".into()))
        .title("nguirim")
        .inner_size(520.0, 640.0)
        .min_inner_size(420.0, 520.0)
        .visible(false)
        .build()
}

/// Shows the window (recreating it after a close) and asks the UI to go to `to`, if given.
pub fn open(app: &AppHandle, to: Option<&str>) {
    let state = app.state::<UiState>();
    if let Some(w) = app.get_webview_window(MAIN) {
        let _ = w.show();
        let _ = w.set_focus();
        if let Some(to) = to {
            let _ = app.emit_to(MAIN, "navigate", serde_json::json!({ "to": to }));
        }
        return;
    }
    state.set_pending(to.map(str::to_owned));
    if let Err(e) = create_main(app) {
        eprintln!("nguirim: could not create the window: {e}");
    }
}

/// Hides the main window (UI shortcut Cmd/Ctrl+W); transfers keep running.
#[tauri::command]
pub fn hide_window(app: AppHandle) {
    if let Some(w) = app.get_webview_window(MAIN) {
        let _ = w.hide();
    }
}

/// Called by the UI when it has rendered: reveals the window and delivers any pending `navigate`.
#[tauri::command]
pub fn ui_ready(app: AppHandle, state: State<UiState>) {
    if let Some(w) = app.get_webview_window(MAIN) {
        let _ = w.show();
        let _ = w.set_focus();
    }
    if std::env::var_os(TIMING_ENV).is_some_and(|v| v == "1") {
        eprintln!("window_ready_ms={}", state.started.elapsed().as_millis());
    }
    if let Some(to) = state.take_pending() {
        let _ = app.emit_to(MAIN, "navigate", serde_json::json!({ "to": to }));
    }
    crate::launch::on_ui_ready(&app);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hides_only_while_a_transfer_runs() {
        assert!(hides_on_close(true));
        assert!(!hides_on_close(false));
    }

    #[test]
    fn last_closed_flag_is_consumed_once() {
        let s = UiState::new(Instant::now());
        assert!(!s.take_last_closed());
        s.last_closed.store(true, Ordering::SeqCst);
        assert!(s.take_last_closed());
        assert!(!s.take_last_closed());
    }
}
