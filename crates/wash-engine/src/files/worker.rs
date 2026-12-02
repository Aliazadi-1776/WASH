use super::{
    copy,
    job::{self, Failure, Spec, State},
    model::{Error, Metadata, Path, Result},
    operations, paths,
    provider::Provider,
    queue::{Inner, overwrite_allowed},
};
use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
};
pub(super) fn run(inner: Arc<Inner>) {
    loop {
        let selected = {
            let mut jobs = inner.jobs.lock().unwrap();
            loop {
                if inner.stop.load(Ordering::Acquire) {
                    return;
                }
                if let Some(job) = jobs.iter_mut().find(|j| j.view.state == State::Queued) {
                    job.view.state = State::Preparing;
                    job.view.started = Some(job::now());
                    break (
                        job.view.id,
                        job.spec.clone(),
                        job.cancel.clone(),
                        job.approved.clone(),
                        job.view.clone(),
                    );
                }
                jobs = inner.wake.wait(jobs).unwrap();
            }
        };
        let (id, spec, cancel, approved, view) = selected;
        inner.emit(&view);
        let mut temporary = None;
        let result = process(&inner, id, &spec, &cancel, approved, &mut temporary);
        match result {
            Ok(Some(result)) => inner.update(id, |j| {
                j.view.state = State::Completed;
                j.view.total = Some(result.total.to_string());
                j.view.transferred = result.total.to_string();
                j.view.partial = None;
                j.view.error = None;
                j.view.warnings = result.warnings;
                j.view.warning_count = result.warning_count;
                j.view.ended = Some(job::now());
            }),
            Ok(None) => {}
            Err(error) => {
                let partial = temporary
                    .filter(|path| !copy::cleanup(path, &inner.remotes))
                    .map(|p| paths::text(&p).chars().take(2048).collect());
                inner.update(id, |j| {
                    j.view.state = if cancel.load(Ordering::Acquire) || error.code == "CANCELLED" {
                        State::Cancelled
                    } else {
                        State::Failed
                    };
                    j.view.error = Some(Failure {
                        code: error.code.into(),
                        message: error.message,
                    });
                    j.view.partial = partial;
                    j.view.ended = Some(job::now());
                });
            }
        }
    }
}
fn process(
    inner: &Inner,
    id: u32,
    spec: &Spec,
    cancel: &AtomicBool,
    approved: Option<Metadata>,
    temporary: &mut Option<Path>,
) -> Result<Option<copy::CopyResult>> {
    if cancel.load(Ordering::Acquire) {
        return Err(Error::new("CANCELLED", "Transfer cancelled."));
    }
    let destination = paths::child(&spec.directory, &spec.name)?;
    let overwrite = {
        let mut source = Provider::for_path(&spec.source, &inner.remotes, cancel)?;
        let mut target = Provider::for_path(&spec.directory, &inner.remotes, cancel)?;
        operations::ensure_directory(&mut target, &spec.directory, cancel)?;
        let existing = operations::exists(&mut target, &destination, cancel)?;
        if let Some(metadata) = existing {
            if approved.as_ref() != Some(&metadata) {
                let kind = source.stat(&spec.source, cancel)?.kind;
                inner.update(id, |j| {
                    j.view.state = State::Waiting;
                    j.view.can_overwrite = overwrite_allowed(kind, metadata.kind.clone());
                    j.collision = Some(metadata);
                    j.approved = None;
                });
                return Ok(None);
            }
            true
        } else {
            false
        }
    };
    let temp = paths::child(
        &spec.directory,
        format!(".wash-part-{}", paths::nonce()?).as_bytes(),
    )?;
    *temporary = Some(temp.clone());
    let result = copy::run(
        copy::Request {
            source: &spec.source,
            destination: &destination,
            temporary: &temp,
            expected: if overwrite { approved } else { None },
            preserve: spec.preserve,
        },
        &inner.remotes,
        cancel,
        |state, transferred, total| {
            if cancel.load(Ordering::Acquire) {
                return;
            }
            inner.update(id, |j| {
                if j.view.state != State::Cancelling {
                    j.view.state = match state {
                        "preparing" => State::Preparing,
                        "verifying" => State::Verifying,
                        _ => State::Transferring,
                    };
                    j.view.total = Some(total.to_string());
                    j.view.transferred = transferred.to_string();
                }
            });
        },
    )?;
    Ok(Some(result))
}
