//! macOS Finder Quick Action "Send with nguirim": an Automator workflow in `~/Library/Services` that
//! runs `open -a <this app> <files>`, which lands in `launch`. Installed by a Settings toggle.
#![cfg_attr(not(target_os = "macos"), allow(dead_code))] // helpers are exercised by tests everywhere
use std::path::{Path, PathBuf};
#[cfg(target_os = "macos")]
use tauri::AppHandle;

const INFO_PLIST: &str = include_str!("../macos/SendWithNguirim.workflow/Contents/Info.plist");
const DOCUMENT: &str = include_str!("../macos/SendWithNguirim.workflow/Contents/document.wflow");
const APP_PLACEHOLDER: &str = "__NGUIRIM_APP__";
const WORKFLOW_DIR: &str = "Library/Services/Send with nguirim.workflow";
const PBS: &str = "/System/Library/CoreServices/pbs";

/// The workflow document with `app_path` inside its shell step: quoted for bash (the path sits in
/// double quotes), then escaped for XML.
fn render_document(template: &str, app_path: &str) -> String {
    let mut shell = String::new();
    for c in app_path.chars() {
        if matches!(c, '\\' | '"' | '$' | '`') {
            shell.push('\\');
        }
        shell.push(c);
    }
    let xml = shell.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;");
    template.replace(APP_PLACEHOLDER, &xml)
}

/// `/Applications/nguirim.app` for an executable inside the bundle; `None` when run outside one (dev).
fn bundle_of(exe: &Path) -> Option<PathBuf> {
    exe.ancestors()
        .find(|p| p.extension().is_some_and(|e| e == "app"))
        .map(Path::to_path_buf)
}

fn workflow_dir() -> Result<PathBuf, String> {
    let home = std::env::var_os("HOME").ok_or("HOME is not set")?;
    Ok(Path::new(&home).join(WORKFLOW_DIR))
}

fn refresh_services() {
    // The Services list is cached; a failure only means the item shows up after the next login.
    if let Err(e) = std::process::Command::new(PBS).arg("-update").status() {
        eprintln!("nguirim: pbs -update failed: {e}");
    }
}

/// Writes `file` only when its content differs; true when it changed.
fn write_if_changed(file: &Path, content: &str) -> Result<bool, String> {
    if std::fs::read_to_string(file).is_ok_and(|old| old == content) {
        return Ok(false);
    }
    std::fs::write(file, content).map_err(|e| format!("write the Quick Action: {e}"))?;
    Ok(true)
}

fn install_at(dir: &Path, app: &Path) -> Result<bool, String> {
    let contents = dir.join("Contents");
    std::fs::create_dir_all(&contents).map_err(|e| format!("create the Quick Action folder: {e}"))?;
    let app = app.to_str().ok_or("the app path is not valid UTF-8")?;
    let a = write_if_changed(&contents.join("Info.plist"), INFO_PLIST)?;
    let b = write_if_changed(&contents.join("document.wflow"), &render_document(DOCUMENT, app))?;
    Ok(a || b)
}

#[cfg(target_os = "macos")]
fn app_bundle() -> Result<PathBuf, String> {
    let exe = std::env::current_exe().map_err(|e| format!("find the app: {e}"))?;
    bundle_of(&exe).ok_or_else(|| "the Quick Action needs the installed app, not a dev build".into())
}

/// Installs or removes the Quick Action.
#[cfg(target_os = "macos")]
#[tauri::command]
pub fn set_finder_action(on: bool) -> Result<(), String> {
    let dir = workflow_dir()?;
    if on {
        install_at(&dir, &app_bundle()?)?;
    } else if dir.exists() {
        std::fs::remove_dir_all(&dir).map_err(|e| format!("remove the Quick Action: {e}"))?;
    }
    refresh_services();
    Ok(())
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
pub fn set_finder_action(_on: bool) -> Result<(), String> {
    Err("the Quick Action is macOS only".into())
}

/// On launch: if the Quick Action is installed, point it at the app's current location.
#[cfg(target_os = "macos")]
pub fn refresh_on_launch(_app: &AppHandle) {
    let (Ok(dir), Ok(app)) = (workflow_dir(), app_bundle()) else { return };
    if !dir.exists() {
        return;
    }
    match install_at(&dir, &app) {
        Ok(true) => refresh_services(),
        Ok(false) => {}
        Err(e) => eprintln!("nguirim: {e}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn app_path_is_templated_into_the_shell_step() {
        let doc = render_document(DOCUMENT, "/Applications/nguirim.app");
        assert!(doc.contains(r#"open -a "/Applications/nguirim.app" "$@""#));
        assert!(!doc.contains(APP_PLACEHOLDER));
    }

    #[test]
    fn hostile_paths_are_escaped_for_bash_and_xml() {
        let doc = render_document(DOCUMENT, r#"/Apps/a"b$c`d&e<f.app"#);
        assert!(doc.contains(r#"open -a "/Apps/a\"b\$c\`d&amp;e&lt;f.app" "$@""#));
    }

    #[test]
    fn finds_the_bundle_of_the_executable() {
        let exe = Path::new("/Applications/nguirim.app/Contents/MacOS/nguirim-desktop");
        assert_eq!(bundle_of(exe), Some(PathBuf::from("/Applications/nguirim.app")));
        assert_eq!(bundle_of(Path::new("/x/target/debug/nguirim-desktop")), None);
    }

    #[test]
    fn install_writes_then_is_idempotent_and_follows_a_moved_app() {
        let dir = std::env::temp_dir().join(format!("nguirim-wf-{}", std::process::id()));
        let wf = dir.join("w.workflow");
        assert!(install_at(&wf, Path::new("/A/nguirim.app")).unwrap());
        assert!(!install_at(&wf, Path::new("/A/nguirim.app")).unwrap());
        assert!(install_at(&wf, Path::new("/B/nguirim.app")).unwrap());
        let doc = std::fs::read_to_string(wf.join("Contents/document.wflow")).unwrap();
        assert!(doc.contains("/B/nguirim.app") && !doc.contains("/A/"));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
