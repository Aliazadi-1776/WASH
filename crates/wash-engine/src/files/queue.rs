use super::{
    job::{self, Job, Spec, State, View},
    model::{Decision, Error, FileKind, Result},
    paths,
    provider::Remotes,
};
use crate::protocol::{Frame, Kind};
use serde_json::json;
use std::{
    sync::{
        Arc, Condvar, Mutex,
        atomic::{AtomicBool, AtomicU32, Ordering},
        mpsc::SyncSender,
    },
    thread,
};
pub(super) struct Inner {
    pub jobs: Mutex<Vec<Job>>,
    pub wake: Condvar,
    pub stop: AtomicBool,
    pub remotes: Remotes,
    pub output: SyncSender<Frame>,
    next: AtomicU32,
}
pub struct Queue {
    pub(super) inner: Arc<Inner>,
    workers: Mutex<Vec<thread::JoinHandle<()>>>,
}
impl Inner {
    pub fn emit(&self, view: &View) {
        let _ = self.output.send(Frame::json(
            Kind::Event,
            0,
            json!({"type":"files","event":{"kind":"transfer","job":view}}),
        ));
    }
    pub fn update(&self, id: u32, change: impl FnOnce(&mut Job)) {
        let view = {
            let mut jobs = self.jobs.lock().unwrap();
            let Some(job) = jobs.iter_mut().find(|j| j.view.id == id) else {
                return;
            };
            change(job);
            job.view.clone()
        };
        self.emit(&view);
    }
}
impl Queue {
    pub fn new(remotes: Remotes, output: SyncSender<Frame>) -> Self {
        let inner = Arc::new(Inner {
            jobs: Mutex::new(Vec::new()),
            wake: Condvar::new(),
            stop: AtomicBool::new(false),
            remotes,
            output,
            next: AtomicU32::new(1),
        });
        let workers = (0..2)
            .map(|_| {
                let inner = inner.clone();
                thread::spawn(move || super::worker::run(inner))
            })
            .collect();
        Self {
            inner,
            workers: Mutex::new(workers),
        }
    }
    pub fn enqueue(&self, specs: Vec<Spec>) -> Result<Vec<u32>> {
        let mut jobs = self.inner.jobs.lock().unwrap();
        if specs.is_empty() || specs.len() > 200 || jobs.len() + specs.len() > 200 {
            return Err(Error::new(
                "QUEUE_LIMIT",
                "Queue limit is 200 items. Clear finished items or transfer a smaller selection.",
            ));
        }
        let mut added = Vec::new();
        for spec in specs {
            if spec.source.context().is_some() == spec.directory.context().is_some() {
                return Err(Error::new(
                    "TRANSFER_DIRECTION",
                    "Choose one local pane and one remote pane.",
                ));
            }
            let context = spec.source.context().or(spec.directory.context()).unwrap();
            let id = self.inner.next.fetch_add(1, Ordering::Relaxed);
            let destination = paths::child(&spec.directory, &spec.name)
                .map(|p| paths::text(&p))
                .unwrap_or_else(|_| {
                    format!(
                        "{} / {}",
                        paths::text(&spec.directory),
                        paths::display(&spec.name)
                    )
                });
            let view = View {
                id,
                source: paths::text(&spec.source).chars().take(1024).collect(),
                destination: destination.chars().take(1024).collect(),
                context,
                state: State::Queued,
                total: None,
                transferred: "0".into(),
                error: None,
                partial: None,
                started: None,
                ended: None,
                warnings: Vec::new(),
                warning_count: 0,
                can_overwrite: false,
            };
            added.push(view.clone());
            jobs.push(Job {
                view,
                spec,
                cancel: Arc::new(AtomicBool::new(false)),
                collision: None,
                approved: None,
            });
        }
        drop(jobs);
        for view in &added {
            self.inner.emit(view);
        }
        self.inner.wake.notify_all();
        Ok(added.iter().map(|j| j.id).collect())
    }
    pub fn cancel(&self, id: u32) -> Result<()> {
        let view = {
            let mut jobs = self.inner.jobs.lock().unwrap();
            let job = jobs
                .iter_mut()
                .find(|j| j.view.id == id)
                .ok_or_else(|| Error::new("TRANSFER", "Transfer no longer exists."))?;
            if job.view.state.terminal() {
                return Ok(());
            }
            job.cancel.store(true, Ordering::Release);
            if matches!(job.view.state, State::Queued | State::Waiting) {
                job.view.state = State::Cancelled;
                job.view.ended = Some(job::now());
            } else {
                job.view.state = State::Cancelling;
            }
            job.view.clone()
        };
        self.inner.emit(&view);
        Ok(())
    }
    pub fn resolve(&self, id: u32, decision: Decision, name: Option<String>) -> Result<()> {
        let view = {
            let mut jobs = self.inner.jobs.lock().unwrap();
            let job = jobs
                .iter_mut()
                .find(|j| j.view.id == id)
                .ok_or_else(|| Error::new("TRANSFER", "Transfer no longer exists."))?;
            if job.view.state != State::Waiting {
                return Err(Error::new(
                    "TRANSFER_STATE",
                    "This transfer is not waiting for a collision decision.",
                ));
            }
            match decision {
                Decision::Skip => {
                    job.view.state = State::Skipped;
                    job.view.ended = Some(job::now());
                }
                Decision::Overwrite => {
                    if !job.view.can_overwrite {
                        return Err(Error::new(
                            "DIRECTORY_EXISTS",
                            "Only a regular file can be explicitly overwritten. Choose a new name for directories or links.",
                        ));
                    }
                    job.approved = job.collision.clone();
                    job.view.state = State::Queued;
                }
                Decision::Rename => {
                    let name = name.ok_or_else(|| {
                        Error::new("INVALID_NAME", "Enter a destination filename.")
                    })?;
                    paths::child(&job.spec.directory, name.as_bytes())?;
                    job.spec.name = name.into_bytes();
                    job.approved = None;
                    job.collision = None;
                    job.view.destination =
                        paths::text(&paths::child(&job.spec.directory, &job.spec.name)?)
                            .chars()
                            .take(1024)
                            .collect();
                    job.view.state = State::Queued;
                }
            }
            job.view.clone()
        };
        self.inner.emit(&view);
        self.inner.wake.notify_all();
        Ok(())
    }
    pub fn retry(&self, id: u32) -> Result<Vec<u32>> {
        let spec = {
            let jobs = self.inner.jobs.lock().unwrap();
            let job = jobs
                .iter()
                .find(|j| j.view.id == id)
                .ok_or_else(|| Error::new("TRANSFER", "Transfer no longer exists."))?;
            if !matches!(job.view.state, State::Failed | State::Cancelled) {
                return Err(Error::new(
                    "TRANSFER_STATE",
                    "Retry applies to failed or cancelled transfers.",
                ));
            }
            job.spec.clone()
        };
        self.enqueue(vec![spec])
    }
    pub fn clear(&self) -> Vec<u32> {
        let mut jobs = self.inner.jobs.lock().unwrap();
        let ids = jobs
            .iter()
            .filter(|j| j.view.state.terminal() && j.view.partial.is_none())
            .map(|j| j.view.id)
            .collect::<Vec<_>>();
        jobs.retain(|j| !ids.contains(&j.view.id));
        ids
    }
    pub fn shutdown(&self) {
        self.inner.stop.store(true, Ordering::Release);
        for job in self.inner.jobs.lock().unwrap().iter_mut() {
            job.cancel.store(true, Ordering::Release);
        }
        self.inner.wake.notify_all();
    }
    pub fn join(&self) {
        for worker in self.workers.lock().unwrap().drain(..) {
            let _ = worker.join();
        }
    }
}
impl Drop for Queue {
    fn drop(&mut self) {
        self.shutdown();
        self.join();
    }
}
pub(super) fn overwrite_allowed(source: FileKind, destination: FileKind) -> bool {
    source == FileKind::File && destination == FileKind::File
}
