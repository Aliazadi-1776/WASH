//! OpenSSH invokes this executable as askpass; replies go only to its private pipe.
#[cfg(unix)]
use crate::credentials::MAX_PASSWORD;
use crate::credentials::{self, Binding};
#[cfg(unix)]
use std::io::Read;
use std::io::Write;
#[cfg(not(windows))]
use zeroize::Zeroizing;

#[cfg(windows)]
#[path = "askpass_windows.rs"]
mod windows;
#[cfg(windows)]
pub use windows::Ticket;
#[cfg(not(windows))]
pub struct Ticket(std::path::PathBuf);
#[cfg(not(windows))]
impl Ticket {
    pub fn new() -> Result<Self, String> {
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            let mut random = [0u8; 16];
            std::fs::File::open("/dev/urandom")
                .and_then(|mut f| f.read_exact(&mut random))
                .map_err(|_| "Cannot create a private password request.")?;
            let suffix = random
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect::<String>();
            let path = std::env::temp_dir().join(format!("wash-auth-{suffix}"));
            std::fs::DirBuilder::new()
                .mode(0o700)
                .create(&path)
                .map_err(|_| "Cannot create a private password request.")?;
            Ok(Self(path))
        }
        #[cfg(not(unix))]
        {
            Err("Saved passwords currently require a Linux desktop keyring.".into())
        }
    }
    pub fn marker(&self) -> std::path::PathBuf {
        self.0.join("used")
    }
}
#[cfg(not(windows))]
impl Drop for Ticket {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(self.marker());
        let _ = std::fs::remove_dir(&self.0);
    }
}
fn claim_once() -> bool {
    let Some(path) = std::env::var_os("WASH_ASKPASS_ONCE") else {
        return false;
    };
    claim_path(std::path::Path::new(&path))
}
fn claim_path(path: &std::path::Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::{MetadataExt, OpenOptionsExt, PermissionsExt};
        let Some(parent) = path.parent() else {
            return false;
        };
        let Ok(info) = std::fs::symlink_metadata(parent) else {
            return false;
        };
        if !info.is_dir()
            || info.uid() != unsafe { libc::getuid() }
            || info.permissions().mode() & 0o077 != 0
            || path.file_name().is_none_or(|n| n != "used")
        {
            return false;
        }
        std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC)
            .open(path)
            .is_ok()
    }
    #[cfg(windows)]
    {
        windows::claim(path)
    }
    #[cfg(not(any(unix, windows)))]
    {
        let _ = path;
        false
    }
}

pub fn invoked() -> Option<bool> {
    let profile = std::env::var("WASH_ASKPASS_PROFILE").ok()?;
    Some(run(profile).is_ok())
}
fn run(profile: String) -> Result<(), ()> {
    let prompt = std::env::args().nth(1).ok_or(())?;
    let endpoint = std::env::var("WASH_ASKPASS_ENDPOINT").map_err(|_| ())?;
    if profile.len() > 64 || endpoint.len() > 16384 || prompt.len() > 16384 {
        return Err(());
    }
    let hint = std::env::var("SSH_ASKPASS_PROMPT").unwrap_or_default();
    if hint == "none" {
        eprintln!("{prompt}");
        return Ok(());
    }
    // Never answer host checks, permission prompts or MFA challenges with a password.
    let password_prompt = hint.is_empty() && is_password_prompt(&prompt) && claim_once();
    let answer = if password_prompt {
        credentials::lookup(&Binding { profile, endpoint })
            .or_else(|_| {
                eprintln!("WASH: saved password unavailable; enter it in this terminal.");
                read_tty(&prompt, false).map_err(|_| "Interactive password failed.".to_string())
            })
            .map_err(|_| ())?
    } else {
        read_tty(&prompt, !hint.is_empty() || prompt.contains("yes/no")).map_err(|_| ())?
    };
    if hint == "confirm" && answer.as_slice() != b"yes" {
        return Err(());
    }
    std::io::stdout().write_all(&answer).map_err(|_| ())?;
    std::io::stdout().write_all(b"\n").map_err(|_| ())
}
fn is_password_prompt(prompt: &str) -> bool {
    let prompt = prompt.trim_end();
    prompt.ends_with("'s password:")
}
#[cfg(unix)]
fn read_tty(prompt: &str, echo: bool) -> std::io::Result<Zeroizing<Vec<u8>>> {
    use std::{fs::OpenOptions, os::fd::AsRawFd};
    let mut tty = OpenOptions::new().read(true).write(true).open("/dev/tty")?;
    let fd = tty.as_raw_fd();
    let mut previous = std::mem::MaybeUninit::<libc::termios>::uninit();
    // This is the SSH child's PTY, never the outer host terminal.
    if unsafe { libc::tcgetattr(fd, previous.as_mut_ptr()) } != 0 {
        return Err(std::io::Error::last_os_error());
    }
    let previous = unsafe { previous.assume_init() };
    struct Restore(i32, libc::termios);
    impl Drop for Restore {
        fn drop(&mut self) {
            unsafe {
                libc::tcsetattr(self.0, libc::TCSANOW, &self.1);
            }
        }
    }
    let _restore = Restore(fd, previous);
    let mut settings = previous;
    settings.c_lflag |= libc::ICANON | libc::ISIG;
    if echo {
        settings.c_lflag |= libc::ECHO;
    } else {
        settings.c_lflag &= !(libc::ECHO | libc::ECHONL);
    }
    if unsafe { libc::tcsetattr(fd, libc::TCSANOW, &settings) } != 0 {
        return Err(std::io::Error::last_os_error());
    }
    tty.write_all(b"\r")?;
    tty.write_all(prompt.as_bytes())?;
    tty.flush()?;
    let mut reply = Zeroizing::new(Vec::with_capacity(MAX_PASSWORD));
    let mut byte = [0u8];
    loop {
        if tty.read(&mut byte)? == 0 {
            return Err(std::io::ErrorKind::UnexpectedEof.into());
        }
        if matches!(byte[0], b'\r' | b'\n') {
            break;
        }
        if reply.len() >= MAX_PASSWORD {
            return Err(std::io::ErrorKind::InvalidInput.into());
        }
        reply.push(byte[0]);
    }
    if !echo {
        tty.write_all(b"\n")?;
    }
    Ok(reply)
}
#[cfg(windows)]
use windows::read_tty;
#[cfg(not(any(unix, windows)))]
fn read_tty(_prompt: &str, _echo: bool) -> std::io::Result<Zeroizing<Vec<u8>>> {
    Err(std::io::ErrorKind::Unsupported.into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_recognized_password_prompts_can_use_saved_credentials() {
        assert!(is_password_prompt("root@example's password: "));
        assert!(!is_password_prompt("Password: "));
        for p in [
            "Enter OTP:",
            "Are you sure (yes/no)?",
            "Enter passphrase for key:",
            "Verification code:",
        ] {
            assert!(!is_password_prompt(p));
        }
    }
    #[test]
    #[cfg(unix)]
    fn saved_password_ticket_is_one_use_and_has_no_secret_contents() {
        let ticket = Ticket::new().unwrap();
        let path = ticket.marker();
        assert!(claim_path(&path));
        assert!(!claim_path(&path));
        assert!(std::fs::read(&path).unwrap().is_empty());
        drop(ticket);
        assert!(!path.exists());
    }
    #[test]
    #[cfg(windows)]
    fn windows_ticket_is_one_use_and_disappears_with_its_session() {
        let ticket = Ticket::new().unwrap();
        let marker = ticket.marker();
        assert!(claim_path(&marker));
        assert!(!claim_path(&marker));
        drop(ticket);
        assert!(!claim_path(&marker));
    }
    #[test]
    #[cfg(not(any(unix, windows)))]
    fn unsupported_saved_passwords_fail_explicitly() {
        assert!(Ticket::new().is_err());
    }
}
