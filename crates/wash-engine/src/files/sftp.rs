//! Structured SFTP v3 operations over the OpenSSH-owned encrypted stream.
use super::{
    model::{Error, Metadata, Result},
    transport::Transport,
    wire::{self, Reader},
};
use std::{collections::HashSet, sync::atomic::AtomicBool};
pub struct Client {
    pub transport: Transport,
    extensions: HashSet<Vec<u8>>,
    pub open_handles: HashSet<Vec<u8>>,
}
impl Client {
    pub fn initialize(transport: Transport, version: Vec<u8>) -> Result<Self> {
        let mut r = Reader::new(&version);
        if r.u8()? != 2 || r.u32()? != 3 {
            return Err(Error::new(
                "SFTP_VERSION",
                "The server must support SFTP version 3.",
            ));
        }
        let mut extensions = HashSet::new();
        while !r.done() {
            let name = r.string()?.to_vec();
            r.string()?;
            if extensions.len() >= 128 {
                return Err(wire::malformed());
            }
            extensions.insert(name);
        }
        Ok(Self {
            transport,
            extensions,
            open_handles: HashSet::new(),
        })
    }
    fn response(
        &mut self,
        kind: u8,
        payload: Vec<u8>,
        expected: u8,
        cancel: &AtomicBool,
    ) -> Result<Vec<u8>> {
        let (kind, body) = self.transport.request(kind, payload, cancel)?;
        if kind == 101 {
            let code = wire::status(&body)?;
            if code == 0 && expected == 101 {
                return Ok(Vec::new());
            }
            return Err(wire::status_error(code));
        }
        if kind != expected {
            self.transport.healthy = false;
            return Err(wire::malformed());
        }
        Ok(body)
    }
    pub fn realpath(&mut self, path: &[u8], cancel: &AtomicBool) -> Result<Vec<u8>> {
        let body = self.response(16, wire::path(path)?, 104, cancel)?;
        let mut r = Reader::new(&body);
        if r.u32()? != 1 {
            return Err(wire::malformed());
        }
        let path = r.string()?.to_vec();
        r.string()?;
        r.attrs()?;
        if !r.done() || !path.starts_with(b"/") || path.contains(&0) {
            return Err(wire::malformed());
        }
        Ok(path)
    }
    pub fn stat(&mut self, path: &[u8], cancel: &AtomicBool) -> Result<Metadata> {
        let body = self.response(7, wire::path(path)?, 105, cancel)?;
        let mut r = Reader::new(&body);
        let result = r.attrs()?;
        if !r.done() {
            return Err(wire::malformed());
        }
        Ok(result)
    }
    pub fn list(&mut self, path: &[u8], cancel: &AtomicBool) -> Result<Vec<(Vec<u8>, Metadata)>> {
        let body = self.response(11, wire::path(path)?, 102, cancel)?;
        let mut reader = Reader::new(&body);
        let handle = reader.string()?.to_vec();
        if !reader.done() || handle.len() > 4096 {
            return Err(wire::malformed());
        }
        let result = (|| {
            let mut entries = Vec::new();
            let mut size = 0usize;
            loop {
                let mut args = Vec::new();
                wire::string(&handle, &mut args);
                let (kind, body) = self.transport.request(12, args, cancel)?;
                if kind == 101 {
                    let code = wire::status(&body)?;
                    if code == 1 {
                        break;
                    }
                    return Err(wire::status_error(code));
                }
                if kind != 104 {
                    return Err(wire::malformed());
                }
                let mut r = Reader::new(&body);
                let count = r.u32()?;
                if count == 0 || count > 16384 {
                    return Err(wire::malformed());
                }
                for _ in 0..count {
                    let name = r.string()?.to_vec();
                    r.string()?;
                    let meta = r.attrs()?;
                    if name == b"." || name == b".." {
                        continue;
                    }
                    super::paths::component(&name)?;
                    size += name.len();
                    if entries.len() >= 10000 || size > 16 * 1024 * 1024 {
                        return Err(Error::new(
                            "DIRECTORY_LIMIT",
                            "Directory exceeds the safe listing limit (10000 entries / 16 MiB of names).",
                        ));
                    }
                    entries.push((name, meta));
                }
                if !r.done() {
                    return Err(wire::malformed());
                }
            }
            Ok(entries)
        })();
        let closed = self.close(&handle, cancel);
        match result {
            Ok(entries) => {
                closed?;
                Ok(entries)
            }
            Err(e) => Err(e),
        }
    }
    pub fn mkdir(&mut self, path: &[u8], cancel: &AtomicBool) -> Result<()> {
        let mut body = wire::path(path)?;
        wire::u32v(4, &mut body);
        wire::u32v(0o700, &mut body);
        self.response(14, body, 101, cancel).map(|_| ())
    }
    pub fn remove(&mut self, path: &[u8], directory: bool, cancel: &AtomicBool) -> Result<()> {
        self.response(
            if directory { 15 } else { 13 },
            wire::path(path)?,
            101,
            cancel,
        )
        .map(|_| ())
    }
    pub fn rename(
        &mut self,
        old: &[u8],
        new: &[u8],
        overwrite: bool,
        cancel: &AtomicBool,
    ) -> Result<()> {
        let mut body = Vec::new();
        let kind = if overwrite {
            if !self
                .extensions
                .contains(b"posix-rename@openssh.com".as_slice())
            {
                return Err(Error::new(
                    "SAFE_OVERWRITE_UNSUPPORTED",
                    "This server cannot atomically overwrite a file. Choose a new name.",
                ));
            }
            wire::string(b"posix-rename@openssh.com", &mut body);
            200
        } else {
            18
        };
        body.extend_from_slice(&wire::path(old)?);
        body.extend_from_slice(&wire::path(new)?);
        self.response(kind, body, 101, cancel).map(|_| ())
    }
    pub fn open(&mut self, path: &[u8], write: bool, cancel: &AtomicBool) -> Result<Vec<u8>> {
        let mut body = wire::path(path)?;
        wire::u32v(if write { 2 | 8 | 32 } else { 1 }, &mut body);
        wire::u32v(if write { 4 } else { 0 }, &mut body);
        if write {
            wire::u32v(0o600, &mut body);
        }
        let body = self.response(3, body, 102, cancel)?;
        let mut r = Reader::new(&body);
        let handle = r.string()?.to_vec();
        if !r.done() || handle.len() > 4096 {
            return Err(wire::malformed());
        }
        self.open_handles.insert(handle.clone());
        Ok(handle)
    }
    pub fn fstat(&mut self, handle: &[u8], cancel: &AtomicBool) -> Result<Metadata> {
        let mut b = Vec::new();
        wire::string(handle, &mut b);
        let body = self.response(8, b, 105, cancel)?;
        let mut r = Reader::new(&body);
        r.attrs()
    }
    pub fn close(&mut self, handle: &[u8], cancel: &AtomicBool) -> Result<()> {
        let mut b = Vec::new();
        wire::string(handle, &mut b);
        self.response(4, b, 101, cancel)?;
        self.open_handles.remove(handle);
        Ok(())
    }
    pub fn flush(&mut self, handle: &[u8], cancel: &AtomicBool) -> Result<()> {
        if !self.extensions.contains(b"fsync@openssh.com".as_slice()) {
            return Ok(());
        }
        let mut body = Vec::new();
        wire::string(b"fsync@openssh.com", &mut body);
        wire::string(handle, &mut body);
        self.response(200, body, 101, cancel).map(|_| ())
    }
    pub fn setstat(&mut self, path: &[u8], meta: &Metadata, cancel: &AtomicBool) -> Result<()> {
        let mut b = wire::path(path)?;
        wire::attrs(meta, &mut b);
        self.response(9, b, 101, cancel).map(|_| ())
    }
    pub fn read(
        &mut self,
        handle: &[u8],
        offset: u64,
        length: usize,
        cancel: &AtomicBool,
    ) -> Result<Vec<u8>> {
        let length = length.min(wire::CHUNK * 16);
        let mut requests = Vec::new();
        let mut ranges = Vec::new();
        for start in (0..length).step_by(wire::CHUNK) {
            let size = wire::CHUNK.min(length - start);
            let mut b = Vec::new();
            wire::string(handle, &mut b);
            wire::u64v(offset + start as u64, &mut b);
            wire::u32v(size as u32, &mut b);
            requests.push((5, b));
            ranges.push((start, size));
        }
        let responses = self.transport.batch(requests, cancel)?;
        let mut output = vec![0; length];
        for ((start, size), (kind, body)) in ranges.into_iter().zip(responses) {
            let mut filled = Self::read_data(kind, &body, size)?;
            output[start..start + filled.len()].copy_from_slice(&filled);
            let mut total = filled.len();
            while total < size {
                let mut b = Vec::new();
                wire::string(handle, &mut b);
                wire::u64v(offset + (start + total) as u64, &mut b);
                wire::u32v((size - total) as u32, &mut b);
                let (kind, body) = self.transport.request(5, b, cancel)?;
                filled = Self::read_data(kind, &body, size - total)?;
                output[start + total..start + total + filled.len()].copy_from_slice(&filled);
                total += filled.len();
            }
        }
        Ok(output)
    }
    fn read_data(kind: u8, body: &[u8], maximum: usize) -> Result<Vec<u8>> {
        if kind == 101 {
            return Err(wire::status_error(wire::status(body)?));
        }
        if kind != 103 {
            return Err(wire::malformed());
        }
        let mut r = Reader::new(body);
        let bytes = r.string()?;
        if bytes.is_empty() || bytes.len() > maximum || !r.done() {
            return Err(wire::malformed());
        }
        Ok(bytes.to_vec())
    }
    pub fn write(
        &mut self,
        handle: &[u8],
        offset: u64,
        bytes: &[u8],
        cancel: &AtomicBool,
    ) -> Result<()> {
        if bytes.len() > wire::CHUNK * 16 {
            return Err(wire::malformed());
        }
        let mut requests = Vec::new();
        for (start, chunk) in bytes.chunks(wire::CHUNK).enumerate() {
            let mut b = Vec::new();
            wire::string(handle, &mut b);
            wire::u64v(offset + (start * wire::CHUNK) as u64, &mut b);
            wire::string(chunk, &mut b);
            requests.push((6, b));
        }
        for (kind, body) in self.transport.batch(requests, cancel)? {
            if kind != 101 {
                return Err(wire::malformed());
            }
            let code = wire::status(&body)?;
            if code != 0 {
                return Err(wire::status_error(code));
            }
        }
        Ok(())
    }
}
