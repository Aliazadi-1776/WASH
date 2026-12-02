use serde::{Deserialize, Serialize};
use std::io::{self, Read, Write};

pub const VERSION: u8 = 1;
pub const MAX_PAYLOAD: usize = 65_536;
const HEADER: usize = 16;

#[derive(Clone, Copy, Debug, PartialEq)]
#[repr(u8)]
pub enum Kind {
    Control = 1,
    Output = 2,
    Input = 3,
    Event = 4,
}

pub struct Frame {
    pub kind: Kind,
    pub id: u32,
    pub payload: Vec<u8>,
}
impl std::fmt::Debug for Frame {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Frame")
            .field("kind", &self.kind)
            .field("id", &self.id)
            .field("payload_bytes", &self.payload.len())
            .finish()
    }
}

fn invalid(message: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, message)
}

impl Frame {
    pub fn json(kind: Kind, id: u32, value: impl Serialize) -> Self {
        Self {
            kind,
            id,
            payload: serde_json::to_vec(&value).expect("serializable protocol message"),
        }
    }

    pub fn read(reader: &mut impl Read) -> io::Result<Option<Self>> {
        let mut header = [0; HEADER];
        // Only EOF at a frame boundary is a normal shutdown.
        loop {
            match reader.read(&mut header[..1]) {
                Ok(0) => return Ok(None),
                Ok(_) => break,
                Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
                Err(e) => return Err(e),
            }
        }
        reader.read_exact(&mut header[1..])?;
        if &header[..4] != b"WASH" || header[6..8] != [0, 0] {
            return Err(invalid("invalid frame header"));
        }
        if header[4] != VERSION {
            return Err(invalid("unsupported protocol version"));
        }
        let kind = match header[5] {
            1 => Kind::Control,
            2 => Kind::Output,
            3 => Kind::Input,
            4 => Kind::Event,
            _ => return Err(invalid("unknown frame type")),
        };
        let id = u32::from_be_bytes(header[8..12].try_into().unwrap());
        let len = u32::from_be_bytes(header[12..16].try_into().unwrap()) as usize;
        if len > MAX_PAYLOAD {
            return Err(invalid("frame exceeds 64 KiB limit"));
        }
        let mut payload = vec![0; len];
        reader.read_exact(&mut payload)?;
        Ok(Some(Self { kind, id, payload }))
    }

    pub fn write(&self, writer: &mut impl Write) -> io::Result<()> {
        if self.payload.len() > MAX_PAYLOAD {
            return Err(invalid("frame exceeds 64 KiB limit"));
        }
        let mut header = [0; HEADER];
        header[..4].copy_from_slice(b"WASH");
        header[4] = VERSION;
        header[5] = self.kind as u8;
        header[8..12].copy_from_slice(&self.id.to_be_bytes());
        header[12..16].copy_from_slice(&(self.payload.len() as u32).to_be_bytes());
        writer.write_all(&header)?;
        writer.write_all(&self.payload)?;
        writer.flush()
    }
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
pub enum Command {
    Hello {
        protocol: u8,
    },
    Create {
        target: String,
        cols: u16,
        rows: u16,
        port: Option<u16>,
        user: Option<String>,
        identity: Option<String>,
        config: Option<String>,
        #[serde(default)]
        auth: crate::ssh::Auth,
        credential: Option<String>,
    },
    Resize {
        session: u32,
        cols: u16,
        rows: u16,
    },
    Close {
        session: u32,
    },
    ConfigGet {},
    ProfileSave {
        profile: crate::config::model::Profile,
        password: Option<zeroize::Zeroizing<String>>,
        #[serde(default)]
        forget_password: bool,
    },
    ProfileImport {
        profiles: Vec<crate::config::model::Profile>,
    },
    ProfileDelete {
        id: String,
    },
    LayoutSave {
        layout: crate::config::model::SavedLayout,
    },
    LayoutDelete {
        id: String,
    },
    SshImport {
        path: Option<String>,
    },
    Files {
        request: crate::files::model::Request,
    },
    Shutdown {},
}

#[derive(Serialize)]
pub struct Failure<'a> {
    pub r#type: &'static str,
    pub code: &'static str,
    pub message: &'a str,
}

pub fn failure(id: u32, code: &'static str, message: &str) -> Frame {
    Frame::json(
        Kind::Control,
        id,
        Failure {
            r#type: "error",
            code,
            message,
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    #[test]
    fn roundtrip_arbitrary_bytes_and_concatenated_frames() {
        let mut bytes = Vec::new();
        for id in 1..=2 {
            Frame {
                kind: Kind::Output,
                id,
                payload: vec![0, 255, 27, 0xc3],
            }
            .write(&mut bytes)
            .unwrap();
        }
        let mut input = Cursor::new(bytes);
        for id in 1..=2 {
            let frame = Frame::read(&mut input).unwrap().unwrap();
            assert_eq!(frame.id, id);
            assert_eq!(frame.payload, [0, 255, 27, 0xc3]);
        }
        assert!(Frame::read(&mut input).unwrap().is_none());
    }

    #[test]
    fn rejects_invalid_headers_before_payload_allocation() {
        let mut bytes = Vec::new();
        Frame {
            kind: Kind::Input,
            id: 1,
            payload: vec![],
        }
        .write(&mut bytes)
        .unwrap();
        for (offset, value) in [(0, 0), (4, 2), (5, 255), (6, 1), (12, 255)] {
            let mut bad = bytes.clone();
            bad[offset] = value;
            assert!(Frame::read(&mut Cursor::new(bad)).is_err());
        }
        assert!(Frame::read(&mut Cursor::new(&bytes[..8])).is_err());
    }

    #[test]
    fn rejects_truncated_payload_and_unknown_control_fields() {
        let mut bytes = Vec::new();
        Frame {
            kind: Kind::Input,
            id: 1,
            payload: vec![1],
        }
        .write(&mut bytes)
        .unwrap();
        bytes.pop();
        assert!(Frame::read(&mut Cursor::new(bytes)).is_err());
        assert!(serde_json::from_str::<Command>(r#"{"type":"shutdown","extra":1}"#).is_err());
        assert!(
            serde_json::from_str::<Command>(
                r#"{"type":"resize","session":1,"cols":65536,"rows":24}"#
            )
            .is_err()
        );
    }
}
