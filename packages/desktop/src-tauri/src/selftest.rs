//! `nguirim-desktop --self-test`: starts the bundled sidecar and checks its `ready` line. No window.
use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::time::Duration;

/// Protocol version this shell understands (docs/bridge-protocol.md).
const BRIDGE_PROTOCOL_VERSION: u64 = 1;
const READY_TIMEOUT: Duration = Duration::from_secs(10);

fn sidecar_path() -> Result<PathBuf, String> {
    let exe = std::env::current_exe().map_err(|e| format!("current_exe: {e}"))?;
    let dir = exe.parent().ok_or("executable has no parent directory")?;
    let name = if cfg!(windows) { "nguirim-cli.exe" } else { "nguirim-cli" };
    Ok(dir.join(name))
}

/// Accepts the first sidecar line only if it is `{"t":"ready","v":1,...}`.
pub fn check_ready(line: &str) -> Result<(), String> {
    let v: serde_json::Value =
        serde_json::from_str(line).map_err(|e| format!("first line is not JSON: {e}"))?;
    if v["t"] != "ready" {
        return Err(format!("first line is not `ready`: {line}"));
    }
    match v["v"].as_u64() {
        Some(BRIDGE_PROTOCOL_VERSION) => Ok(()),
        other => Err(format!("unsupported bridge protocol {other:?}, expected {BRIDGE_PROTOCOL_VERSION}")),
    }
}

fn first_line() -> Result<String, String> {
    let path = sidecar_path()?;
    let mut child = Command::new(&path)
        .arg("bridge")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("spawn {}: {e}", path.display()))?;
    let stdout = child.stdout.take().ok_or("sidecar stdout not captured")?;
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let mut line = String::new();
        let res = BufReader::new(stdout).read_line(&mut line).map(|_| line);
        let _ = tx.send(res);
    });
    let result = match rx.recv_timeout(READY_TIMEOUT) {
        Ok(Ok(line)) => Ok(line),
        Ok(Err(e)) => Err(format!("read sidecar stdout: {e}")),
        Err(_) => Err(format!("no ready line within {}s", READY_TIMEOUT.as_secs())),
    };
    drop(child.stdin.take()); // stdin EOF = cancel
    let _ = child.kill();
    let _ = child.wait();
    result
}

/// Returns the process exit code: 0 when the sidecar reported a compatible `ready`.
pub fn run() -> i32 {
    match first_line().and_then(|l| check_ready(l.trim()).map(|_| l)) {
        Ok(line) => {
            println!("self-test ok: {}", line.trim());
            0
        }
        Err(e) => {
            eprintln!("self-test failed: {e}");
            1
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_ready_v1() {
        assert!(check_ready(r#"{"t":"ready","v":1,"version":"0.1.0"}"#).is_ok());
    }

    #[test]
    fn rejects_other_versions_and_events() {
        assert!(check_ready(r#"{"t":"ready","v":2}"#).is_err());
        assert!(check_ready(r#"{"t":"ready"}"#).is_err());
        assert!(check_ready(r#"{"t":"error","v":1}"#).is_err());
        assert!(check_ready("not json").is_err());
    }
}
