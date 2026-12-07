//! Main window: created hidden, shown once the UI reports `ui_ready` (no white flash on cold start).
use std::sync::Mutex;
use std::time::Instant;
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

pub const MAIN: &str = "main";
const TIMING_ENV: &str = "NGUIRIM_DESKTOP_TIMING";

/// Process start time and a `navigate` target waiting for a freshly created window.
pub struct UiState {
    started: Instant,
    pending_nav: Mutex<Option<String>>,
}

impl UiState {
    pub fn new(started: Instant) -> Self {
        Self { started, pending_nav: Mutex::new(None) }
    }

    fn set_pending(&self, to: Option<String>) {
        *self.pending_nav.lock().unwrap_or_else(|e| e.into_inner()) = to;
    }

    fn take_pending(&self) -> Option<String> {
        self.pending_nav.lock().unwrap_or_else(|e| e.into_inner()).take()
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
}
