//! Tray icon and menu. Entries only open the window and tell the UI where to go (`navigate`).
use crate::window;
use tauri::menu::{Menu, MenuEvent, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::AppHandle;

const SEND: &str = "send";
const RECEIVE: &str = "receive";
const OPEN: &str = "open";
const QUIT: &str = "quit";

/// Maps a menu id to the `navigate` target (`None` = just open the window).
fn nav_target(id: &str) -> Option<&'static str> {
    match id {
        SEND => Some("send"),
        RECEIVE => Some("receive"),
        _ => None,
    }
}

fn on_menu(app: &AppHandle, event: MenuEvent) {
    let id = event.id().as_ref();
    match id {
        QUIT => app.exit(0),
        SEND | RECEIVE | OPEN => window::open(app, nav_target(id)),
        _ => {}
    }
}

pub fn build(app: &AppHandle) -> tauri::Result<()> {
    let menu = Menu::with_items(
        app,
        &[
            &MenuItem::with_id(app, SEND, "Send files…", true, None::<&str>)?,
            &MenuItem::with_id(app, RECEIVE, "Receive with code…", true, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, OPEN, "Open nguirim", true, None::<&str>)?,
            &MenuItem::with_id(app, QUIT, "Quit", true, None::<&str>)?,
        ],
    )?;
    let mut tray = TrayIconBuilder::with_id("main")
        .tooltip("nguirim")
        .menu(&menu)
        .on_menu_event(on_menu);
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn menu_ids_map_to_navigation() {
        assert_eq!(nav_target(SEND), Some("send"));
        assert_eq!(nav_target(RECEIVE), Some("receive"));
        assert_eq!(nav_target(OPEN), None);
    }
}
