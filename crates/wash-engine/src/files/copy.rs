//! Bounded plans and streamed copies; publish only a verified temporary destination.
use super::{
    model::{Error, FileKind, Metadata, Path, Result},
    operations, paths,
    provider::{Provider, Remotes},
    wire,
};
use std::{
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant},
};
struct Item {
    source: Path,
    relative: Vec<Vec<u8>>,
    metadata: Metadata,
}
pub struct CopyResult {
    pub total: u64,
    pub warnings: Vec<String>,
    pub warning_count: u32,
}
fn cancelled(cancel: &AtomicBool) -> Result<()> {
    if cancel.load(Ordering::Acquire) {
        Err(Error::new("CANCELLED", "Transfer cancelled."))
    } else {
        Ok(())
    }
}
pub struct Request<'a> {
    pub source: &'a Path,
    pub destination: &'a Path,
    pub temporary: &'a Path,
    pub expected: Option<Metadata>,
    pub preserve: bool,
}
pub fn run(
    request: Request<'_>,
    remotes: &Remotes,
    cancel: &AtomicBool,
    mut progress: impl FnMut(&'static str, u64, u64),
) -> Result<CopyResult> {
    let Request {
        source,
        destination,
        temporary,
        expected,
        preserve,
    } = request;
    let overwrite = expected.is_some();
    cancelled(cancel)?;
    let mut reader = Provider::for_path(source, remotes, cancel)?;
    let mut writer = Provider::for_path(destination, remotes, cancel)?;
    let metadata = reader.stat(source, cancel)?;
    if !matches!(metadata.kind, FileKind::File | FileKind::Directory) {
        return Err(Error::new(
            "FILE_TYPE",
            "Symbolic links and special files are not followed. Select the regular target explicitly.",
        ));
    }
    let mut items = Vec::new();
    let mut total = 0;
    let mut memory = 0;
    let mut warnings = Vec::new();
    let mut warning_count = 0;
    let root = Item {
        source: source.clone(),
        relative: Vec::new(),
        metadata: metadata.clone(),
    };
    plan(
        &mut reader,
        root,
        &mut items,
        &mut total,
        &mut memory,
        &mut warnings,
        &mut warning_count,
        cancel,
        0,
    )?;
    progress("preparing", 0, total);
    cancelled(cancel)?;
    if metadata.kind == FileKind::Directory {
        writer.mkdir(temporary, cancel)?;
    }
    let mut transferred = 0;
    let mut last = Instant::now() - Duration::from_secs(1);
    for item in &items {
        cancelled(cancel)?;
        let mut output = temporary.clone();
        for component in &item.relative {
            output = paths::child(&output, component)?;
        }
        if item.metadata.kind == FileKind::Directory {
            if !item.relative.is_empty() {
                writer.mkdir(&output, cancel)?;
            }
            continue;
        }
        let input = reader.open(&item.source, false, cancel)?;
        let target = writer.open(&output, true, cancel)?;
        let result = (|| {
            let mut input = input;
            let mut target = target;
            let start = reader.fstat(&input, cancel)?;
            if start.kind != FileKind::File
                || start.size != item.metadata.size
                || start.modified != item.metadata.modified
            {
                return Err(Error::new(
                    "SOURCE_CHANGED",
                    "Source changed while preparing the transfer. Retry with a stable file.",
                ));
            }
            let mut offset = 0;
            while offset < start.size {
                cancelled(cancel)?;
                let length = (start.size - offset).min((wire::CHUNK * 16) as u64) as usize;
                let bytes = reader.read(&mut input, offset, length, cancel)?;
                writer.write(&mut target, offset, &bytes, cancel)?;
                offset += bytes.len() as u64;
                transferred += bytes.len() as u64;
                if last.elapsed() >= Duration::from_millis(200) {
                    progress("transferring", transferred, total);
                    last = Instant::now();
                }
            }
            let end = reader.fstat(&input, cancel)?;
            if end.size != start.size || end.modified != start.modified {
                return Err(Error::new(
                    "SOURCE_CHANGED",
                    "Source changed during the transfer. The previous destination is unchanged.",
                ));
            }
            writer.flush(&target, cancel)?;
            reader.close(input, cancel)?;
            writer.close(target, cancel)?;
            let actual = writer.stat(&output, cancel)?;
            if actual.kind != FileKind::File || actual.size != start.size {
                return Err(Error::new(
                    "VERIFY_FAILED",
                    "Destination size verification failed. The previous destination is unchanged.",
                ));
            }
            Ok(())
        })();
        result?;
    }
    progress("verifying", transferred, total);
    cancelled(cancel)?;
    if preserve {
        for item in items.iter().rev() {
            let mut output = temporary.clone();
            for component in &item.relative {
                output = paths::child(&output, component)?;
            }
            writer.setstat(&output, &item.metadata, cancel)?;
        }
    }
    cancelled(cancel)?;
    if metadata.kind == FileKind::Directory && overwrite {
        return Err(Error::new(
            "DIRECTORY_EXISTS",
            "Directories are never merged or replaced. Choose a new name.",
        ));
    }
    if let Some(expected) = expected
        && operations::exists(&mut writer, destination, cancel)?.as_ref() != Some(&expected)
    {
        return Err(Error::new(
            "DESTINATION_CHANGED",
            "Destination changed after overwrite approval. Retry and review the current file.",
        ));
    }
    writer.rename(temporary, destination, overwrite, cancel)?;
    Ok(CopyResult {
        total,
        warnings,
        warning_count,
    })
}
#[allow(clippy::too_many_arguments)]
fn plan(
    provider: &mut Provider,
    item: Item,
    items: &mut Vec<Item>,
    total: &mut u64,
    memory: &mut usize,
    warnings: &mut Vec<String>,
    warning_count: &mut u32,
    cancel: &AtomicBool,
    depth: usize,
) -> Result<()> {
    cancelled(cancel)?;
    if depth > 64 || items.len() >= 10000 {
        return Err(Error::new(
            "RECURSION_LIMIT",
            "Transfer exceeds 64 levels or 10000 entries. Transfer smaller groups.",
        ));
    }
    if matches!(item.metadata.kind, FileKind::Symlink | FileKind::Other) {
        *warning_count += 1;
        if warnings.len() < 32 {
            warnings.push(format!(
                "Not copied: {} (symbolic link or special file)",
                paths::text(&item.source)
                    .chars()
                    .take(200)
                    .collect::<String>()
            ));
        }
        return Ok(());
    }
    *memory += paths::text(&item.source).len() + item.relative.iter().map(Vec::len).sum::<usize>();
    if *memory > 16 * 1024 * 1024 {
        return Err(Error::new(
            "PLAN_LIMIT",
            "Transfer path plan exceeds the 16 MiB limit. Transfer smaller groups.",
        ));
    }
    let children = if item.metadata.kind == FileKind::Directory {
        provider.list(&item.source, cancel)?
    } else {
        *total = total.checked_add(item.metadata.size).ok_or_else(|| {
            Error::new("SIZE_LIMIT", "Transfer size exceeds the supported range.")
        })?;
        Vec::new()
    };
    let base = item.source.clone();
    let relative = item.relative.clone();
    items.push(item);
    for (name, metadata) in children {
        let source = paths::child(&base, &name)?;
        let mut next = relative.clone();
        next.push(name);
        plan(
            provider,
            Item {
                source,
                relative: next,
                metadata,
            },
            items,
            total,
            memory,
            warnings,
            warning_count,
            cancel,
            depth + 1,
        )?;
    }
    Ok(())
}
pub fn cleanup(temporary: &Path, remotes: &Remotes) -> bool {
    let cancel = AtomicBool::new(false);
    let result = (|| {
        let mut provider = Provider::existing(temporary, remotes)?;
        match operations::exists(&mut provider, temporary, &cancel)? {
            None => Ok(()),
            Some(meta) => {
                // A directory partial is intentionally retained rather than hiding a long
                // recursive deletion behind Cancel. Its exact path stays visible in the queue.
                if meta.kind == FileKind::Directory {
                    return Err(Error::new("PARTIAL", "Partial directory retained."));
                }
                provider.remove(temporary, false, &cancel)
            }
        }
    })();
    result.is_ok()
}
