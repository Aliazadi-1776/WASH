use crate::ssh::{Auth, SshOptions};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Profile {
    pub id: String,
    pub name: String,
    pub target: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub port: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub user: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub identity: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub config: Option<String>,
    #[serde(default)]
    pub auth: Auth,
    #[serde(default)]
    pub group: String,
    #[serde(default)]
    pub favorite: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub credential: Option<String>,
}

pub fn text(value: &str, name: &str, limit: usize, empty: bool) -> Result<(), String> {
    if (!empty && value.trim().is_empty())
        || value.len() > limit
        || value.chars().any(char::is_control)
    {
        return Err(format!("Invalid {name}."));
    }
    Ok(())
}
impl Profile {
    pub fn validate(&self) -> Result<(), String> {
        text(&self.id, "profile ID", 64, false)?;
        text(&self.name, "server name", 96, false)?;
        text(&self.group, "server group", 96, true)?;
        text(&self.target, "SSH target", 512, false)?;
        if let Some(id) = &self.credential {
            text(id, "credential reference", 64, false)?;
        }
        for (value, name, limit) in [
            (&self.user, "username", 256),
            (&self.identity, "identity path", 4096),
            (&self.config, "SSH config path", 4096),
        ] {
            if let Some(value) = value {
                text(value, name, limit, false)?;
            }
        }
        SshOptions {
            target: self.target.clone(),
            port: self.port,
            user: self.user.clone(),
            identity: self.identity.clone(),
            config: self.config.clone(),
            auth: self.auth,
        }
        .args()?;
        Ok(())
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
pub enum LayoutNode {
    Pane {
        pane: u32,
    },
    Split {
        id: String,
        axis: Axis,
        ratio: f64,
        first: Box<LayoutNode>,
        second: Box<LayoutNode>,
    },
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Axis {
    Vertical,
    Horizontal,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SavedPane {
    pub id: u32,
    pub connection: Profile,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SavedLayout {
    pub id: String,
    pub name: String,
    pub focused: u32,
    pub tree: LayoutNode,
    pub panes: Vec<SavedPane>,
}
impl SavedLayout {
    pub fn validate(&self) -> Result<(), String> {
        text(&self.id, "layout ID", 64, false)?;
        text(&self.name, "layout name", 96, false)?;
        if self.panes.is_empty() || self.panes.len() > 4 {
            return Err("A saved layout needs 1–4 panes.".into());
        }
        let mut ids = HashSet::new();
        for pane in &self.panes {
            if pane.id == 0 || !ids.insert(pane.id) {
                return Err("Invalid pane IDs.".into());
            }
            pane.connection.validate()?;
        }
        let mut leaves = HashSet::new();
        let mut splits = HashSet::new();
        fn visit(
            node: &LayoutNode,
            depth: u8,
            leaves: &mut HashSet<u32>,
            splits: &mut HashSet<String>,
        ) -> Result<(), String> {
            if depth > 8 {
                return Err("Layout is too deeply nested.".into());
            }
            match node {
                LayoutNode::Pane { pane } => {
                    if !leaves.insert(*pane) {
                        return Err("A pane appears more than once.".into());
                    }
                }
                LayoutNode::Split {
                    id,
                    ratio,
                    first,
                    second,
                    ..
                } => {
                    text(id, "split ID", 64, false)?;
                    if !splits.insert(id.clone())
                        || !ratio.is_finite()
                        || !(0.15..=0.85).contains(ratio)
                    {
                        return Err("Invalid split geometry.".into());
                    }
                    visit(first, depth + 1, leaves, splits)?;
                    visit(second, depth + 1, leaves, splits)?;
                }
            }
            Ok(())
        }
        visit(&self.tree, 0, &mut leaves, &mut splits)?;
        if ids != leaves || !ids.contains(&self.focused) {
            return Err("Layout panes and geometry do not match.".into());
        }
        Ok(())
    }
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Config {
    pub version: u32,
    #[serde(default)]
    pub profiles: Vec<Profile>,
    #[serde(default)]
    pub layouts: Vec<SavedLayout>,
}
impl Default for Config {
    fn default() -> Self {
        Self {
            version: 1,
            profiles: vec![],
            layouts: vec![],
        }
    }
}
impl Config {
    pub fn validate(&self) -> Result<(), String> {
        if self.version != 1 {
            return Err("Unsupported config version; the existing file was not changed.".into());
        }
        if self.profiles.len() > 128 || self.layouts.len() > 32 {
            return Err("Config has too many profiles or layouts.".into());
        }
        let mut ids = HashSet::new();
        for profile in &self.profiles {
            profile.validate()?;
            if !ids.insert(&profile.id) {
                return Err("Duplicate profile ID.".into());
            }
        }
        let mut names = HashSet::new();
        for layout in &self.layouts {
            layout.validate()?;
            if !names.insert(&layout.id) {
                return Err("Duplicate layout ID.".into());
            }
        }
        if serde_json::to_vec(self)
            .map_err(|_| "Could not encode config.")?
            .len()
            > 60_000
        {
            return Err("Config exceeds the 60 KB safety limit.".into());
        }
        Ok(())
    }
}
