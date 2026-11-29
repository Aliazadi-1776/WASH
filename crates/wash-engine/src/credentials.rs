//! Passwords live in the desktop Secret Service. Only public bindings enter config/argv/env.
use crate::config::{model::Profile, store::Store};
use crate::ssh::{Auth, SshOptions};
use std::sync::atomic::{AtomicBool, Ordering};
use std::{
    io::{Read, Write},
    path::PathBuf,
    process::{Command, Stdio},
    time::{Duration, Instant},
};
use zeroize::Zeroizing;
static STOPPING: AtomicBool = AtomicBool::new(false);
pub fn cancel_pending() {
    STOPPING.store(true, Ordering::Release);
}

pub const MAX_PASSWORD: usize = 1023; // OpenSSH askpass's 1024-byte reply buffer.
const ERROR: &str = "Secure password storage failed. Unlock your desktop keyring and retry; install libsecret-tools if unavailable.";
pub struct Binding {
    pub profile: String,
    pub endpoint: String,
}

pub fn validate_password(value: &str) -> Result<(), String> {
    if value.is_empty() || value.len() > MAX_PASSWORD || value.chars().any(char::is_control) {
        Err("Password must contain 1–1023 UTF-8 bytes without control characters.".into())
    } else {
        Ok(())
    }
}
pub fn endpoint(options: &SshOptions) -> String {
    serde_json::to_string(&(
        &options.target,
        &options.user,
        &options.port,
        &options.config,
    ))
    .expect("public endpoint")
}
fn profile_endpoint(profile: &Profile) -> String {
    endpoint(&SshOptions {
        target: profile.target.clone(),
        user: profile.user.clone(),
        port: profile.port,
        config: profile.config.clone(),
        ..Default::default()
    })
}
pub fn for_connection(id: &str, options: &SshOptions) -> Result<Binding, String> {
    let config = Store::from_environment()?.load()?;
    let profile = config.profiles.iter().find(|p| p.id == id).ok_or(
        "Saved password profile no longer exists. Edit the server and save its password again.",
    )?;
    if options.auth != Auth::Password
        || profile.auth != Auth::Password
        || profile.credential.as_deref() != Some(id)
        || profile_endpoint(profile) != endpoint(options)
    {
        return Err("Saved password belongs to different connection settings. Edit this server and save its password again.".into());
    }
    Ok(Binding {
        profile: id.into(),
        endpoint: endpoint(options),
    })
}
pub fn save_profile(
    mut profile: Profile,
    password: Option<&str>,
    forget: bool,
) -> Result<crate::config::model::Config, String> {
    profile.validate()?;
    let store = Store::from_environment()?;
    let config = store.load()?; // Refuse invalid/future configuration before touching the vault.
    let previous = config.profiles.iter().find(|p| p.id == profile.id);
    if forget && password.is_some() {
        return Err("Choose saving or forgetting a password, not both.".into());
    }
    if let Some(previous) = previous.filter(|p| {
        p.credential.is_some()
            && (profile_endpoint(p) != profile_endpoint(&profile) || p.auth != profile.auth)
    }) {
        let endpoint = profile_endpoint(previous);
        tool("search", &previous.id, Some(&endpoint), None, None)?;
        tool("clear", &previous.id, Some(&endpoint), None, None)?;
    }
    if forget {
        forget_profile(&profile.id)?;
        profile.credential = None;
    } else if let Some(password) = password {
        validate_password(password)?;
        if profile.auth != Auth::Password {
            return Err("Choose Password authentication to save a password.".into());
        }
        tool(
            "store",
            &profile.id,
            Some(&profile_endpoint(&profile)),
            Some(&profile.name),
            Some(password),
        )?;
        profile.credential = Some(profile.id.clone());
    } else {
        // A reference cannot be copied/forged or silently reused for another endpoint.
        profile.credential = previous
            .filter(|p| {
                p.auth == Auth::Password
                    && profile.auth == Auth::Password
                    && profile_endpoint(p) == profile_endpoint(&profile)
            })
            .and_then(|p| p.credential.clone());
    }
    if STOPPING.load(Ordering::Acquire) {
        return Err("Password operation cancelled.".into());
    }
    store.save_profile(profile)
}
pub fn delete_profile(id: &str) -> Result<crate::config::model::Config, String> {
    let store = Store::from_environment()?;
    if store
        .load()?
        .profiles
        .iter()
        .any(|p| p.id == id && p.credential.is_some())
    {
        forget_profile(id)?;
    }
    store.delete_profile(id)
}
pub fn lookup(binding: &Binding) -> Result<Zeroizing<Vec<u8>>, String> {
    tool(
        "lookup",
        &binding.profile,
        Some(&binding.endpoint),
        None,
        None,
    )
}
fn forget_profile(id: &str) -> Result<(), String> {
    // Unlock matching items first; clear alone can skip locked items.
    tool("search", id, None, None, None)?;
    tool("clear", id, None, None, None)?;
    Ok(())
}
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
fn tool(
    action: &str,
    profile: &str,
    endpoint: Option<&str>,
    label: Option<&str>,
    password: Option<&str>,
) -> Result<Zeroizing<Vec<u8>>, String> {
    if cfg!(not(target_os = "linux")) {
        return Err("Saved passwords currently require Linux Secret Service. On Windows, use OpenSSH keys/agent or enter your password in the SSH pane.".into());
    }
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

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn validates_secret_size_without_trimming_spaces_or_accepting_controls() {
        assert!(validate_password("  café فارسی  ").is_ok());
        for value in [
            "".to_owned(),
            "a\nb".into(),
            "a\0b".into(),
            "x".repeat(1024),
        ] {
            assert!(validate_password(&value).is_err());
        }
    }
    #[test]
    fn endpoint_binding_changes_with_host_user_port_or_config() {
        let mut opts = SshOptions {
            target: "host".into(),
            ..Default::default()
        };
        let original = endpoint(&opts);
        opts.user = Some("root".into());
        assert_ne!(endpoint(&opts), original);
        opts.user = None;
        opts.port = Some(2222);
        assert_ne!(endpoint(&opts), original);
        opts.port = None;
        opts.config = Some("/tmp/config".into());
        assert_ne!(endpoint(&opts), original);
    }
}
