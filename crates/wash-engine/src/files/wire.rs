//! SFTP v3 framing, independent of SSH authentication and encryption.
use super::model::{Error, FileKind, Metadata, Result};
pub const MAX_PACKET: usize = 1024 * 1024;
pub const CHUNK: usize = 32768;
pub fn u32v(value: u32, bytes: &mut Vec<u8>) {
    bytes.extend_from_slice(&value.to_be_bytes());
}
pub fn u64v(value: u64, bytes: &mut Vec<u8>) {
    bytes.extend_from_slice(&value.to_be_bytes());
}
pub fn string(value: &[u8], bytes: &mut Vec<u8>) {
    u32v(value.len() as u32, bytes);
    bytes.extend_from_slice(value);
}
pub fn path(value: &[u8]) -> Result<Vec<u8>> {
    if value.is_empty() || value.len() > 32768 || value.contains(&0) {
        return Err(Error::new(
            "INVALID_PATH",
            "Path must contain 1–32768 bytes without NUL.",
        ));
    }
    let mut b = Vec::new();
    string(value, &mut b);
    Ok(b)
}
pub struct Reader<'a> {
    bytes: &'a [u8],
    offset: usize,
}
impl<'a> Reader<'a> {
    pub fn new(bytes: &'a [u8]) -> Self {
        Self { bytes, offset: 0 }
    }
    pub fn take(&mut self, len: usize) -> Result<&'a [u8]> {
        let end = self
            .offset
            .checked_add(len)
            .filter(|end| *end <= self.bytes.len())
            .ok_or_else(malformed)?;
        let bytes = &self.bytes[self.offset..end];
        self.offset = end;
        Ok(bytes)
    }
    pub fn u8(&mut self) -> Result<u8> {
        Ok(self.take(1)?[0])
    }
    pub fn u32(&mut self) -> Result<u32> {
        Ok(u32::from_be_bytes(self.take(4)?.try_into().unwrap()))
    }
    pub fn u64(&mut self) -> Result<u64> {
        Ok(u64::from_be_bytes(self.take(8)?.try_into().unwrap()))
    }
    pub fn string(&mut self) -> Result<&'a [u8]> {
        let len = self.u32()? as usize;
        if len > MAX_PACKET {
            return Err(malformed());
        }
        self.take(len)
    }
    pub fn done(&self) -> bool {
        self.offset == self.bytes.len()
    }
    pub fn attrs(&mut self) -> Result<Metadata> {
        let flags = self.u32()?;
        if flags & !0x8000000f != 0 {
            return Err(malformed());
        }
        let size = if flags & 1 != 0 { self.u64()? } else { 0 };
        if flags & 2 != 0 {
            self.u32()?;
            self.u32()?;
        }
        let permissions = if flags & 4 != 0 {
            Some(self.u32()?)
        } else {
            None
        };
        let modified = if flags & 8 != 0 {
            self.u32()?;
            Some(u64::from(self.u32()?))
        } else {
            None
        };
        if flags & 0x80000000 != 0 {
            let count = self.u32()?;
            if count > 128 {
                return Err(malformed());
            }
            for _ in 0..count {
                self.string()?;
                self.string()?;
            }
        }
        let kind = match permissions.unwrap_or(0) & 0o170000 {
            0o100000 => FileKind::File,
            0o040000 => FileKind::Directory,
            0o120000 => FileKind::Symlink,
            _ => FileKind::Other,
        };
        Ok(Metadata {
            kind,
            size,
            modified,
            permissions,
        })
    }
}
pub fn attrs(value: &Metadata, bytes: &mut Vec<u8>) {
    let flags = if value.permissions.is_some() { 4 } else { 0 }
        | if value.modified.is_some() { 8 } else { 0 };
    u32v(flags, bytes);
    if let Some(mode) = value.permissions {
        u32v(mode & 0o777, bytes);
    }
    if let Some(time) = value.modified {
        u32v(time.min(u32::MAX as u64) as u32, bytes);
        u32v(time.min(u32::MAX as u64) as u32, bytes);
    }
}
pub fn malformed() -> Error {
    Error::new(
        "SFTP_PROTOCOL",
        "Server sent an invalid or oversized SFTP response.",
    )
}
pub fn status(bytes: &[u8]) -> Result<u32> {
    let mut r = Reader::new(bytes);
    let code = r.u32()?;
    r.string()?;
    r.string()?;
    if !r.done() {
        return Err(malformed());
    }
    Ok(code)
}
pub fn status_error(code: u32) -> Error {
    match code {
        1 => Error::new("EOF", "End of file."),
        2 => Error::new("NOT_FOUND", "Remote path no longer exists."),
        3 => Error::new(
            "PERMISSION_DENIED",
            "Remote permission denied. Check the account and selected path.",
        ),
        4 => Error::new(
            "SFTP_FAILURE",
            "Server refused the operation. Check destination collisions, permissions and free space.",
        ),
        8 => Error::new(
            "UNSUPPORTED",
            "The SFTP server does not support this operation.",
        ),
        _ => Error::new("SFTP_FAILURE", "The SFTP operation failed."),
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_truncated_lengths_and_decodes_64_bit_attributes() {
        let mut b = Vec::new();
        u32v(13, &mut b);
        u64v(5_000_000_000, &mut b);
        u32v(0o100644, &mut b);
        u32v(1, &mut b);
        u32v(2, &mut b);
        assert_eq!(Reader::new(&b).attrs().unwrap().size, 5_000_000_000);
        for n in 0..b.len() {
            assert!(Reader::new(&b[..n]).attrs().is_err());
        }
        assert!(Reader::new(&[255; 4]).string().is_err());
    }
}
