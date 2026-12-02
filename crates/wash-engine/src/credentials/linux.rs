//! Secret Service provider. Passwords enter secret-tool on stdin only.
use super::{MAX_PASSWORD, STOPPING, validate_password};
use std::{
    io::{Read, Write},
    path::PathBuf,
    process::{Command, Stdio},
    sync::atomic::Ordering,
    time::{Duration, Instant},
};
use zeroize::Zeroizing;
const ERROR: &str = "Secure password storage failed. Unlock your desktop keyring and retry; install libsecret-tools if unavailable.";
fn executable() -> PathBuf {
    if let Some(path) = std::env::var_os("WASH_SECRET_TOOL") {
        return path.into();
    }
    let system = PathBuf::from("/usr/bin/secret-tool");
    if system.is_file() {
        return system;
    }
    if let Ok(engine) = std::env::current_exe()
        && let Some(root) = engine
            .parent()
            .and_then(|p| p.parent())
            .and_then(|p| p.parent())
    {
        let local = root.join("tools/secret-tool/usr/bin/secret-tool");
        if local.is_file() {
            return local;
        }
    }
    PathBuf::from("secret-tool")
}
pub(super) fn tool(
    action: &str,
    profile: &str,
    endpoint: Option<&str>,
    label: Option<&str>,
    password: Option<&str>,
) -> Result<Zeroizing<Vec<u8>>, String> {
    if STOPPING.load(Ordering::Acquire) {
        return Err("Password operation cancelled.".into());
    }
    let mut command = Command::new(executable());
    command.arg(action);
    if action == "search" {
        command.args(["--all", "--unlock"]);
    }
    if let Some(label) = label {
        command.arg(format!("--label=WASH SSH · {label}"));
    }
    command.args(["application", "wash-ssh", "profile", profile]);
    if let Some(endpoint) = endpoint {
        command.args(["endpoint", endpoint]);
    }
    let mut child = command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|_| ERROR.to_string())?;
    if let Some(password) = password {
        let result = child.stdin.as_mut().ok_or(ERROR).and_then(|stdin| {
            stdin
                .write_all(password.as_bytes())
                .and_then(|_| stdin.write_all(b"\n"))
                .map_err(|_| ERROR)
        });
        if result.is_err() {
            let _ = child.kill();
            let _ = child.wait();
            return Err(ERROR.into());
        }
    }
    child.stdin.take();
    let deadline = Instant::now() + Duration::from_secs(30);
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if Instant::now() < deadline && !STOPPING.load(Ordering::Acquire) => {
                std::thread::sleep(Duration::from_millis(20))
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(ERROR.into());
            }
        }
    };
    let mut bytes = Zeroizing::new(Vec::with_capacity(MAX_PASSWORD + 2));
    let limit = if action == "search" {
        65536
    } else {
        MAX_PASSWORD + 2
    };
    if let Some(stdout) = child.stdout.take() {
        stdout
            .take(limit as u64)
            .read_to_end(&mut bytes)
            .map_err(|_| ERROR.to_string())?;
    }
    let mut diagnostics = Zeroizing::new(Vec::new());
    if let Some(stderr) = child.stderr.take() {
        stderr
            .take(4096)
            .read_to_end(&mut diagnostics)
            .map_err(|_| ERROR.to_string())?;
    }
    let absent = matches!(action, "search" | "clear")
        && status.code() == Some(1)
        && bytes.is_empty()
        && diagnostics.is_empty();
    if !status.success() && !absent {
        return Err(ERROR.into());
    }
    if action == "lookup" {
        if bytes.last() == Some(&b'\n') {
            bytes.pop();
        }
        let value = std::str::from_utf8(&bytes).map_err(|_| ERROR.to_string())?;
        validate_password(value)?;
    }
    Ok(bytes)
}
