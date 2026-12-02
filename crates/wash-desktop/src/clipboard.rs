//! Private, bounded clipboard IPC between OpenTUI and its focused GTK window.
use gtk::{gdk, glib, prelude::*};
use serde_json::{Value, json};
use std::{
    io::{BufRead, BufReader, Read, Write},
    os::{
        fd::AsRawFd,
        unix::{
            fs::DirBuilderExt,
            net::{UnixListener, UnixStream},
        },
    },
    path::PathBuf,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    time::Duration,
};

const MAX_TEXT: usize = 1024 * 1024;
struct Request {
    value: Value,
    reply: mpsc::Sender<Value>,
}

pub struct Clipboard {
    pub path: PathBuf,
    directory: PathBuf,
    stop: Arc<AtomicBool>,
    source: Option<glib::SourceId>,
}

impl Clipboard {
    pub fn start() -> Result<Self, Box<dyn std::error::Error>> {
        let directory = std::env::temp_dir().join(format!(
            "wash-clipboard-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)?
                .as_nanos()
        ));
        std::fs::DirBuilder::new().mode(0o700).create(&directory)?;
        let path = directory.join("clipboard.sock");
        let listener = UnixListener::bind(&path)?;
        let (mut wake, mut notify) = UnixStream::pair()?;
        wake.set_nonblocking(true)?;
        let (sender, receiver) = mpsc::sync_channel::<Request>(8);
        let display = gdk::Display::default().ok_or("No desktop clipboard display")?;
        let source = glib::source::unix_fd_add_local(
            wake.as_raw_fd(),
            glib::IOCondition::IN,
            move |_, _| {
                let mut bytes = [0; 32];
                while wake.read(&mut bytes).is_ok_and(|n| n > 0) {}
                while let Ok(request) = receiver.try_recv() {
                    let selection = request.value.get("selection").and_then(Value::as_str);
                    let clipboard = if selection == Some("primary") {
                        display.primary_clipboard()
                    } else {
                        display.clipboard()
                    };
                    match request.value.get("operation").and_then(Value::as_str) {
                        Some("write") => {
                            let text = request
                                .value
                                .get("text")
                                .and_then(Value::as_str)
                                .unwrap_or_default();
                            let result = if text.len() <= MAX_TEXT {
                                clipboard.set_text(text);
                                json!({"status":"written"})
                            } else {
                                json!({"status":"failed","error":"Clipboard text exceeds 1 MiB"})
                            };
                            let _ = request.reply.send(result);
                        }
                        Some("read") => {
                            glib::MainContext::default().spawn_local(async move {
                                let result = read_clipboard(clipboard).await;
                                let _ = request.reply.send(result);
                            });
                        }
                        _ => {
                            let _ = request.reply.send(
                                json!({"status":"failed","error":"Invalid clipboard operation"}),
                            );
                        }
                    }
                }
                glib::ControlFlow::Continue
            },
        );
        let stop = Arc::new(AtomicBool::new(false));
        let stopped = stop.clone();
        std::thread::spawn(move || {
            for connection in listener.incoming() {
                if stopped.load(Ordering::Acquire) {
                    break;
                }
                let Ok(mut stream) = connection else {
                    break;
                };
                let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
                let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));
                let mut line = Vec::new();
                let read = BufReader::new(&stream)
                    .take((6 * MAX_TEXT + 1024) as u64)
                    .read_until(b'\n', &mut line);
                if read.is_err() || !line.ends_with(b"\n") {
                    continue;
                }
                let Ok(value) = serde_json::from_slice::<Value>(&line) else {
                    continue;
                };
                let (reply, result) = mpsc::channel();
                if sender.send(Request { value, reply }).is_err() {
                    break;
                }
                if notify.write_all(&[1]).is_err() {
                    break;
                }
                if let Ok(value) = result.recv_timeout(Duration::from_secs(3)) {
                    let _ = writeln!(stream, "{value}");
                }
            }
        });
        Ok(Self {
            path,
            directory,
            stop,
            source: Some(source),
        })
    }
}

impl Drop for Clipboard {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release);
        let _ = UnixStream::connect(&self.path); // Wake the owned listener at shutdown.
        if let Some(source) = self.source.take() {
            source.remove();
        }
        let _ = std::fs::remove_dir_all(&self.directory);
    }
}

// Read a stream instead of allocating an unbounded clipboard string first.
async fn read_clipboard(clipboard: gdk::Clipboard) -> Value {
    let mut read = Box::pin(async move {
        let formats = clipboard.formats();
        if !formats.contain_mime_type("text/plain")
            && !formats.contain_mime_type("text/plain;charset=utf-8")
            && !formats.contains_type(String::static_type())
        {
            return json!({"status":"empty"});
        }
        let result = async {
            let (stream, _) = clipboard
                .read_future(
                    &["text/plain;charset=utf-8", "text/plain"],
                    glib::Priority::DEFAULT,
                )
                .await?;
            let mut data = Vec::new();
            while data.len() <= MAX_TEXT {
                let size = (64 * 1024).min(MAX_TEXT + 1 - data.len());
                let bytes = stream
                    .read_bytes_future(size, glib::Priority::DEFAULT)
                    .await?;
                if bytes.is_empty() {
                    break;
                }
                data.extend_from_slice(&bytes);
            }
            Ok::<_, glib::Error>(data)
        }
        .await;
        match result {
            Ok(data) if data.len() > MAX_TEXT => json!({"status":"limit-exceeded"}),
            Ok(data) if data.is_empty() => json!({"status":"empty"}),
            Ok(data) => match String::from_utf8(data) {
                Ok(text) => json!({"status":"read","text":text}),
                Err(_) => json!({"status":"failed","error":"Clipboard text is not UTF-8"}),
            },
            Err(_) => {
                json!({"status":"failed","error":"The desktop clipboard denied access. Focus WASH and retry."})
            }
        }
    });
    let mut deadline = Box::pin(glib::timeout_future(Duration::from_secs(2)));
    std::future::poll_fn(move |context| {
        if let std::task::Poll::Ready(value) = read.as_mut().poll(context) {
            return std::task::Poll::Ready(value);
        }
        if deadline.as_mut().poll(context).is_ready() {
            return std::task::Poll::Ready(json!({"status":"timed-out"}));
        }
        std::task::Poll::Pending
    })
    .await
}
