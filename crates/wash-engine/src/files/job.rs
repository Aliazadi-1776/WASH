use super::model::{Metadata, Path};
use serde::Serialize;
use std::sync::{Arc, atomic::AtomicBool};
#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum State {
    Queued,
    Preparing,
    Waiting,
    Transferring,
    Verifying,
    Cancelling,
    Completed,
    Failed,
    Cancelled,
    Skipped,
}
impl State {
    pub fn terminal(self) -> bool {
        matches!(
            self,
            Self::Completed | Self::Failed | Self::Cancelled | Self::Skipped
        )
    }
}
#[derive(Clone, Serialize)]
pub struct Failure {
    pub code: String,
    pub message: String,
}
#[derive(Clone, Serialize)]
pub struct View {
    pub id: u32,
    pub source: String,
    pub destination: String,
    pub context: u32,
    pub state: State,
    pub total: Option<String>,
    pub transferred: String,
    pub error: Option<Failure>,
    pub partial: Option<String>,
    pub started: Option<u64>,
    pub ended: Option<u64>,
    pub warnings: Vec<String>,
    pub warning_count: u32,
    pub can_overwrite: bool,
}
#[derive(Clone)]
pub struct Spec {
    pub source: Path,
    pub directory: Path,
    pub name: Vec<u8>,
    pub preserve: bool,
}
pub struct Job {
    pub view: View,
    pub spec: Spec,
    pub cancel: Arc<AtomicBool>,
    pub collision: Option<Metadata>,
    pub approved: Option<Metadata>,
}
pub fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
