// SPIKE: do not merge into packages/
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tauri::{Emitter, Manager, State};
use tauri_plugin_notification::{Action, ActionType, NotificationExt};
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

struct App {
    started: Instant,
    child: Arc<Mutex<Option<CommandChild>>>,
}

/// Writes one JSON line to the sidecar's stdin.
fn write_line(child: &Arc<Mutex<Option<CommandChild>>>, line: &str) {
    if let Some(c) = child.lock().unwrap().as_mut() {
        let _ = c.write(format!("{line}\n").as_bytes());
    }
}

#[tauri::command]
fn ui_ready(state: State<App>) -> u128 {
    let ms = state.started.elapsed().as_millis();
    eprintln!("SPIKE window_ready_ms={ms}");
    ms
}

/// Spawns `nguirim-bridge` (externalBin) and forwards each stdout line to the webview as "bridge".
#[tauri::command]
fn bridge_spawn(app: tauri::AppHandle, state: State<App>) -> Result<u128, String> {
    spawn_bridge(&app, &state.child)
}

fn spawn_bridge(app: &tauri::AppHandle, slot: &Arc<Mutex<Option<CommandChild>>>) -> Result<u128, String> {
    let t0 = Instant::now();
    let (mut rx, child) = app
        .shell()
        .sidecar("nguirim-bridge")
        .map_err(|e| format!("sidecar lookup: {e}"))?
        .env("NGUIRIM_SERVER", std::env::var("NGUIRIM_SERVER").unwrap_or_else(|_| "http://127.0.0.1:18080".into()))
        .spawn()
        .map_err(|e| format!("sidecar spawn: {e}"))?;
    let spawn_ms = t0.elapsed().as_millis();
    *slot.lock().unwrap() = Some(child);
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        while let Some(ev) = rx.recv().await {
            match ev {
                CommandEvent::Stdout(b) => {
                    let line = String::from_utf8_lossy(&b).trim().to_string();
                    if line.contains("\"t\":\"ready\"") {
                        eprintln!("SPIKE sidecar_ready_ms={}", t0.elapsed().as_millis());
                    }
                    eprintln!("SPIKE bridge {line}");
                    if line.contains("\"t\":\"offer\"") {
                        let _ = handle
                            .notification()
                            .builder()
                            .title("Incoming file")
                            .body("Accept or decline?")
                            .action_type_id("offer")
                            .show();
                    }
                    let _ = handle.emit("bridge", line);
                }
                CommandEvent::Stderr(b) => eprintln!("SIDECAR stderr: {}", String::from_utf8_lossy(&b)),
                CommandEvent::Terminated(p) => {
                    let _ = handle.emit("bridge", format!("{{\"t\":\"exit\",\"code\":{:?}}}", p.code));
                }
                _ => {}
            }
        }
    });
    Ok(spawn_ms)
}

#[tauri::command]
fn bridge_write(line: String, state: State<App>) {
    write_line(&state.child, &line);
}

fn main() {
    let child: Arc<Mutex<Option<CommandChild>>> = Arc::new(Mutex::new(None));
    let for_action = child.clone();
    let for_ctl = child.clone();
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_notification::init())
        .manage(App { started: Instant::now(), child })
        .invoke_handler(tauri::generate_handler![ui_ready, bridge_spawn, bridge_write])
        .setup(move |app| {
            let n = app.notification();
            n.register_action_types(vec![ActionType::builder("offer")
                .actions(vec![
                    Action::builder("accept", "Accept").build(),
                    Action::builder("decline", "Decline").build(),
                ])
                .build()])?;
            let handle = app.handle().clone();
            n.on_action(move |a| {
                eprintln!("SPIKE notification_action={:?}", a);
                let id = a.action_id();
                let t = if id == "decline" { "decline" } else { "accept" };
                write_line(&for_action, &format!("{{\"t\":\"{t}\"}}"));
                let _ = handle.emit("bridge", format!("{{\"t\":\"notif_action\",\"id\":\"{id}\"}}"));
            })?;
            // SPIKE test hook: external driver appends JSON lines to $SPIKE_CTL (no webview needed).
            if let Ok(path) = std::env::var("SPIKE_CTL") {
                let app = app.handle().clone();
                let slot = for_ctl.clone();
                std::thread::spawn(move || {
                    let mut done = 0usize;
                    loop {
                        std::thread::sleep(std::time::Duration::from_millis(300));
                        let Ok(text) = std::fs::read_to_string(&path) else { continue };
                        let lines: Vec<&str> = text.lines().collect();
                        for l in lines.iter().skip(done) {
                            let v: serde_json::Value = serde_json::from_str(l).unwrap_or_default();
                            match v["a"].as_str() {
                                Some("spawn") => eprintln!("SPIKE spawn_ms={:?}", spawn_bridge(&app, &slot)),
                                Some("write") => write_line(&slot, &v["m"].to_string()),
                                Some("hide") => { if let Some(w) = app.get_webview_window("main") { let _ = w.hide(); } }
                                Some("show") => { if let Some(w) = app.get_webview_window("main") { let _ = w.show(); } }
                                Some("destroy") => { if let Some(w) = app.get_webview_window("main") { let _ = w.destroy(); } }
                                Some("recreate") => { let t = Instant::now(); let _ = tauri::WebviewWindowBuilder::new(&app, "main", tauri::WebviewUrl::App("index.html".into())).title("nguirim spike").build(); eprintln!("SPIKE recreate_ms={}", t.elapsed().as_millis()); }
                                Some("notify") => { let _ = app.notification().builder().title("Incoming file").body("Accept or decline?").action_type_id("offer").show(); }
                                Some("kill") => { if let Some(c) = slot.lock().unwrap().take() { let _ = c.kill(); } }
                                _ => {}
                            }
                        }
                        done = lines.len();
                    }
                });
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("tauri build")
        .run(|_app, ev| {
            // Tray-resident behaviour: destroying the last window must not quit the app.
            if let tauri::RunEvent::ExitRequested { api, code, .. } = ev {
                if code.is_none() { api.prevent_exit(); }
            }
        });
}
