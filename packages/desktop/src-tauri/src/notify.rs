//! OS notifications: an Accept/Decline prompt for incoming offers and a "Received" note.
//! Tapping a notification body only opens the window (or reveals the file); it never accepts.
use crate::{bridge, files, window};
use serde::Serialize;
use std::path::Path;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_notification::{Action, ActionType, NotificationExt};

const OFFER_TYPE: &str = "offer";
const ACCEPT: &str = "accept";
const DECLINE: &str = "decline";
const TAP: &str = "tap";

/// What the user can still act on: the newest notification wins (one slot, not one per transfer).
#[derive(Default)]
pub struct Pending(Mutex<Option<Target>>);

#[derive(Clone, Debug, PartialEq)]
enum Target {
    Offer(String),
    Reveal(String),
}

/// A notification to show, decided from one bridge stdout line.
#[derive(Debug, PartialEq)]
enum Notice {
    Offer { title: String },
    Received { title: String, reveal: String },
}

/// What an action click does.
#[derive(Debug, PartialEq)]
enum Reaction {
    /// Write this protocol line to the transfer and tell the UI.
    Answer { id: String, action: &'static str },
    Reveal(String),
    OpenWindow,
    Nothing,
}

fn human_size(bytes: u64) -> String {
    const UNITS: [&str; 4] = ["B", "KB", "MB", "GB"];
    let mut value = bytes as f64;
    let mut unit = 0;
    while value >= 1000.0 && unit < UNITS.len() - 1 {
        value /= 1000.0;
        unit += 1;
    }
    if unit == 0 { format!("{bytes} B") } else { format!("{value:.1} {}", UNITS[unit]) }
}

/// `Some` when the line deserves a notification. `visible` = window shown and focused: then the UI
/// already shows the offer, so nothing is posted.
fn decide(line: &str, visible: bool) -> Option<Notice> {
    if visible {
        return None;
    }
    let v: serde_json::Value = serde_json::from_str(line).ok()?;
    match v["t"].as_str()? {
        "offer" => {
            let o = &v["offer"];
            let name = o["name"].as_str()?;
            let bytes = o["size"].as_u64().or_else(|| o["bytes"].as_u64())?;
            Some(Notice::Offer { title: format!("Incoming: {name} ({})", human_size(bytes)) })
        }
        "done" if v["declined"].is_null() && v["cancelled"].is_null() => {
            let items = v["items"].as_array()?;
            let first = items.first()?.as_str()?;
            let name = Path::new(first).file_name()?.to_string_lossy().into_owned();
            let title = match items.len() {
                1 => format!("Received {name}"),
                n => format!("Received {name} and {} more", n - 1),
            };
            Some(Notice::Received { title, reveal: first.to_owned() })
        }
        _ => None,
    }
}

/// Maps a clicked action to a reaction. Only the explicit `accept` button accepts.
fn react(action: &str, pending: Option<&Target>) -> Reaction {
    match (action, pending) {
        (ACCEPT, Some(Target::Offer(id))) => Reaction::Answer { id: id.clone(), action: ACCEPT },
        (DECLINE, Some(Target::Offer(id))) => Reaction::Answer { id: id.clone(), action: DECLINE },
        (TAP, Some(Target::Reveal(path))) => Reaction::Reveal(path.clone()),
        (TAP, _) => Reaction::OpenWindow,
        _ => Reaction::Nothing,
    }
}

#[derive(Serialize, Clone)]
struct ActionPayload<'a> {
    id: &'a str,
    action: &'a str,
}

fn window_in_front(app: &AppHandle) -> bool {
    app.get_webview_window(window::MAIN)
        .is_some_and(|w| w.is_visible().unwrap_or(false) && w.is_focused().unwrap_or(false))
}

/// Registers the Accept/Decline action type and the click handler. Call once from `setup`.
pub fn init(app: &AppHandle) -> tauri_plugin_notification::Result<()> {
    let n = app.notification();
    n.register_action_types(vec![ActionType::builder(OFFER_TYPE)
        .actions(vec![
            Action::builder(ACCEPT, "Accept").build(),
            Action::builder(DECLINE, "Decline").build(),
        ])
        .build()])?;
    let handle = app.clone();
    n.on_action(move |performed| {
        let slot = handle.state::<Pending>();
        let mut pending = slot.0.lock().unwrap_or_else(|e| e.into_inner());
        let reaction = react(performed.action_id(), pending.as_ref());
        if !matches!(reaction, Reaction::Nothing | Reaction::OpenWindow) {
            *pending = None;
        }
        drop(pending);
        match reaction {
            Reaction::Answer { id, action } => {
                let line = format!("{{\"t\":\"{action}\"}}");
                if bridge::write_line(&handle, &id, &line).is_ok() {
                    let _ = handle.emit("notification-action", ActionPayload { id: &id, action });
                }
            }
            Reaction::Reveal(path) => {
                let _ = files::reveal_path(&handle, &path);
            }
            Reaction::OpenWindow => window::open(&handle, None),
            Reaction::Nothing => {}
        }
    })
}

/// Called for every bridge stdout line of transfer `id`.
pub fn on_line(app: &AppHandle, id: &str, line: &str) {
    let Some(notice) = decide(line, window_in_front(app)) else { return };
    let (title, target, with_actions) = match notice {
        Notice::Offer { title } => (title, Target::Offer(id.to_owned()), true),
        Notice::Received { title, reveal } => (title, Target::Reveal(reveal), false),
    };
    *app.state::<Pending>().0.lock().unwrap_or_else(|e| e.into_inner()) = Some(target);
    let mut builder = app.notification().builder().title(title);
    if with_actions {
        builder = builder.action_type_id(OFFER_TYPE);
    }
    if let Err(e) = builder.show() {
        eprintln!("nguirim: notification failed: {e}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const OFFER: &str = r#"{"t":"offer","offer":{"kind":"files","name":"a.zip","fileCount":1,"bytes":1500000}}"#;

    #[test]
    fn offer_notifies_only_when_the_window_is_not_in_front() {
        assert_eq!(
            decide(OFFER, false),
            Some(Notice::Offer { title: "Incoming: a.zip (1.5 MB)".into() })
        );
        assert_eq!(decide(OFFER, true), None);
    }

    #[test]
    fn display_size_wins_over_stream_bytes() {
        let line = r#"{"t":"offer","offer":{"kind":"text","name":"Text","fileCount":0,"bytes":900,"size":12}}"#;
        assert_eq!(decide(line, false), Some(Notice::Offer { title: "Incoming: Text (12 B)".into() }));
    }

    #[test]
    fn done_notifies_with_the_first_item_to_reveal() {
        let line = r#"{"t":"done","items":["/tmp/x/a.zip","/tmp/x/b.txt"]}"#;
        assert_eq!(
            decide(line, false),
            Some(Notice::Received {
                title: "Received a.zip and 1 more".into(),
                reveal: "/tmp/x/a.zip".into()
            })
        );
    }

    #[test]
    fn other_lines_stay_silent() {
        for line in [
            r#"{"t":"progress"}"#,
            r#"{"t":"done","declined":true}"#,
            r#"{"t":"done","cancelled":true,"items":["/a"]}"#,
            r#"{"t":"done"}"#,
            "not json",
        ] {
            assert_eq!(decide(line, false), None, "{line}");
        }
    }

    #[test]
    fn tapping_never_accepts() {
        let offer = Target::Offer("t1".into());
        assert_eq!(react(TAP, Some(&offer)), Reaction::OpenWindow);
        assert_eq!(react(TAP, None), Reaction::OpenWindow);
        assert_eq!(react(ACCEPT, Some(&offer)), Reaction::Answer { id: "t1".into(), action: "accept" });
        assert_eq!(react(DECLINE, Some(&offer)), Reaction::Answer { id: "t1".into(), action: "decline" });
    }

    #[test]
    fn answers_need_a_pending_offer_and_taps_reveal_received_files() {
        let reveal = Target::Reveal("/tmp/a".into());
        assert_eq!(react(ACCEPT, Some(&reveal)), Reaction::Nothing);
        assert_eq!(react(ACCEPT, None), Reaction::Nothing);
        assert_eq!(react(TAP, Some(&reveal)), Reaction::Reveal("/tmp/a".into()));
        assert_eq!(react("bogus", Some(&Target::Offer("t".into()))), Reaction::Nothing);
    }
}
