use super::{
    local,
    model::{Error, FileKind, Metadata, Path, Result},
    remote::{Lease, Remote},
};
use std::{
    collections::HashMap,
    fs::File,
    sync::{Arc, Mutex, atomic::AtomicBool},
};
pub type Remotes = Arc<Mutex<HashMap<u32, Arc<Remote>>>>;
pub enum Provider {
    Local,
    Remote { context: u32, client: Box<Lease> },
}
pub enum Handle {
    Local(File),
    Remote(Vec<u8>),
}
impl Provider {
    pub fn for_path(path: &Path, remotes: &Remotes, cancel: &AtomicBool) -> Result<Self> {
        match path {
            Path::Local(_) => Ok(Self::Local),
            Path::Remote { context, .. } => {
                let remote = remotes
                    .lock()
                    .unwrap()
                    .get(context)
                    .cloned()
                    .ok_or_else(|| {
                        Error::new(
                            "DISCONNECTED",
                            "This SFTP connection is closed. Choose a server again.",
                        )
                    })?;
                Ok(Self::Remote {
                    context: *context,
                    client: Box::new(remote.acquire(cancel)?),
                })
            }
        }
    }
    pub fn existing(path: &Path, remotes: &Remotes) -> Result<Self> {
        match path {
            Path::Local(_) => Ok(Self::Local),
            Path::Remote { context, .. } => {
                let remote = remotes
                    .lock()
                    .unwrap()
                    .get(context)
                    .cloned()
                    .ok_or_else(|| Error::new("DISCONNECTED", "SFTP connection closed."))?;
                Ok(Self::Remote {
                    context: *context,
                    client: Box::new(remote.existing()?),
                })
            }
        }
    }
    fn remote(context: u32, path: &Path) -> Result<&[u8]> {
        match path {
            Path::Remote { context: id, path } if *id == context => Ok(path),
            _ => Err(Error::new(
                "PATH_CONTEXT",
                "Path belongs to a different file provider.",
            )),
        }
    }
    pub fn canonical(&mut self, path: &Path, cancel: &AtomicBool) -> Result<Path> {
        match self {
            Self::Local => match path {
                Path::Local(p) => Ok(Path::Local(local::canonical(p)?)),
                _ => Err(mismatch()),
            },
            Self::Remote { context, client } => Ok(Path::Remote {
                context: *context,
                path: client.realpath(Self::remote(*context, path)?, cancel)?,
            }),
        }
    }
    pub fn stat(&mut self, path: &Path, cancel: &AtomicBool) -> Result<Metadata> {
        match self {
            Self::Local => match path {
                Path::Local(p) => local::metadata(p),
                _ => Err(mismatch()),
            },
            Self::Remote { context, client } => client.stat(Self::remote(*context, path)?, cancel),
        }
    }
    pub fn list(&mut self, path: &Path, cancel: &AtomicBool) -> Result<Vec<(Vec<u8>, Metadata)>> {
        match self {
            Self::Local => match path {
                Path::Local(p) => local::list(p),
                _ => Err(mismatch()),
            },
            Self::Remote { context, client } => client.list(Self::remote(*context, path)?, cancel),
        }
    }
    pub fn mkdir(&mut self, path: &Path, cancel: &AtomicBool) -> Result<()> {
        match self {
            Self::Local => match path {
                Path::Local(p) => local::mkdir(p),
                _ => Err(mismatch()),
            },
            Self::Remote { context, client } => client.mkdir(Self::remote(*context, path)?, cancel),
        }
    }
    pub fn remove(&mut self, path: &Path, directory: bool, cancel: &AtomicBool) -> Result<()> {
        match self {
            Self::Local => match path {
                Path::Local(p) => local::remove(p, directory),
                _ => Err(mismatch()),
            },
            Self::Remote { context, client } => {
                client.remove(Self::remote(*context, path)?, directory, cancel)
            }
        }
    }
    pub fn rename(
        &mut self,
        old: &Path,
        new: &Path,
        overwrite: bool,
        cancel: &AtomicBool,
    ) -> Result<()> {
        match self {
            Self::Local => match (old, new) {
                (Path::Local(a), Path::Local(b)) => local::rename(a, b, overwrite),
                _ => Err(mismatch()),
            },
            Self::Remote { context, client } => client.rename(
                Self::remote(*context, old)?,
                Self::remote(*context, new)?,
                overwrite,
                cancel,
            ),
        }
    }
    pub fn open(&mut self, path: &Path, write: bool, cancel: &AtomicBool) -> Result<Handle> {
        match self {
            Self::Local => match path {
                Path::Local(p) => Ok(Handle::Local(local::open(p, write)?)),
                _ => Err(mismatch()),
            },
            Self::Remote { context, client } => {
                let p = Self::remote(*context, path)?;
                let meta = if write {
                    None
                } else {
                    Some(client.stat(p, cancel)?)
                };
                if meta.is_some_and(|m| m.kind != FileKind::File) {
                    return Err(Error::new(
                        "FILE_TYPE",
                        "Only regular files can be transferred. Symbolic links are not followed.",
                    ));
                }
                let handle = client.open(p, write, cancel)?;
                match client.fstat(&handle, cancel) {
                    Ok(m) if m.kind == FileKind::File => Ok(Handle::Remote(handle)),
                    _ => {
                        let _ = client.close(&handle, cancel);
                        Err(Error::new("FILE_TYPE", "Source is not a regular file."))
                    }
                }
            }
        }
    }
    pub fn read(
        &mut self,
        handle: &mut Handle,
        offset: u64,
        length: usize,
        cancel: &AtomicBool,
    ) -> Result<Vec<u8>> {
        match (self, handle) {
            (Self::Local, Handle::Local(f)) => local::read(f, offset, length),
            (Self::Remote { client, .. }, Handle::Remote(h)) => {
                client.read(h, offset, length, cancel)
            }
            _ => Err(mismatch()),
        }
    }
    pub fn write(
        &mut self,
        handle: &mut Handle,
        offset: u64,
        bytes: &[u8],
        cancel: &AtomicBool,
    ) -> Result<()> {
        match (self, handle) {
            (Self::Local, Handle::Local(f)) => local::write(f, offset, bytes),
            (Self::Remote { client, .. }, Handle::Remote(h)) => {
                client.write(h, offset, bytes, cancel)
            }
            _ => Err(mismatch()),
        }
    }
    pub fn fstat(&mut self, handle: &Handle, cancel: &AtomicBool) -> Result<Metadata> {
        match (self, handle) {
            (Self::Local, Handle::Local(f)) => local::file_metadata(f),
            (Self::Remote { client, .. }, Handle::Remote(h)) => client.fstat(h, cancel),
            _ => Err(mismatch()),
        }
    }
    pub fn close(&mut self, handle: Handle, cancel: &AtomicBool) -> Result<()> {
        match (self, handle) {
            (Self::Local, Handle::Local(f)) => {
                drop(f);
                Ok(())
            }
            (Self::Remote { client, .. }, Handle::Remote(h)) => client.close(&h, cancel),
            _ => Err(mismatch()),
        }
    }
    pub fn flush(&mut self, handle: &Handle, cancel: &AtomicBool) -> Result<()> {
        match (self, handle) {
            (Self::Local, Handle::Local(file)) => {
                file.sync_all()?;
                Ok(())
            }
            (Self::Remote { client, .. }, Handle::Remote(handle)) => client.flush(handle, cancel),
            _ => Err(mismatch()),
        }
    }
    pub fn setstat(&mut self, path: &Path, meta: &Metadata, cancel: &AtomicBool) -> Result<()> {
        match self {
            Self::Local => match path {
                Path::Local(p) => local::setstat(p, meta),
                _ => Err(mismatch()),
            },
            Self::Remote { context, client } => {
                client.setstat(Self::remote(*context, path)?, meta, cancel)
            }
        }
    }
}
fn mismatch() -> Error {
    Error::new(
        "PATH_CONTEXT",
        "Path or file handle belongs to a different provider.",
    )
}
