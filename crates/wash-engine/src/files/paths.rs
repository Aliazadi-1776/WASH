use super::model::{Error, Path, Result};
use std::path::PathBuf;
pub fn nonce() -> Result<String> {
    let mut bytes = [0u8; 16];
    #[cfg(unix)]
    {
        use std::io::Read;
        std::fs::File::open("/dev/urandom")?.read_exact(&mut bytes)?;
    }
    #[cfg(windows)]
    {
        use windows::Win32::Security::Cryptography::{
            BCRYPT_USE_SYSTEM_PREFERRED_RNG, BCryptGenRandom,
        };
        unsafe { BCryptGenRandom(None, &mut bytes, BCRYPT_USE_SYSTEM_PREFERRED_RNG) }
            .ok()
            .map_err(|_| Error::new("RANDOM", "Could not create a private temporary path."))?;
    }
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}
pub fn display(bytes: &[u8]) -> String {
    let mut remaining = bytes;
    let mut result = String::new();
    while !remaining.is_empty() {
        let (valid, invalid) = match std::str::from_utf8(remaining) {
            Ok(text) => (text, 0),
            Err(error) => {
                let valid = std::str::from_utf8(&remaining[..error.valid_up_to()]).unwrap();
                (
                    valid,
                    error
                        .error_len()
                        .unwrap_or(remaining.len() - error.valid_up_to()),
                )
            }
        };
        for c in valid.chars() {
            if c == '\\' {
                result.push_str("\\\\");
            } else if c.is_control()
                || matches!(c,'\u{061c}'|'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}'|'\u{200e}'|'\u{200f}')
            {
                result.extend(c.escape_default());
            } else {
                result.push(c);
            }
        }
        remaining = &remaining[valid.len()..];
        for byte in &remaining[..invalid] {
            result.push_str(&format!("\\x{byte:02x}"));
        }
        remaining = &remaining[invalid..];
    }
    result
}
pub fn text(path: &Path) -> String {
    match path {
        Path::Local(p) => {
            let value = display(p.as_os_str().as_encoded_bytes());
            if cfg!(windows) {
                value.replace("\\\\", "\\")
            } else {
                value
            }
        }
        Path::Remote { path, .. } => display(path),
    }
}
pub fn editable(path: &Path) -> Option<String> {
    let value = match path {
        Path::Local(p) => p.to_str()?,
        Path::Remote { path, .. } => std::str::from_utf8(path).ok()?,
    };
    if value.chars().any(char::is_control) {
        None
    } else {
        Some(value.into())
    }
}
pub fn component(name: &[u8]) -> Result<()> {
    if name.is_empty()
        || name == b"."
        || name == b".."
        || name.len() > 4096
        || name.iter().any(|b| matches!(b, 0 | b'/'))
    {
        return Err(Error::new(
            "INVALID_NAME",
            "Choose one filename, without NUL or a path separator.",
        ));
    }
    Ok(())
}
pub fn child(parent: &Path, name: &[u8]) -> Result<Path> {
    component(name)?;
    match parent {
        Path::Remote { context, path } => {
            let mut result = path.clone();
            if !result.ends_with(b"/") {
                result.push(b'/');
            }
            result.extend_from_slice(name);
            Ok(Path::Remote {
                context: *context,
                path: result,
            })
        }
        Path::Local(path) => {
            #[cfg(unix)]
            {
                use std::os::unix::ffi::OsStrExt;
                Ok(Path::Local(path.join(std::ffi::OsStr::from_bytes(name))))
            }
            #[cfg(windows)]
            {
                let value = std::str::from_utf8(name).map_err(|_| {
                    Error::new(
                        "INVALID_NAME",
                        "This remote filename cannot be represented on Windows.",
                    )
                })?;
                let stem = value.split('.').next().unwrap_or("").to_ascii_uppercase();
                if value.contains(['\\', ':', '*', '?', '"', '<', '>', '|'])
                    || value.chars().any(char::is_control)
                    || value.ends_with(['.', ' '])
                    || matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
                    || (stem.len() == 4
                        && (stem.starts_with("COM") || stem.starts_with("LPT"))
                        && matches!(stem.as_bytes()[3], b'1'..=b'9'))
                {
                    return Err(Error::new(
                        "INVALID_NAME",
                        "This filename is reserved or invalid on Windows. Choose another destination name.",
                    ));
                }
                Ok(Path::Local(path.join(value)))
            }
        }
    }
}
pub fn parent(path: &Path) -> Path {
    match path {
        Path::Local(p) => Path::Local(p.parent().unwrap_or(p).to_path_buf()),
        Path::Remote { context, path } => {
            let value = path.strip_suffix(b"/").unwrap_or(path);
            let cut = value.iter().rposition(|b| *b == b'/').unwrap_or(0);
            Path::Remote {
                context: *context,
                path: if cut == 0 {
                    b"/".to_vec()
                } else {
                    value[..cut].to_vec()
                },
            }
        }
    }
}
pub fn name(path: &Path) -> Result<Vec<u8>> {
    match path {
        Path::Local(p) => {
            let n = p.file_name().ok_or_else(|| {
                Error::new(
                    "ROOT",
                    "The filesystem root cannot be transferred, renamed or deleted.",
                )
            })?;
            #[cfg(unix)]
            {
                use std::os::unix::ffi::OsStrExt;
                Ok(n.as_bytes().to_vec())
            }
            #[cfg(windows)]
            {
                Ok(n.to_str()
                    .ok_or_else(|| Error::new("INVALID_NAME", "Filename is not valid Unicode."))?
                    .as_bytes()
                    .to_vec())
            }
        }
        Path::Remote { path, .. } => {
            let name = path.rsplit(|b| *b == b'/').next().unwrap_or_default();
            component(name)?;
            Ok(name.to_vec())
        }
    }
}
pub fn home() -> Result<Path> {
    let path = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })
        .ok_or_else(|| Error::new("HOME", "Cannot locate your home directory."))?;
    Ok(Path::Local(PathBuf::from(path)))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn preserves_names_and_escapes_only_display_controls() {
        let base = Path::Remote {
            context: 1,
            path: b"/home/user".to_vec(),
        };
        for name in [
            b"-file".as_slice(),
            b"a\n'b'",
            "فارسی.txt".as_bytes(),
            b"bad\xff",
        ] {
            assert!(child(&base, name).is_ok());
        }
        assert_eq!(display(b"a\n\x1b"), "a\\n\\u{1b}");
        for name in [b"..".as_slice(), b"a/b", b"a\0b"] {
            assert!(child(&base, name).is_err());
        }
    }
}
