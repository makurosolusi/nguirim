# nguirim desktop app

A window and a tray icon around the nguirim CLI. Same three-word codes, same end-to-end encryption, and it works with the web app and the CLI in both directions. Builds exist for macOS (arm64, x64), Windows (x64) and Linux (x64, `.deb`).

The builds are **not code-signed**, so your OS warns once on first launch. Only macOS arm64 has been tried on a real machine. Windows and Linux are built by CI and not tested yet.

![Send screen, light](../ASSETS_README/desktop-send-light.png)
![Send screen, dark](../ASSETS_README/desktop-send-dark.png)

## Install

Download the installer for your system from the [latest release](https://github.com/makurosolusi/nguirim/releases/latest) (`.dmg` for macOS, `.msi`/`-setup.exe` for Windows, `.deb` for Linux), or [build from source](#build-from-source).

### macOS

1. Open the `.dmg` and drag nguirim to **Applications**. Quick Actions and Open With need it there.
2. Open it once. macOS says it can't verify the app. On macOS 15 or newer: **System Settings > Privacy & Security**, scroll to the message about nguirim and click **Open Anyway**. On older macOS you can right-click the app and choose **Open**.
3. If macOS still refuses (for example the file came through a browser), remove the quarantine flag:

```sh
xattr -dr com.apple.quarantine /Applications/nguirim.app
```

### Windows (untested)

Run the installer. It installs for the current user only. If SmartScreen shows "Windows protected your PC", click **More info**, then **Run anyway**. Windows Firewall may ask about `nguirim-desktop.exe`; allow it on private networks.

### Linux (untested)

Only a `.deb` is built. Install it with:

```sh
sudo apt install ./nguirim_*.deb
```

## First run

nguirim shows a short welcome. It has a **Check** button for the local network. Run it: macOS asks once whether nguirim may use the local network (choose **Allow**), and Windows asks about the firewall. Asking now keeps the question out of your first transfer. Without it, transfers still work through the relay, just slower.

You can run the check again under **Settings > Local network**, and replay the welcome with **Show the welcome again**.

![Welcome](../ASSETS_README/desktop-onboarding-light.png)

## Send

Nothing is sent until you press Send. Every way below only fills the Send list.

- Drop files or folders on the window. On macOS you can also drop them on the Dock icon.
- Click **Choose files** or **Choose folder**, or press the shortcut below.
- Send text from the same screen.
- Right-click files and use **Open With > nguirim** (macOS, Windows, Linux).
- macOS: **Send with nguirim** in the Quick Actions menu. Turn it on under **Settings > System > Send with nguirim in Finder**. If it doesn't show up, tick it in **System Settings > Keyboard > Keyboard Shortcuts > Services > Files and Folders**. Open With always works.
- Windows: **Send with nguirim** in the Explorer right-click menu, added by the installer. On Windows 11 it sits under **Show more options**.

Then share the three-word code. A QR code and link appear when the relay is used. Keep nguirim open until the transfer ends.

![Code screen](../ASSETS_README/desktop-code-light.png)
![Progress, dark](../ASSETS_README/desktop-progress-dark.png)

The transfer line says "Local network" when it went direct, with no relay.

## Receive

1. Open the **Receive** tab (or tray icon > **Receive with code…**) and type the code.
2. Check the offer. **Saves to** shows the folder (default: Downloads); **Change** picks another before you accept.
3. Click **Accept** or **Decline**.

Nothing is written before you accept. Several files or a folder arrive in a new subfolder. When it's done, **Show in Finder** (Explorer, or folder on Linux) and **Open folder** are on the done screen.

If the window is hidden or in the background, an incoming offer shows a system notification with **Accept** and **Decline**. Clicking the notification itself only opens the window; it never accepts. A finished receive shows a "Received…" notification; click it to show the file.

![Offer](../ASSETS_README/desktop-offer-light.png)
![Done](../ASSETS_README/desktop-done-light.png)

Closing the window while a transfer runs hides it and the transfer continues. Closing the idle window leaves nguirim in the tray or menu bar. **Quit** in the tray menu stops it (so does ⌘Q on macOS).

## Recent transfers

The clock icon in the header lists the last 20 transfers on this computer, with a **Show** button for each. Codes are never stored. **Clear** empties the list.

## Settings

The gear icon opens Settings.

![Settings, dark](../ASSETS_README/desktop-settings-dark.png)

| Setting                                       | What it does                                                                    |
| --------------------------------------------- | ------------------------------------------------------------------------------- |
| Save received files to                        | Folder for received files. Default: Downloads.                                  |
| Offline transfers on the local network (Beta) | See below. Off by default.                                                      |
| Launch at login                               | Starts nguirim hidden in the tray or menu bar, ready to receive.                |
| Send with nguirim in Finder                   | macOS only. Installs the Quick Action.                                          |
| Local network                                 | Runs the connection check.                                                      |
| Advanced > Relay server                       | Use another relay. Empty means the default. Both devices must use the same one. |

### Offline transfers (Beta)

With this on, if the relay can't be reached (no internet), nguirim sends and receives with the same three-word code directly over the local network. It is still end-to-end encrypted. With it off, no internet gives "No internet. Both devices need internet, or turn on offline transfers in Settings."

Limits:

- Both devices need the desktop app with this setting on, on the same network (guest Wi-Fi that isolates devices won't work). The web app and CLI can't use it.
- No QR code or link, only the code.
- A code allows 3 wrong attempts; then it expires and the sender starts again.
- Anyone on the same network can end an offline code on purpose by making 3 bad attempts. Use it on networks you trust.
- The code expires after 10 minutes if unused.

Protocol details: [protocol.md section 11](protocol.md#11-offline-rendezvous-desktop-beta).

## Keyboard shortcuts

⌘ on macOS, Ctrl elsewhere. Press ⌘/ or Ctrl+/ in the app to see this list.

| Keys       | Action                                             |
| ---------- | -------------------------------------------------- |
| ⌘/Ctrl O   | Choose files to send                               |
| ⌘/Ctrl ⇧ O | Choose a folder to send                            |
| ⌘/Ctrl 1   | Send tab                                           |
| ⌘/Ctrl 2   | Receive tab                                        |
| ⌘/Ctrl C   | Copy the code (while sharing it)                   |
| Enter      | Receive with the typed code                        |
| Esc        | Cancel or decline before data flows, close a panel |
| ⌘/Ctrl ,   | Settings                                           |
| ⌘/Ctrl /   | Shortcut list                                      |
| ⌘/Ctrl W   | Hide the window (nguirim keeps running)            |

## Limits

- No dropping files on the tray icon (Tauri has no event for it). Use the window, or the Dock icon on macOS.
- Windows 11: the Explorer entry is under **Show more options**. A top-level entry needs a signed package.
- Linux: Open With only. No right-click verb.
- No auto-updater. To update, install the new build over the old one. **Settings** shows the version.
- The desktop version always equals the CLI version.
- Windows and Linux are untested on real machines.

## Build from source

Needs [Bun](https://bun.sh) and [Rust](https://rustup.rs). Build on the OS you build for.

```sh
bun install
bun run build:desktop                    # this machine
bun run build:desktop:darwin-arm64       # or darwin-x64, windows-x64, linux-x64
```

The build compiles the CLI as a sidecar, builds the UI, then runs Tauri. It fails if the installer is over 45 MB or the `.app` over 100 MB. Output is in `packages/desktop/src-tauri/target/<triple>/release/bundle/`:

| Target         | Rust triple                | Output                           |
| -------------- | -------------------------- | -------------------------------- |
| `darwin-arm64` | `aarch64-apple-darwin`     | `dmg/*.dmg`, `macos/nguirim.app` |
| `darwin-x64`   | `x86_64-apple-darwin`      | `dmg/*.dmg`, `macos/nguirim.app` |
| `windows-x64`  | `x86_64-pc-windows-msvc`   | `nsis/*.exe`                     |
| `linux-x64`    | `x86_64-unknown-linux-gnu` | `deb/*.deb`                      |

Linux also needs these packages:

```sh
sudo apt-get install -y libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf xdg-utils
```

Details of the OS entry points: [desktop-integration.md](desktop-integration.md). The CLI side of the app: [bridge-protocol.md](bridge-protocol.md).
