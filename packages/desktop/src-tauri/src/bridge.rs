//! Sidecar bridge: one `nguirim-cli bridge` process per transfer, JSON lines in and out.
//! Events to the UI: `bridge {id,line}` per stdout line and `bridge-exit {id,code}` once.
use serde::Serialize;
use std::collections::HashMap;
use std::sync::{Mutex, MutexGuard};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

/// `externalBin` name in tauri.conf.json (the compiled CLI).
const SIDECAR: &str = "nguirim-cli";
/// A transfer that has not exited this long after a `cancel` line is killed.
const CANCEL_GRACE: Duration = Duration::from_secs(3);
const MAX_ID_LEN: usize = 64;

struct Entry {
    pid: u32,
    child: CommandChild,
}

/// Running transfers by UI-chosen id.
#[derive(Default)]
pub struct Bridges(Mutex<HashMap<String, Entry>>);

impl Bridges {
    fn lock(&self) -> MutexGuard<'_, HashMap<String, Entry>> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// True while any transfer process is running (the window must then hide, not close).
    pub fn is_busy(&self) -> bool {
        !self.lock().is_empty()
    }

    /// Forgets the transfer if it is still the same process.
    fn remove_if(&self, id: &str, pid: u32) {
        let mut map = self.lock();
        if map.get(id).is_some_and(|e| e.pid == pid) {
            map.remove(id);
        }
    }

    /// Kills the transfer only if it is still the same process (ids may be reused later).
    fn kill_if(&self, id: &str, pid: u32) {
        let entry = {
            let mut map = self.lock();
            match map.get(id) {
                Some(e) if e.pid == pid => map.remove(id),
                _ => None,
            }
        };
        if let Some(e) = entry {
            let _ = e.child.kill();
        }
    }
}

#[derive(Serialize, Clone)]
struct LinePayload<'a> {
    id: &'a str,
    line: &'a str,
}

#[derive(Serialize, Clone)]
struct ExitPayload<'a> {
    id: &'a str,
    code: Option<i32>,
}

/// What one sidecar event means for the UI.
#[derive(Debug, PartialEq)]
enum Routed {
    Line(String),
    Exit(Option<i32>),
    Ignore,
}

/// stdout lines go to the UI; stderr (logs, no user data by protocol) and spawn errors are not forwarded.
fn route(ev: CommandEvent) -> Routed {
    match ev {
        CommandEvent::Stdout(b) => {
            let line = String::from_utf8_lossy(&b).trim_end_matches(['\r', '\n']).to_owned();
            if line.is_empty() { Routed::Ignore } else { Routed::Line(line) }
        }
        CommandEvent::Terminated(p) => Routed::Exit(p.code),
        _ => Routed::Ignore,
    }
}

fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= MAX_ID_LEN
        && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// `-s <server> bridge`, or just `bridge` for the default relay.
fn sidecar_args(server: &str) -> Result<Vec<String>, String> {
    let server = server.trim();
    if server.is_empty() {
        return Ok(vec!["bridge".into()]);
    }
    if !(server.starts_with("http://") || server.starts_with("https://")) {
        return Err("server must be an http(s) URL".into());
    }
    Ok(vec!["-s".into(), server.into(), "bridge".into()])
}

/// One protocol line: no newline inside (the sidecar reads line by line).
fn check_line(line: &str) -> Result<(), String> {
    if line.contains(['\n', '\r']) {
        return Err("command must be a single line".into());
    }
    Ok(())
}

fn is_cancel(line: &str) -> bool {
    serde_json::from_str::<serde_json::Value>(line).is_ok_and(|v| v["t"] == "cancel")
}

fn is_answer(line: &str) -> bool {
    serde_json::from_str::<serde_json::Value>(line)
        .is_ok_and(|v| v["t"] == "accept" || v["t"] == "decline")
}

fn write(entry: &mut Entry, line: &str) -> Result<(), String> {
    entry
        .child
        .write(format!("{line}\n").as_bytes())
        .map_err(|e| format!("write to transfer: {e}"))
}

/// Starts a transfer process and sends it `command_line` (e.g. a `send` or `receive` command).
#[tauri::command]
pub fn transfer_start(
    app: AppHandle,
    state: State<Bridges>,
    id: String,
    server: String,
    command_line: String,
) -> Result<(), String> {
    if !valid_id(&id) {
        return Err("invalid transfer id".into());
    }
    check_line(&command_line)?;
    let args = sidecar_args(&server)?;
    if state.lock().contains_key(&id) {
        return Err(format!("transfer {id} is already running"));
    }
    let (mut rx, child) = app
        .shell()
        .sidecar(SIDECAR)
        .map_err(|e| format!("find sidecar {SIDECAR}: {e}"))?
        .args(args)
        .spawn()
        .map_err(|e| format!("start sidecar {SIDECAR}: {e}"))?;
    let mut entry = Entry { pid: child.pid(), child };
    if let Err(e) = write(&mut entry, &command_line) {
        let _ = entry.child.kill();
        return Err(e);
    }
    let pid = entry.pid;
    state.lock().insert(id.clone(), entry);

    tauri::async_runtime::spawn(async move {
        // None until Terminated arrives; the channel can also close without it.
        let mut code = None;
        while let Some(ev) = rx.recv().await {
            match route(ev) {
                Routed::Line(line) => {
                    crate::notify::on_line(&app, &id, &line);
                    let _ = app.emit("bridge", LinePayload { id: &id, line: &line });
                }
                Routed::Exit(c) => {
                    code = c;
                    break;
                }
                Routed::Ignore => {}
            }
        }
        app.state::<Bridges>().remove_if(&id, pid);
        app.state::<crate::notify::Pending>().clear_transfer(&id);
        let _ = app.emit("bridge-exit", ExitPayload { id: &id, code });
    });
    Ok(())
}

/// Writes one line to a running transfer; a `cancel` line arms the kill timer.
#[tauri::command]
pub fn transfer_write(
    app: AppHandle,
    state: State<Bridges>,
    id: String,
    line: String,
) -> Result<(), String> {
    check_line(&line)?;
    let pid = {
        let mut map = state.lock();
        let entry = map.get_mut(&id).ok_or_else(|| format!("no running transfer {id}"))?;
        write(entry, &line)?;
        entry.pid
    };
    if is_answer(&line) {
        app.state::<crate::notify::Pending>().clear_transfer(&id);
    }
    if is_cancel(&line) {
        std::thread::spawn(move || {
            std::thread::sleep(CANCEL_GRACE);
            app.state::<Bridges>().kill_if(&id, pid);
        });
    }
    Ok(())
}

/// Writes one protocol line to a running transfer (used by notification actions).
pub fn write_line(app: &AppHandle, id: &str, line: &str) -> Result<(), String> {
    check_line(line)?;
    let bridges = app.state::<Bridges>();
    let mut map = bridges.lock();
    let entry = map.get_mut(id).ok_or_else(|| format!("no running transfer {id}"))?;
    write(entry, line)
}

/// Kills every running transfer (app exit).
pub fn kill_all(app: &AppHandle) {
    let entries: Vec<Entry> = app.state::<Bridges>().lock().drain().map(|(_, e)| e).collect();
    for e in entries {
        let _ = e.child.kill();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tauri_plugin_shell::process::TerminatedPayload;

    #[test]
    fn stdout_becomes_a_trimmed_line() {
        let ev = CommandEvent::Stdout(b"{\"t\":\"ready\",\"v\":1}\r\n".to_vec());
        assert_eq!(route(ev), Routed::Line("{\"t\":\"ready\",\"v\":1}".into()));
    }

    #[test]
    fn blank_stdout_and_stderr_are_dropped() {
        assert_eq!(route(CommandEvent::Stdout(b"\n".to_vec())), Routed::Ignore);
        assert_eq!(route(CommandEvent::Stderr(b"log".to_vec())), Routed::Ignore);
    }

    #[test]
    fn termination_carries_the_exit_code() {
        let ev = CommandEvent::Terminated(TerminatedPayload { code: Some(2), signal: None });
        assert_eq!(route(ev), Routed::Exit(Some(2)));
    }

    #[test]
    fn detects_cancel_lines_only() {
        assert!(is_cancel(r#"{"t":"cancel"}"#));
        assert!(!is_cancel(r#"{"t":"accept"}"#));
        assert!(!is_cancel("cancel"));
    }

    #[test]
    fn detects_answer_lines() {
        assert!(is_answer(r#"{"t":"accept"}"#));
        assert!(is_answer(r#"{"t":"decline"}"#));
        assert!(!is_answer(r#"{"t":"cancel"}"#));
    }

    #[test]
    fn builds_sidecar_args() {
        assert_eq!(sidecar_args("").unwrap(), vec!["bridge"]);
        assert_eq!(
            sidecar_args(" https://relay.example ").unwrap(),
            vec!["-s", "https://relay.example", "bridge"]
        );
        assert!(sidecar_args("--evil").is_err());
        assert!(sidecar_args("file:///x").is_err());
    }

    #[test]
    fn validates_ids_and_lines() {
        assert!(valid_id("t-1_a"));
        assert!(!valid_id(""));
        assert!(!valid_id("a b"));
        assert!(!valid_id(&"x".repeat(MAX_ID_LEN + 1)));
        assert!(check_line("{}").is_ok());
        assert!(check_line("{}\n{}").is_err());
    }
}
