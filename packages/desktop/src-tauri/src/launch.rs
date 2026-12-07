//! Entry points that hand files to the app (Finder / Explorer verbs, Open With, Dock drop, a second
//! launch). They only pre-fill the Send list: nothing here starts a transfer. Paths are validated and
//! never logged.
use crate::window;
use std::collections::HashSet;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};

const HIDDEN_ARG: &str = "--hidden";
const SEND_ARG: &str = "--send";
/// Ends option parsing, so a path that starts with `-` is still a path.
const END_OF_OPTIONS: &str = "--";

/// What the command line asked for.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Launch {
    /// Start without a window (login item).
    pub hidden: bool,
    /// Raw, unvalidated paths after `--send --`.
    pub send: Vec<String>,
}

/// Parses argv (without the program name): `--hidden`, and `--send -- <paths…>`. Unknown flags are ignored.
pub fn parse(args: impl IntoIterator<Item = String>) -> Launch {
    let mut launch = Launch::default();
    let mut it = args.into_iter();
    let mut send = false;
    while let Some(a) = it.next() {
        match a.as_str() {
            HIDDEN_ARG => launch.hidden = true,
            SEND_ARG => send = true,
            END_OF_OPTIONS => {
                if send {
                    launch.send = it.by_ref().collect();
                }
                break;
            }
            _ => {}
        }
    }
    launch
}

/// Keeps absolute paths that exist (a dangling symlink counts: `symlink_metadata`), once each.
pub fn valid_paths(raw: impl IntoIterator<Item = String>) -> Vec<String> {
    let mut seen = HashSet::new();
    raw.into_iter()
        .filter(|p| {
            let path = Path::new(p);
            path.is_absolute() && path.symlink_metadata().is_ok() && seen.insert(p.clone())
        })
        .collect()
}

/// Paths waiting for the UI to be ready to hear `prefill`.
#[derive(Default)]
pub struct Prefill {
    queue: Mutex<Vec<String>>,
    ready: AtomicBool,
}

impl Prefill {
    fn take(&self) -> Vec<String> {
        std::mem::take(&mut *self.queue.lock().unwrap_or_else(|e| e.into_inner()))
    }

    /// The window was destroyed: the next one must report `ui_ready` again before it gets events.
    pub fn window_gone(&self) {
        self.ready.store(false, Ordering::SeqCst);
    }
}

fn flush(app: &AppHandle) {
    let paths = app.state::<Prefill>().take();
    if !paths.is_empty() {
        let _ = app.emit_to(window::MAIN, "prefill", serde_json::json!({ "paths": paths }));
    }
}

/// Called from `ui_ready`: the UI listens now, so deliver what was queued.
pub fn on_ui_ready(app: &AppHandle) {
    app.state::<Prefill>().ready.store(true, Ordering::SeqCst);
    flush(app);
}

/// Validates `raw`, shows the window and pre-fills the Send list (queued until the UI is ready).
pub fn deliver(app: &AppHandle, raw: Vec<String>) {
    let paths = valid_paths(raw);
    if paths.is_empty() {
        return;
    }
    let state = app.state::<Prefill>();
    state.queue.lock().unwrap_or_else(|e| e.into_inner()).extend(paths);
    window::open(app, Some("send"));
    if state.ready.load(Ordering::SeqCst) {
        flush(app);
    }
}

/// Paths from `file://` URLs (macOS `RunEvent::Opened`); other schemes are dropped.
pub fn file_urls(urls: &[tauri::Url]) -> Vec<String> {
    urls.iter()
        .filter_map(|u| u.to_file_path().ok())
        .filter_map(|p| p.to_str().map(str::to_owned))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(a: &[&str]) -> Vec<String> {
        a.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn parses_send_paths_after_double_dash() {
        let l = parse(args(&["--send", "--", "/a", "-b", "--hidden", "/c"]));
        assert_eq!(l.send, args(&["/a", "-b", "--hidden", "/c"]));
        assert!(!l.hidden); // after `--` everything is a path
    }

    #[test]
    fn parses_hidden_and_ignores_unknown_flags() {
        assert!(parse(args(&["--hidden"])).hidden);
        let l = parse(args(&["--bogus", "--hidden", "/x"]));
        assert!(l.hidden && l.send.is_empty());
    }

    #[test]
    fn paths_without_send_or_double_dash_are_ignored() {
        assert!(parse(args(&["--", "/a"])).send.is_empty());
        assert!(parse(args(&["--send", "/a"])).send.is_empty());
    }

    #[test]
    fn keeps_absolute_existing_paths_only() {
        let dir = std::env::temp_dir().join(format!("nguirim-launch-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let dashed = dir.join("-dash.txt"); // a leading `-` is fine once the path is absolute
        std::fs::write(&dashed, "x").unwrap();
        let p = |p: &Path| p.to_str().unwrap().to_string();
        let got = valid_paths([
            p(&dashed),
            p(&dashed), // duplicate
            p(&dir.join("missing")),
            "relative/file.txt".into(),
            "-relative".into(),
        ]);
        assert_eq!(got, vec![p(&dashed)]);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn symlinks_count_even_when_dangling() {
        let dir = std::env::temp_dir().join(format!("nguirim-link-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let link = dir.join("link");
        std::os::unix::fs::symlink(dir.join("gone"), &link).unwrap();
        let s = link.to_str().unwrap().to_string();
        assert_eq!(valid_paths([s.clone()]), vec![s]);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn file_urls_drop_other_schemes() {
        let urls = [tauri::Url::parse("file:///tmp/a%20b").unwrap(), tauri::Url::parse("https://x.y/z").unwrap()];
        assert_eq!(file_urls(&urls), vec!["/tmp/a b".to_string()]);
    }
}
