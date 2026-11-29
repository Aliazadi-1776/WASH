pub mod import;
pub mod model;
pub mod store;

use crate::protocol::{Command, Frame, Kind, failure};
use serde_json::json;

pub fn handle(command: &Command, id: u32) -> Option<Frame> {
    let result = match command {
        Command::ConfigGet {} => store::Store::from_environment().and_then(|s| s.load()),
        Command::ProfileSave {
            profile,
            password,
            forget_password,
        } => crate::credentials::save_profile(
            profile.clone(),
            password.as_ref().map(|p| p.as_str()),
            *forget_password,
        ),
        Command::ProfileImport { profiles } => {
            store::Store::from_environment().and_then(|s| s.import_profiles(profiles.clone()))
        }
        Command::ProfileDelete { id } => crate::credentials::delete_profile(id),
        Command::LayoutSave { layout } => {
            store::Store::from_environment().and_then(|s| s.save_layout(layout.clone()))
        }
        Command::LayoutDelete { id } => {
            store::Store::from_environment().and_then(|s| s.delete_layout(id))
        }
        Command::SshImport { path } => {
            return Some(match import::read(path.as_deref()) {
                Ok(report) if serde_json::to_vec(&report).is_ok_and(|v| v.len() <= 60_000) => {
                    Frame::json(
                        Kind::Control,
                        id,
                        json!({"type":"ssh_entries","entries":report.entries,"warnings":report.warnings}),
                    )
                }
                Ok(_) => failure(
                    id,
                    "SSH_IMPORT",
                    "Import result is too large; choose a smaller SSH config.",
                ),
                Err(message) => failure(id, "SSH_IMPORT", &message),
            });
        }
        _ => return None,
    };
    Some(match result {
        Ok(config) => Frame::json(Kind::Control, id, json!({"type":"config","config":config})),
        Err(message) => failure(id, "CONFIG", &message),
    })
}

#[cfg(test)]
mod tests;
