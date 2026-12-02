use super::{
    auth::Hub,
    catalog::Catalog,
    model::{Error, FileKind, Path, Request, Result},
    paths,
    provider::{Provider, Remotes},
    remote::Remote,
};
use crate::protocol::{Frame, Kind};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicU32, AtomicUsize, Ordering},
        mpsc::SyncSender,
    },
    thread,
};
pub struct Manager {
    pub catalog: Arc<Mutex<Catalog>>,
    pub remotes: Remotes,
    pub hub: Arc<Hub>,
    pub output: SyncSender<Frame>,
    next: AtomicU32,
    workers: Arc<AtomicUsize>,
    pub stop: Arc<AtomicBool>,
    pub queue: super::queue::Queue,
    executable: String,
}
impl Manager {
    pub fn new(executable: String, output: SyncSender<Frame>) -> Self {
        let remotes = Arc::new(Mutex::new(HashMap::new()));
        let queue = super::queue::Queue::new(remotes.clone(), output.clone());
        Self {
            queue,
            catalog: Arc::new(Mutex::new(Catalog::default())),
            remotes,
            hub: Arc::new(Hub::default()),
            output,
            next: AtomicU32::new(1),
            workers: Arc::new(AtomicUsize::new(0)),
            stop: Arc::new(AtomicBool::new(false)),
            executable,
        }
    }
    pub fn handle(&self, request: Request, id: u32) {
        match request {
            Request::AuthReply { prompt, answer } => self.reply(
                id,
                self.hub.reply(prompt, answer).map(|_| json!({"kind":"ok"})),
            ),
            Request::Connect {
                connection,
                credential,
            } => {
                if self.remotes.lock().unwrap().len() >= 4 {
                    self.reply(
                        id,
                        Err(Error::new(
                            "SFTP_LIMIT",
                            "Close an SFTP server before opening another (limit 4).",
                        )),
                    );
                    return;
                }
                if let Err(message) = connection.args() {
                    self.reply(id, Err(Error::new("SSH_OPTIONS", message)));
                    return;
                }
                let context = self.next.fetch_add(1, Ordering::Relaxed);
                let remote = Arc::new(Remote::new(
                    context,
                    connection,
                    credential,
                    self.executable.clone(),
                    self.hub.clone(),
                    self.output.clone(),
                ));
                self.remotes.lock().unwrap().insert(context, remote.clone());
                self.reply(id, Ok(json!({"kind":"opened","context":context})));
                let output = self.output.clone();
                let catalog = self.catalog.clone();
                let stop = self.stop.clone();
                thread::spawn(move || {
                    let result = (|| {
                        let mut client = remote.acquire(&stop)?;
                        let home = client.realpath(b".", &stop)?;
                        let directory = catalog.lock().unwrap().directory(Path::Remote {
                            context,
                            path: home,
                        })?;
                        Ok::<_, Error>(directory)
                    })();
                    let event = match result {
                        Ok(home) => json!({"kind":"connected","context":context,"home":home}),
                        Err(error) => {
                            json!({"kind":"disconnected","context":context,"code":error.code,"message":error.message})
                        }
                    };
                    let _ = output.send(Frame::json(
                        Kind::Event,
                        0,
                        json!({"type":"files","event":event}),
                    ));
                });
            }
            Request::Disconnect { context } => {
                let remote = self.remotes.lock().unwrap().remove(&context);
                if let Some(remote) = remote {
                    remote.close();
                }
                self.reply(id, Ok(json!({"kind":"ok"})));
            }
            Request::List {
                panel,
                context,
                directory,
                path,
                snapshot,
                offset,
            } => {
                if let Some(snapshot) = snapshot {
                    self.reply(
                        id,
                        self.catalog
                            .lock()
                            .unwrap()
                            .page(panel, snapshot, offset.unwrap_or(0)),
                    );
                    return;
                }
                let revision = match self.catalog.lock().unwrap().begin(panel) {
                    Ok(revision) => revision,
                    Err(error) => {
                        self.reply(id, Err(error));
                        return;
                    }
                };
                let base = if let Some(directory) = directory {
                    self.catalog.lock().unwrap().resolve(directory)
                } else if let Some(context) = context {
                    Ok(Path::Remote {
                        context,
                        path: b".".to_vec(),
                    })
                } else {
                    paths::home()
                };
                let base = match base {
                    Ok(base) => base,
                    Err(e) => {
                        self.reply(id, Err(e));
                        return;
                    }
                };
                if base.context() != context {
                    self.reply(
                        id,
                        Err(Error::new(
                            "PATH_CONTEXT",
                            "Directory belongs to a different file pane.",
                        )),
                    );
                    return;
                }
                let requested = match (path, base) {
                    (Some(text), Path::Local(base)) => {
                        if text.contains('\0') {
                            Err(Error::new("INVALID_PATH", "Path contains NUL."))
                        } else {
                            Ok(Path::Local(base.join(text)))
                        }
                    }
                    (Some(text), Path::Remote { context, path }) => {
                        if text.starts_with('/') {
                            Ok(Path::Remote {
                                context,
                                path: text.into_bytes(),
                            })
                        } else {
                            let mut base = path;
                            if !base.ends_with(b"/") {
                                base.push(b'/');
                            }
                            base.extend_from_slice(text.as_bytes());
                            Ok(Path::Remote {
                                context,
                                path: base,
                            })
                        }
                    }
                    (None, base) => Ok(base),
                };
                let remotes = self.remotes.clone();
                let catalog = self.catalog.clone();
                let stop = self.stop.clone();
                self.work(id, move || {
                    let requested = requested?;
                    let mut provider = Provider::for_path(&requested, &remotes, &stop)?;
                    let path = provider.canonical(&requested, &stop)?;
                    if provider.stat(&path, &stop)?.kind != FileKind::Directory {
                        return Err(Error::new("NOT_DIRECTORY", "Choose a directory."));
                    }
                    let files = provider.list(&path, &stop)?;
                    let home = if let Some(context) = path.context() {
                        provider.canonical(
                            &Path::Remote {
                                context,
                                path: b".".to_vec(),
                            },
                            &stop,
                        )?
                    } else {
                        paths::home()?
                    };
                    catalog
                        .lock()
                        .unwrap()
                        .install(panel, revision, path, home, files)
                });
            }
            request => self.action(request, id),
        }
    }
    pub fn reply(&self, id: u32, result: Result<Value>) {
        reply(&self.output, id, result);
    }
    pub(super) fn work(&self, id: u32, task: impl FnOnce() -> Result<Value> + Send + 'static) {
        if self.workers.fetch_add(1, Ordering::AcqRel) >= 4 {
            self.workers.fetch_sub(1, Ordering::AcqRel);
            self.reply(
                id,
                Err(Error::new(
                    "FILE_BUSY",
                    "File operations are busy. Wait and retry.",
                )),
            );
            return;
        }
        let workers = self.workers.clone();
        let output = self.output.clone();
        thread::spawn(move || {
            reply(&output, id, task());
            workers.fetch_sub(1, Ordering::AcqRel);
        });
    }
    pub fn shutdown(&self) {
        self.stop.store(true, Ordering::Release);
        self.queue.shutdown();
        for remote in self.remotes.lock().unwrap().values() {
            remote.close();
        }
    }
}
fn reply(output: &SyncSender<Frame>, id: u32, result: Result<Value>) {
    let mut frame = match result {
        Ok(data)
            if data
                .get("path")
                .and_then(Value::as_str)
                .is_some_and(|p| p.len() > 16384) =>
        {
            crate::protocol::failure(
                id,
                "FILE_LIMIT",
                "The path exceeds the 16 KiB display limit.",
            )
        }
        Ok(data) => Frame::json(Kind::Control, id, json!({"type":"files","data":data})),
        Err(error) => crate::protocol::failure(id, error.code, &error.message),
    };
    if frame.payload.len() > crate::protocol::MAX_PAYLOAD {
        frame = crate::protocol::failure(
            id,
            "FILE_LIMIT",
            "File metadata exceeds the IPC display limit. Choose a shorter path.",
        );
    }
    let _ = output.send(frame);
}
impl Drop for Manager {
    fn drop(&mut self) {
        self.shutdown();
        self.queue.join();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn oversized_file_metadata_is_a_bounded_error_without_closing_ipc() {
        let (output, receive) = std::sync::mpsc::sync_channel(4);
        reply(
            &output,
            7,
            Ok(json!({"kind":"metadata","path":"x".repeat(17000)})),
        );
        reply(
            &output,
            8,
            Ok(json!({"kind":"listing","entries":["x".repeat(70000)]})),
        );
        reply(&output, 9, Ok(json!({"kind":"ok"})));
        for id in [7, 8] {
            let frame = receive.recv().unwrap();
            assert_eq!(frame.id, id);
            assert!(frame.payload.len() < crate::protocol::MAX_PAYLOAD);
            let data: Value = serde_json::from_slice(&frame.payload).unwrap();
            assert_eq!(data["code"], "FILE_LIMIT");
        }
        assert_eq!(receive.recv().unwrap().id, 9);
    }
}
