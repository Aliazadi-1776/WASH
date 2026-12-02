use serde::{Deserialize, Serialize};
use std::{fmt, path::PathBuf};

#[derive(Debug, Clone)]
pub struct Error {
    pub code: &'static str,
    pub message: String,
}
impl Error {
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }
}
impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.message)
    }
}
impl std::error::Error for Error {}
impl From<std::io::Error> for Error {
    fn from(error: std::io::Error) -> Self {
        let (code, message) = match error.kind() {
            std::io::ErrorKind::NotFound => ("NOT_FOUND", "Path no longer exists."),
            std::io::ErrorKind::PermissionDenied => (
                "PERMISSION_DENIED",
                "Permission denied. Check the selected path and account permissions.",
            ),
            std::io::ErrorKind::AlreadyExists => ("EXISTS", "Destination already exists."),
            std::io::ErrorKind::DirectoryNotEmpty => ("NOT_EMPTY", "Directory is not empty."),
            std::io::ErrorKind::TimedOut => (
                "TIMEOUT",
                "File operation timed out. Check the connection and retry.",
            ),
            _ => (
                "FILE_IO",
                "File operation failed. Check path access, free space and connection.",
            ),
        };
        Self::new(code, message)
    }
}
pub type Result<T> = std::result::Result<T, Error>;
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum FileKind {
    File,
    Directory,
    Symlink,
    Other,
}
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
pub struct Metadata {
    pub kind: FileKind,
    pub size: u64,
    pub modified: Option<u64>,
    pub permissions: Option<u32>,
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Path {
    Local(PathBuf),
    Remote { context: u32, path: Vec<u8> },
}
impl Path {
    pub fn context(&self) -> Option<u32> {
        match self {
            Self::Local(_) => None,
            Self::Remote { context, .. } => Some(*context),
        }
    }
}
#[derive(Clone, Debug, Serialize)]
pub struct Entry {
    pub id: u32,
    pub name: String,
    pub editable_name: Option<String>,
    pub kind: FileKind,
    pub size: String,
    pub modified: Option<u64>,
    pub permissions: Option<u32>,
}
#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
pub enum Request {
    Connect {
        connection: crate::ssh::SshOptions,
        credential: Option<String>,
    },
    Disconnect {
        context: u32,
    },
    List {
        panel: u8,
        context: Option<u32>,
        directory: Option<u32>,
        path: Option<String>,
        snapshot: Option<u32>,
        offset: Option<u32>,
    },
    Metadata {
        entry: u32,
    },
    Mkdir {
        directory: u32,
        name: String,
    },
    Rename {
        entry: u32,
        name: String,
    },
    Delete {
        entries: Vec<u32>,
        #[serde(default)]
        recursive: bool,
        #[serde(default)]
        confirmed: bool,
    },
    Enqueue {
        entries: Vec<u32>,
        destination: u32,
        #[serde(default)]
        preserve: bool,
    },
    Resolve {
        transfer: u32,
        decision: Decision,
        name: Option<String>,
    },
    Cancel {
        transfer: u32,
    },
    Retry {
        transfer: u32,
    },
    Clear {},
    AuthReply {
        prompt: u32,
        answer: Option<zeroize::Zeroizing<String>>,
    },
}
#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Decision {
    Overwrite,
    Skip,
    Rename,
}
