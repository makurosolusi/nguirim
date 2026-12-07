//! File-manager helpers and native pickers. Paths come from the UI, so every one is checked first
//! and never logged.
use std::path::{Path, PathBuf};
use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

/// Directory extensions the OS treats as launchable bundles: opening one would run code, not browse.
const BUNDLE_EXTS: [&str; 12] = [
    "app", "bundle", "framework", "plugin", "pkg", "kext", "appex", "prefpane", "workflow", "saver",
    "xpc", "wdgt",
];

fn is_bundle(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| BUNDLE_EXTS.iter().any(|b| e.eq_ignore_ascii_case(b)))
}

/// An absolute path that exists, resolved through symlinks. `dunce` drops the Windows `\\\\?\\` verbatim
/// prefix, which Explorer and `open` reject.
fn existing_abs(path: &str) -> Result<PathBuf, String> {
    let p = Path::new(path);
    if !p.is_absolute() {
        return Err("path must be absolute".into());
    }
    dunce::canonicalize(p).map_err(|_| "path does not exist".to_string())
}

/// A real, non-bundle directory.
fn browsable_dir(path: &str) -> Result<PathBuf, String> {
    let p = existing_abs(path)?;
    if !p.is_dir() {
        return Err("path is not a folder".into());
    }
    if is_bundle(&p) {
        return Err("path is an application bundle, not a folder".into());
    }
    Ok(p)
}

/// Shows a file or folder in Finder / Explorer / the file manager.
pub fn reveal_path(app: &AppHandle, path: &str) -> Result<(), String> {
    let p = existing_abs(path)?;
    app.opener().reveal_item_in_dir(&p).map_err(|e| format!("reveal: {e}"))
}

#[tauri::command]
pub fn reveal(app: AppHandle, path: String) -> Result<(), String> {
    reveal_path(&app, &path)
}

#[tauri::command]
pub fn open_folder(app: AppHandle, path: String) -> Result<(), String> {
    let p = browsable_dir(&path)?;
    // macOS: ask Finder explicitly, so a directory is browsed and never launched by its own handler.
    let with = if cfg!(target_os = "macos") { Some("Finder") } else { None };
    app.opener().open_path(p.to_string_lossy(), with).map_err(|e| format!("open folder: {e}"))
}

fn to_strings(paths: Vec<tauri_plugin_dialog::FilePath>) -> Vec<String> {
    paths
        .into_iter()
        .filter_map(|p| p.into_path().ok())
        .map(|p| p.to_string_lossy().into_owned())
        .collect()
}

/// Native file picker; empty when cancelled.
#[tauri::command]
pub async fn pick_files(app: AppHandle) -> Vec<String> {
    app.dialog().file().blocking_pick_files().map(to_strings).unwrap_or_default()
}

/// Native folder picker for sending a folder; `None` when cancelled.
#[tauri::command]
pub async fn pick_folder(app: AppHandle) -> Option<String> {
    app.dialog().file().blocking_pick_folder().map(|p| to_strings(vec![p])).and_then(first)
}

/// Native folder picker for the download destination (can create a folder); `None` when cancelled.
#[tauri::command]
pub async fn pick_dest(app: AppHandle) -> Option<String> {
    app.dialog().file().set_can_create_directories(true).blocking_pick_folder().map(|p| to_strings(vec![p])).and_then(first)
}

fn first(mut v: Vec<String>) -> Option<String> {
    if v.is_empty() { None } else { Some(v.swap_remove(0)) }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("nguirim-files-{}-{name}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        d.canonicalize().unwrap()
    }

    #[test]
    fn rejects_relative_and_missing_paths() {
        assert!(existing_abs("relative/x").is_err());
        assert!(existing_abs("").is_err());
        assert!(existing_abs("/nguirim/definitely/missing").is_err());
    }

    #[test]
    fn open_folder_accepts_plain_directories_only() {
        let dir = scratch("plain");
        let file = dir.join("f.txt");
        std::fs::write(&file, b"x").unwrap();
        assert!(browsable_dir(dir.to_str().unwrap()).is_ok());
        assert!(browsable_dir(file.to_str().unwrap()).is_err());
    }

    #[test]
    fn open_folder_refuses_bundles_even_through_a_symlink() {
        let root = scratch("bundle");
        let app = root.join("Evil.APP");
        std::fs::create_dir_all(&app).unwrap();
        assert!(browsable_dir(app.to_str().unwrap()).is_err());
        #[cfg(unix)]
        {
            let link = root.join("innocent");
            std::os::unix::fs::symlink(&app, &link).unwrap();
            assert!(browsable_dir(link.to_str().unwrap()).is_err());
        }
    }

    #[test]
    fn reveal_accepts_files_and_folders() {
        let dir = scratch("reveal");
        assert!(existing_abs(dir.to_str().unwrap()).is_ok());
    }

    #[test]
    fn first_takes_the_head_or_none() {
        assert_eq!(first(vec![]), None);
        assert_eq!(first(vec!["a".into(), "b".into()]), Some("a".into()));
    }
}
