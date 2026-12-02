//! Opaque path handles separate actual filesystem names from display text.
use super::{
    model::{Entry, Error, FileKind, Metadata, Path, Result},
    paths,
};
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashMap};
#[derive(Clone)]
pub struct Record {
    pub entry: Entry,
    pub path: Path,
}
struct Snapshot {
    id: u32,
    directory: u32,
    parent: u32,
    home: u32,
    path: Path,
    records: Vec<Record>,
}
#[derive(Default)]
pub struct Catalog {
    next: u32,
    directories: BTreeMap<u32, Path>,
    snapshots: HashMap<u8, Snapshot>,
    revisions: HashMap<u8, u32>,
}
impl Catalog {
    pub fn id(&mut self) -> Result<u32> {
        self.next = self
            .next
            .checked_add(1)
            .ok_or_else(|| Error::new("LIMIT", "File handle IDs exhausted. Restart WASH."))?;
        Ok(self.next)
    }
    pub fn directory(&mut self, path: Path) -> Result<u32> {
        if let Some((id, _)) = self.directories.iter().find(|(_, value)| **value == path) {
            return Ok(*id);
        }
        let id = self.id()?;
        self.directories.insert(id, path);
        while self.directories.len() > 256 {
            self.directories.pop_first();
        }
        Ok(id)
    }
    pub fn resolve(&self, id: u32) -> Result<Path> {
        if let Some(path) = self.directories.get(&id) {
            return Ok(path.clone());
        }
        self.record(id).map(|r| r.path)
    }
    pub fn record(&self, id: u32) -> Result<Record> {
        self.snapshots
            .values()
            .flat_map(|s| &s.records)
            .find(|r| r.entry.id == id)
            .cloned()
            .ok_or_else(|| {
                Error::new(
                    "STALE_SELECTION",
                    "The file list changed. Refresh and select the item again.",
                )
            })
    }
    pub fn begin(&mut self, panel: u8) -> Result<u32> {
        if panel > 1 {
            return Err(Error::new("PANEL", "Unknown file panel."));
        }
        let revision = self.id()?;
        self.revisions.insert(panel, revision);
        Ok(revision)
    }
    pub fn install(
        &mut self,
        panel: u8,
        revision: u32,
        path: Path,
        home: Path,
        mut files: Vec<(Vec<u8>, Metadata)>,
    ) -> Result<Value> {
        if self.revisions.get(&panel) != Some(&revision) {
            return Err(Error::new(
                "STALE_LIST",
                "A newer navigation request replaced this listing.",
            ));
        }
        if panel > 1 {
            return Err(Error::new("PANEL", "Unknown file panel."));
        }
        files.sort_by(|(a, am), (b, bm)| {
            let rank = |kind: &FileKind| if *kind == FileKind::Directory { 0 } else { 1 };
            rank(&am.kind)
                .cmp(&rank(&bm.kind))
                .then_with(|| {
                    paths::display(a)
                        .to_lowercase()
                        .cmp(&paths::display(b).to_lowercase())
                })
                .then_with(|| a.cmp(b))
        });
        let id = self.id()?;
        let directory = self.directory(path.clone())?;
        let parent = self.directory(paths::parent(&path))?;
        let home = self.directory(home)?;
        let mut records = Vec::with_capacity(files.len());
        let mut memory = 0;
        for (name, meta) in files {
            let child = paths::child(&path, &name)?;
            memory += match &child {
                Path::Local(p) => p.as_os_str().as_encoded_bytes().len(),
                Path::Remote { path, .. } => path.len(),
            };
            if memory > 16 * 1024 * 1024 {
                return Err(Error::new(
                    "DIRECTORY_LIMIT",
                    "Directory path data exceeds the 16 MiB listing limit.",
                ));
            }
            let editable_name = std::str::from_utf8(&name)
                .ok()
                .filter(|s| !s.chars().any(char::is_control))
                .map(str::to_owned);
            let name = paths::display(&name);
            if name.len() > 16384 {
                return Err(Error::new(
                    "DIRECTORY_LIMIT",
                    "A filename exceeds the 16 KiB display limit.",
                ));
            }
            records.push(Record {
                entry: Entry {
                    id: self.id()?,
                    name,
                    editable_name,
                    kind: meta.kind,
                    size: meta.size.to_string(),
                    modified: meta.modified,
                    permissions: meta.permissions,
                },
                path: child,
            });
        }
        self.snapshots.insert(
            panel,
            Snapshot {
                id,
                directory,
                parent,
                home,
                path,
                records,
            },
        );
        self.page(panel, id, 0)
    }
    pub fn page(&self, panel: u8, id: u32, offset: u32) -> Result<Value> {
        let snapshot = self
            .snapshots
            .get(&panel)
            .filter(|s| s.id == id)
            .ok_or_else(|| {
                Error::new(
                    "STALE_LIST",
                    "Directory changed while listing. Refresh to retry.",
                )
            })?;
        let offset = offset as usize;
        if offset > snapshot.records.len() {
            return Err(Error::new("PAGE", "Invalid directory page."));
        }
        let mut entries = Vec::new();
        let mut size = 0;
        let mut next = offset;
        while let Some(record) = snapshot.records.get(next) {
            let bytes = serde_json::to_vec(&record.entry)
                .map_err(|_| Error::new("FILE_IO", "Could not encode file metadata."))?
                .len();
            if size + bytes > 40000 || entries.len() >= 200 {
                break;
            }
            size += bytes;
            entries.push(record.entry.clone());
            next += 1;
        }
        let editable = paths::editable(&snapshot.path).filter(|p| p.len() <= 4096);
        Ok(
            json!({"kind":"listing","panel":panel,"snapshot":id,"directory":snapshot.directory,"parent":snapshot.parent,"home":snapshot.home,"path":paths::text(&snapshot.path),"editable_path":editable,"context":snapshot.path.context(),"entries":entries,"next":if next<snapshot.records.len(){Some(next as u32)}else{None},"total":snapshot.records.len()}),
        )
    }
}
