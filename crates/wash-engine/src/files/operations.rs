use super::{
    model::{Error, FileKind, Path, Result},
    paths,
    provider::Provider,
};
use std::sync::atomic::{AtomicBool, Ordering};
pub fn ensure_directory(provider: &mut Provider, path: &Path, cancel: &AtomicBool) -> Result<()> {
    if provider.stat(path, cancel)?.kind != FileKind::Directory {
        return Err(Error::new(
            "NOT_DIRECTORY",
            "Choose a destination directory.",
        ));
    }
    Ok(())
}
pub fn exists(
    provider: &mut Provider,
    path: &Path,
    cancel: &AtomicBool,
) -> Result<Option<super::model::Metadata>> {
    match provider.stat(path, cancel) {
        Ok(meta) => Ok(Some(meta)),
        Err(error) if error.code == "NOT_FOUND" => Ok(None),
        Err(error) => Err(error),
    }
}
pub fn delete(
    provider: &mut Provider,
    path: &Path,
    recursive: bool,
    cancel: &AtomicBool,
) -> Result<()> {
    let meta = provider.stat(path, cancel)?;
    if meta.kind != FileKind::Directory {
        return provider.remove(path, false, cancel);
    }
    if !recursive {
        return provider.remove(path, true, cancel);
    }
    if let Path::Local(path) = path {
        std::fs::remove_dir_all(path)?;
        return Ok(());
    }
    let mut budget = 100000;
    remove_remote(provider, path, cancel, 0, &mut budget)
}
fn remove_remote(
    provider: &mut Provider,
    path: &Path,
    cancel: &AtomicBool,
    depth: usize,
    budget: &mut usize,
) -> Result<()> {
    if cancel.load(Ordering::Acquire) {
        return Err(Error::new("CANCELLED", "Delete cancelled."));
    }
    if depth > 64 || *budget == 0 {
        return Err(Error::new(
            "RECURSION_LIMIT",
            "Deletion exceeds 64 levels or 100000 entries. Delete smaller groups.",
        ));
    }
    *budget -= 1;
    let meta = provider.stat(path, cancel)?;
    if meta.kind == FileKind::Directory {
        for (name, _) in provider.list(path, cancel)? {
            let child = paths::child(path, &name)?;
            remove_remote(provider, &child, cancel, depth + 1, budget)?;
        }
        provider.remove(path, true, cancel)
    } else {
        provider.remove(path, false, cancel)
    }
}
