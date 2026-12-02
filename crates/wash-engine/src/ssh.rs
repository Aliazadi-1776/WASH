use serde::{Deserialize, Serialize};
use std::process::Command;

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Auth {
    #[default]
    Auto,
    Key,
    Agent,
    Password,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SshOptions {
    pub target: String,
    pub port: Option<u16>,
    pub user: Option<String>,
    pub identity: Option<String>,
    pub config: Option<String>,
    #[serde(default)]
    pub auth: Auth,
}

fn plain(value: &str, name: &str) -> Result<(), String> {
    if value.is_empty() || value.chars().any(char::is_control) {
        return Err(format!(
            "{name} must be nonempty and contain no control characters"
        ));
    }
    Ok(())
}

impl SshOptions {
    pub fn args(&self) -> Result<Vec<String>, String> {
        plain(&self.target, "SSH target")?;
        if self.target.starts_with('-') || self.target.chars().any(char::is_whitespace) {
            return Err(
                "SSH target must be a hostname, user@host, IP address or config alias".into(),
            );
        }
        if self.port == Some(0) {
            return Err("SSH port must be between 1 and 65535".into());
        }
        // OpenSSH escapes are disabled so ~. cannot bypass the pane's lifecycle.
        // Host-key and authentication settings remain owned by OpenSSH/config.
        let mut args = vec!["-tt".into(), "-e".into(), "none".into()];
        let identity = match self.auth {
            Auth::Auto | Auth::Key => &self.identity,
            _ => &None,
        };
        for (flag, value) in [("-F", &self.config), ("-l", &self.user), ("-i", identity)] {
            if let Some(value) = value {
                plain(value, flag)?;
                args.extend([flag.into(), value.clone()]);
            }
        }
        match self.auth {
            Auth::Auto => {}
            Auth::Key => {
                if self.identity.is_none() {
                    return Err("Choose an identity file for key authentication.".into());
                }
                args.extend([
                    "-o".into(),
                    "IdentitiesOnly=yes".into(),
                    "-o".into(),
                    "PreferredAuthentications=publickey".into(),
                ]);
            }
            Auth::Agent => args.extend([
                "-o".into(),
                "IdentityFile=none".into(),
                "-o".into(),
                "IdentitiesOnly=no".into(),
                "-o".into(),
                "PreferredAuthentications=publickey".into(),
            ]),
            Auth::Password => args.extend([
                "-o".into(),
                "PreferredAuthentications=password,keyboard-interactive".into(),
                "-o".into(),
                "PubkeyAuthentication=no".into(),
            ]),
        }
        if let Some(port) = self.port {
            args.extend(["-p".into(), port.to_string()]);
        }
        args.extend(["--".into(), self.target.clone()]);
        Ok(args)
    }
}

pub fn detect(executable: &str) -> Result<String, String> {
    let output = Command::new(executable).arg("-V").output().map_err(|_| {
        "OpenSSH is unavailable. Install openssh-client or set WASH_SSH to its executable path."
            .to_string()
    })?;
    let version = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if !output.status.success() || !version.starts_with("OpenSSH_") {
        return Err("WASH requires an OpenSSH client; check WASH_SSH or your PATH.".into());
    }
    Ok(version)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn constructs_arguments_without_a_shell_and_preserves_aliases() {
        let opts = SshOptions {
            target: "production".into(),
            port: Some(2222),
            user: Some("deploy".into()),
            identity: Some("/keys/team key".into()),
            ..Default::default()
        };
        let args = opts.args().unwrap();
        assert!(args.windows(2).any(|w| w == ["-i", "/keys/team key"]));
        assert_eq!(&args[args.len() - 2..], ["--", "production"]);
        assert!(
            !args
                .iter()
                .any(|v| v.contains("StrictHostKeyChecking") || v.contains("sshpass"))
        );
    }

    #[test]
    fn rejects_option_injection_and_controls() {
        for target in ["-oProxyCommand=evil", "host\ncommand", "host command", ""] {
            assert!(
                SshOptions {
                    target: target.into(),
                    ..Default::default()
                }
                .args()
                .is_err()
            );
        }
    }

    #[test]
    fn authentication_choices_use_openssh_and_never_accept_a_password_value() {
        let mut opts = SshOptions {
            target: "host".into(),
            auth: Auth::Key,
            ..Default::default()
        };
        assert!(opts.args().is_err());
        opts.identity = Some("/keys/team".into());
        let args = opts.args().unwrap();
        assert!(args.iter().any(|a| a == "IdentitiesOnly=yes"));
        opts.auth = Auth::Password;
        let args = opts.args().unwrap();
        assert!(args.iter().any(|a| a == "PubkeyAuthentication=no"));
        assert!(!args.iter().any(|a| a == "-i"));
        opts.auth = Auth::Agent;
        let args = opts.args().unwrap();
        assert!(args.iter().any(|a| a == "IdentityFile=none"));
        assert!(!args.iter().any(|a| a == "-i"));
    }
}
