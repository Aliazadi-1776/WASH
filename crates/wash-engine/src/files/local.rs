use super::model::{Error, FileKind, Metadata, Result};
use std::{
    fs::{self, File, OpenOptions},
    io::{Read, Seek, SeekFrom, Write},
    path::Path,
    time::{Duration, UNIX_EPOCH},
};
pub fn metadata(path: &Path) -> Result<Metadata> {
    Ok(from_meta(&fs::symlink_metadata(path)?))
}
fn from_meta(meta: &fs::Metadata) -> Metadata {
    let kind = if meta.file_type().is_symlink() {
        FileKind::Symlink
    } else if meta.is_dir() {
        FileKind::Directory
    } else if meta.is_file() {
        FileKind::File
    } else {
        FileKind::Other
    };
    #[cfg(windows)]
    let kind = {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            FileKind::Symlink
        } else {
            kind
        }
    };
    #[cfg(unix)]
    let permissions = {
        use std::os::unix::fs::PermissionsExt;
        Some(meta.permissions().mode())
    };
    #[cfg(not(unix))]
    let permissions = None;
    Metadata {
        kind,
        size: meta.len(),
        modified: meta
            .modified()
            .ok()
            .and_then(|v| v.duration_since(UNIX_EPOCH).ok())
            .map(|v| v.as_secs()),
        permissions,
    }
}
pub fn list(path: &Path) -> Result<Vec<(Vec<u8>, Metadata)>> {
    let mut result = Vec::new();
    let mut size = 0;
    for entry in fs::read_dir(path)? {
        let entry = entry?;
        #[cfg(unix)]
        let name = {
            use std::os::unix::ffi::OsStrExt;
            entry.file_name().as_bytes().to_vec()
        };
        #[cfg(windows)]
        let name = entry
            .file_name()
            .to_str()
            .ok_or_else(|| Error::new("INVALID_NAME", "A local filename is not valid Unicode."))?
            .as_bytes()
            .to_vec();
        size += name.len();
        if result.len() >= 10000 || size > 16 * 1024 * 1024 {
            return Err(Error::new(
                "DIRECTORY_LIMIT",
                "Directory exceeds the safe listing limit (10000 entries / 16 MiB of names).",
            ));
        }
        let meta = match metadata(&entry.path()) {
            Ok(m) => m,
            Err(e) if e.code == "NOT_FOUND" => continue,
            Err(e) => return Err(e),
        };
        result.push((name, meta));
    }
    Ok(result)
}
pub fn mkdir(path: &Path) -> Result<()> {
    let builder = fs::DirBuilder::new();
    #[cfg(unix)]
    let mut builder = builder;
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.create(path)?;
    Ok(())
}
pub fn open(path: &Path, write: bool) -> Result<File> {
    let mut options = OpenOptions::new();
    options.read(true);
    if write {
        options.write(true).create_new(true);
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options
            .mode(0o600)
            .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.custom_flags(0x00200000);
    }
    let file = options.open(path)?;
    if from_meta(&file.metadata()?).kind != FileKind::File {
        return Err(Error::new(
            "FILE_TYPE",
            "Only regular files can be transferred; symbolic links and special files are not followed.",
        ));
    }
    Ok(file)
}
pub fn read(file: &mut File, offset: u64, length: usize) -> Result<Vec<u8>> {
    file.seek(SeekFrom::Start(offset))?;
    let mut bytes = vec![0; length];
    file.read_exact(&mut bytes)?;
    Ok(bytes)
}
pub fn write(file: &mut File, offset: u64, bytes: &[u8]) -> Result<()> {
    file.seek(SeekFrom::Start(offset))?;
    file.write_all(bytes)?;
    Ok(())
}
pub fn file_metadata(file: &File) -> Result<Metadata> {
    Ok(from_meta(&file.metadata()?))
}
pub fn setstat(path: &Path, meta: &Metadata) -> Result<()> {
    #[cfg(unix)]
    if let Some(mode) = meta.permissions {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(mode & 0o777))?;
    }
    if let Some(modified) = meta.modified {
        #[cfg(not(windows))]
        let file = File::open(path)?;
        #[cfg(windows)]
        let file = {
            use std::os::windows::fs::OpenOptionsExt;
            OpenOptions::new()
                .access_mode(0x100)
                .share_mode(7)
                .custom_flags(0x02200000)
                .open(path)?
        };
        file.set_modified(UNIX_EPOCH + Duration::from_secs(modified))?;
    }
    Ok(())
}
pub fn remove(path: &Path, directory: bool) -> Result<()> {
    if directory {
        fs::remove_dir(path)?;
    } else {
        fs::remove_file(path)?;
    }
    Ok(())
}
pub fn rename(old: &Path, new: &Path, overwrite: bool) -> Result<()> {
    #[cfg(target_os = "linux")]
    {
        use std::{ffi::CString, os::unix::ffi::OsStrExt};
        let old = CString::new(old.as_os_str().as_bytes())
            .map_err(|_| Error::new("INVALID_PATH", "Path contains NUL."))?;
        let new = CString::new(new.as_os_str().as_bytes())
            .map_err(|_| Error::new("INVALID_PATH", "Path contains NUL."))?;
        if unsafe {
            libc::renameat2(
                libc::AT_FDCWD,
                old.as_ptr(),
                libc::AT_FDCWD,
                new.as_ptr(),
                if overwrite { 0 } else { libc::RENAME_NOREPLACE },
            )
        } != 0
        {
            return Err(std::io::Error::last_os_error().into());
        }
        Ok(())
    }
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        use windows::{
            Win32::Storage::FileSystem::{
                MOVE_FILE_FLAGS, MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH, MoveFileExW,
            },
            core::PCWSTR,
        };
        let old: Vec<_> = old.as_os_str().encode_wide().chain(Some(0)).collect();
        let new: Vec<_> = new.as_os_str().encode_wide().chain(Some(0)).collect();
        unsafe {
            MoveFileExW(
                PCWSTR(old.as_ptr()),
                PCWSTR(new.as_ptr()),
                MOVEFILE_WRITE_THROUGH
                    | if overwrite {
                        MOVEFILE_REPLACE_EXISTING
                    } else {
                        MOVE_FILE_FLAGS(0)
                    },
            )
        }
        .map_err(|_| std::io::Error::last_os_error())?;
        Ok(())
    }
    #[cfg(not(any(target_os = "linux", windows)))]
    {
        if overwrite {
            fs::rename(old, new)?;
        } else {
            fs::hard_link(old, new)?;
            fs::remove_file(old)?;
        }
        Ok(())
    }
}
pub fn canonical(path: &Path) -> Result<std::path::PathBuf> {
    let absolute = fs::canonicalize(path)?;
    if !metadata(&absolute)?.kind.eq(&FileKind::Directory) {
        return Err(Error::new("NOT_DIRECTORY", "Choose a directory."));
    }
    Ok(absolute)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn no_replace_commit_cannot_clobber_a_destination_created_during_transfer() {
        let root = std::env::temp_dir().join(format!(
            "wash-commit-{}",
            crate::files::paths::nonce().unwrap()
        ));
        fs::create_dir(&root).unwrap();
        let old = root.join("temporary");
        let target = root.join("target");
        fs::write(&old, b"new").unwrap();
        fs::write(&target, b"keep").unwrap();
        assert!(rename(&old, &target, false).is_err());
        assert_eq!(fs::read(&target).unwrap(), b"keep");
        rename(&old, &target, true).unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"new");
        fs::remove_dir_all(root).unwrap();
    }
}
