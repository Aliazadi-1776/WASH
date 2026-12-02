//! Private askpass bridge. Only OpenSSH's reply pipe receives the answer.
use super::{
    model::{Error, Result},
    paths,
};
use crate::{
    credentials::{self, Binding},
    protocol::{Frame, Kind},
};
use interprocess::local_socket::{
    GenericFilePath, GenericNamespaced, ListenerNonblockingMode, ListenerOptions, Stream,
    prelude::*,
};
use serde::Deserialize;
use serde_json::json;
use std::{
    collections::HashMap,
    io::{Read, Write},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicU32, Ordering},
        mpsc::{self, SyncSender},
    },
    thread,
    time::{Duration, Instant},
};
use zeroize::Zeroizing;
#[derive(Default)]
pub struct Hub {
    next: AtomicU32,
    pending: Mutex<HashMap<u32, mpsc::Sender<Option<Zeroizing<String>>>>>,
}
impl Hub {
    pub fn reply(&self, id: u32, answer: Option<Zeroizing<String>>) -> Result<()> {
        if let Some(value) = answer.as_deref()
            && (value.len() > credentials::MAX_PASSWORD || value.chars().any(char::is_control))
        {
            return Err(Error::new(
                "AUTH_INPUT",
                "Authentication input is too long or contains control characters.",
            ));
        }
        let sender = self.pending.lock().unwrap().remove(&id).ok_or_else(|| {
            Error::new("AUTH_EXPIRED", "This authentication request has expired.")
        })?;
        sender
            .send(answer)
            .map_err(|_| Error::new("AUTH_EXPIRED", "This authentication request has expired."))
    }
    fn ask(
        &self,
        context: u32,
        prompt: &Prompt,
        stop: &AtomicBool,
        output: &SyncSender<Frame>,
    ) -> Result<Option<Zeroizing<String>>> {
        let text = clean(&prompt.text);
        if text.len() > 16384 {
            return Err(Error::new(
                "AUTH_INPUT",
                "The authentication prompt exceeds the display limit.",
            ));
        }
        let id = self
            .next
            .fetch_add(1, Ordering::Relaxed)
            .checked_add(1)
            .ok_or_else(|| Error::new("LIMIT", "Authentication IDs exhausted."))?;
        let (sender, receiver) = mpsc::channel();
        self.pending.lock().unwrap().insert(id, sender);
        let kind = if prompt.hint == "confirm" || prompt.text.contains("yes/no") {
            "confirm"
        } else {
            "secret"
        };
        output.send(Frame::json(Kind::Event,0,json!({"type":"files","event":{"kind":"auth","context":context,"prompt":id,"text":text,"input":kind}}))).map_err(|_|Error::new("CLOSED","WASH is closing."))?;
        let deadline = Instant::now() + Duration::from_secs(180);
        let answer = loop {
            if stop.load(Ordering::Acquire) || Instant::now() > deadline {
                break None;
            }
            match receiver.recv_timeout(Duration::from_millis(100)) {
                Ok(answer) => break answer,
                Err(mpsc::RecvTimeoutError::Disconnected) => break None,
                Err(_) => {}
            }
        };
        self.pending.lock().unwrap().remove(&id);
        let _ = output.send(Frame::json(
            Kind::Event,
            0,
            json!({"type":"files","event":{"kind":"auth_closed","prompt":id}}),
        ));
        Ok(answer)
    }
}
fn clean(value: &str) -> String {
    value
        .chars()
        .flat_map(|c| {
            if c != '\n'
                && (c.is_control() || matches!(c,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}'))
            {
                c.escape_default().collect::<Vec<_>>()
            } else {
                vec![c]
            }
        })
        .collect()
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Prompt {
    text: String,
    hint: String,
}
pub struct Broker {
    pub name: String,
    stop: Arc<AtomicBool>,
    worker: Option<thread::JoinHandle<()>>,
}
impl Broker {
    pub fn new(
        context: u32,
        binding: Option<Binding>,
        hub: Arc<Hub>,
        output: SyncSender<Frame>,
    ) -> Result<Self> {
        let nonce = paths::nonce()?;
        #[cfg(unix)]
        let (name, directory) = {
            use std::os::unix::fs::DirBuilderExt;
            let dir = std::env::temp_dir().join(format!("wash-sftp-{nonce}"));
            std::fs::DirBuilder::new().mode(0o700).create(&dir)?;
            (
                dir.join("askpass")
                    .to_str()
                    .ok_or_else(|| Error::new("IPC", "Temporary path is not Unicode."))?
                    .to_owned(),
                Some(dir),
            )
        };
        #[cfg(windows)]
        let (name, directory) = (format!("wash-sftp-{nonce}"), None::<std::path::PathBuf>);
        let socket_name = if cfg!(windows) {
            name.as_str().to_ns_name::<GenericNamespaced>()?
        } else {
            name.as_str().to_fs_name::<GenericFilePath>()?
        };
        let options = ListenerOptions::new()
            .name(socket_name)
            .nonblocking(ListenerNonblockingMode::Both);
        #[cfg(windows)]
        let options = {
            use interprocess::os::windows::{
                local_socket::ListenerOptionsExt,
                security_descriptor::{AsSecurityDescriptorExt, BorrowedSecurityDescriptor},
            };
            use windows::{
                Win32::{
                    Foundation::{HLOCAL, LocalFree},
                    Security::{
                        Authorization::{
                            ConvertStringSecurityDescriptorToSecurityDescriptorW, SDDL_REVISION_1,
                        },
                        PSECURITY_DESCRIPTOR,
                    },
                },
                core::w,
            };
            let mut descriptor = PSECURITY_DESCRIPTOR::default();
            unsafe {
                ConvertStringSecurityDescriptorToSecurityDescriptorW(
                    w!("D:P(A;;GA;;;OW)(A;;GA;;;SY)"),
                    SDDL_REVISION_1,
                    &mut descriptor,
                    None,
                )
            }
            .map_err(|_| Error::new("IPC", "Could not secure the SFTP authentication pipe."))?;
            let owned = unsafe { BorrowedSecurityDescriptor::from_ptr(descriptor.0) }.to_owned_sd();
            unsafe {
                let _ = LocalFree(Some(HLOCAL(descriptor.0)));
            }
            options.security_descriptor(owned?)
        };
        let listener = options.create_sync()?;
        let stop = Arc::new(AtomicBool::new(false));
        let stopping = stop.clone();
        let worker = thread::spawn(move || {
            let mut used = false;
            while !stopping.load(Ordering::Acquire) {
                let mut stream = match listener.accept() {
                    Ok(s) => s,
                    Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                        thread::sleep(Duration::from_millis(20));
                        continue;
                    }
                    Err(_) => break,
                };
                let result = (|| -> Result<()> {
                    let bytes = receive(&mut stream, &stopping, Duration::from_secs(3))?;
                    let prompt: Prompt = serde_json::from_slice(&bytes)
                        .map_err(|_| Error::new("IPC", "Invalid authentication prompt."))?;
                    if prompt.text.len() > 16384 || prompt.hint.len() > 16 {
                        return Err(Error::new("IPC", "Authentication prompt is too large."));
                    }
                    if prompt.hint == "none" {
                        return send(&mut stream, b"null", &stopping);
                    }
                    let password = prompt.hint.is_empty()
                        && prompt.text.trim_end().ends_with("'s password:")
                        && !used;
                    let mut answer = None;
                    if password {
                        used = true;
                        if let Some(binding) = &binding {
                            answer = credentials::lookup(binding)
                                .ok()
                                .and_then(|b| std::str::from_utf8(&b).ok().map(str::to_owned))
                                .map(Zeroizing::new);
                        }
                    }
                    if answer.is_none() {
                        answer = hub.ask(context, &prompt, &stopping, &output)?;
                    }
                    if prompt.hint == "confirm"
                        && answer.as_deref().map(|s| s.as_str()) != Some("yes")
                    {
                        answer = None;
                    }
                    let response =
                        Zeroizing::new(serde_json::to_vec(&answer).map_err(|_| {
                            Error::new("IPC", "Cannot answer authentication prompt.")
                        })?);
                    send(&mut stream, &response, &stopping)
                })();
                if result.is_err() {
                    let _ = send(&mut stream, b"null", &stopping);
                }
            }
            drop(listener);
            if let Some(dir) = directory {
                let _ = std::fs::remove_dir(dir);
            }
        });
        Ok(Self {
            name,
            stop,
            worker: Some(worker),
        })
    }
}
impl Drop for Broker {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release);
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}
fn transfer(
    io: &mut Stream,
    bytes: &mut [u8],
    write: bool,
    stop: &AtomicBool,
    timeout: Duration,
) -> Result<()> {
    let deadline = Instant::now() + timeout;
    let mut offset = 0;
    while offset < bytes.len() {
        if stop.load(Ordering::Acquire) || Instant::now() > deadline {
            return Err(Error::new(
                "AUTH_TIMEOUT",
                "Authentication request cancelled or timed out.",
            ));
        }
        // PIPE_NOWAIT byte reads can report zero bytes while still connected.
        // Peek distinguishes an idle Windows pipe from a disconnected peer;
        // otherwise interprocess's EOF conversion prematurely rejects askpass.
        #[cfg(windows)]
        if !write && !read_ready(io)? {
            thread::sleep(Duration::from_millis(5));
            continue;
        }
        let result = if write {
            io.write(&bytes[offset..])
        } else {
            io.read(&mut bytes[offset..])
        };
        match result {
            Ok(0) => return Err(Error::new("IPC", "Authentication pipe closed.")),
            Ok(n) => offset += n,
            Err(e)
                if matches!(
                    e.kind(),
                    std::io::ErrorKind::WouldBlock | std::io::ErrorKind::Interrupted
                ) =>
            {
                thread::sleep(Duration::from_millis(5))
            }
            Err(e) => return Err(e.into()),
        }
    }
    Ok(())
}
#[cfg(windows)]
fn read_ready(stream: &Stream) -> Result<bool> {
    use std::os::windows::io::{AsHandle, AsRawHandle};
    use windows::Win32::{Foundation::HANDLE, System::Pipes::PeekNamedPipe};
    let Stream::NamedPipe(pipe) = stream;
    let mut available = 0;
    unsafe {
        PeekNamedPipe(
            HANDLE(pipe.as_handle().as_raw_handle()),
            None,
            0,
            None,
            Some(&mut available),
            None,
        )
    }
    .map_err(|_| Error::new("IPC", "Authentication pipe closed."))?;
    Ok(available > 0)
}
fn send(stream: &mut Stream, bytes: &[u8], stop: &AtomicBool) -> Result<()> {
    let mut frame = Zeroizing::new(Vec::with_capacity(bytes.len() + 4));
    frame.extend_from_slice(&(bytes.len() as u32).to_be_bytes());
    frame.extend_from_slice(bytes);
    transfer(stream, &mut frame, true, stop, Duration::from_secs(3))
}
fn receive(
    stream: &mut Stream,
    stop: &AtomicBool,
    timeout: Duration,
) -> Result<Zeroizing<Vec<u8>>> {
    let mut header = [0; 4];
    transfer(stream, &mut header, false, stop, timeout)?;
    let length = u32::from_be_bytes(header) as usize;
    if length > 32768 {
        return Err(Error::new(
            "IPC",
            "Authentication message exceeds the limit.",
        ));
    }
    let mut bytes = Zeroizing::new(vec![0; length]);
    transfer(stream, &mut bytes, false, stop, Duration::from_secs(3))?;
    Ok(bytes)
}
pub fn invoked() -> Option<bool> {
    let name = std::env::var("WASH_FILE_ASKPASS").ok()?;
    Some(match helper(&name) {
        Ok(()) => true,
        Err(error) => {
            eprintln!("WASH SFTP authentication: {}", error.code);
            false
        }
    })
}
fn helper(name: &str) -> Result<()> {
    if name.len() > 256 {
        return Err(Error::new("IPC", "Invalid authentication pipe."));
    }
    let socket_name = if cfg!(windows) {
        name.to_ns_name::<GenericNamespaced>()?
    } else {
        name.to_fs_name::<GenericFilePath>()?
    };
    let mut stream = Stream::connect(socket_name).map_err(|error| {
        Error::new(
            "AUTH_PIPE_CONNECT",
            format!(
                "Cannot open the private authentication pipe (OS {}).",
                error.raw_os_error().unwrap_or(0)
            ),
        )
    })?;
    stream.set_nonblocking(true)?;
    let stop = AtomicBool::new(false);
    let prompt = std::env::args()
        .nth(1)
        .ok_or_else(|| Error::new("IPC", "Missing authentication prompt."))?;
    let bytes = serde_json::to_vec(
        &json!({"text":prompt,"hint":std::env::var("SSH_ASKPASS_PROMPT").unwrap_or_default()}),
    )
    .map_err(|_| Error::new("IPC", "Invalid authentication prompt."))?;
    send(&mut stream, &bytes, &stop)?;
    let bytes = receive(&mut stream, &stop, Duration::from_secs(185))?;
    let answer: Option<Zeroizing<String>> = serde_json::from_slice(&bytes)
        .map_err(|_| Error::new("IPC", "Invalid authentication answer."))?;
    let answer = answer.ok_or_else(|| Error::new("AUTH_CANCELLED", "Authentication cancelled."))?;
    std::io::stdout().write_all(answer.as_bytes())?;
    std::io::stdout().write_all(b"\n")?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn oversized_escaped_auth_prompt_never_enters_ipc() {
        let hub = Hub::default();
        let (output, events) = mpsc::sync_channel(2);
        let result = hub.ask(
            1,
            &Prompt {
                text: "\x01".repeat(3500),
                hint: String::new(),
            },
            &AtomicBool::new(false),
            &output,
        );
        assert_eq!(result.unwrap_err().code, "AUTH_INPUT");
        assert!(events.try_recv().is_err());
        assert!(hub.pending.lock().unwrap().is_empty());
    }
    #[test]
    fn private_broker_waits_for_delayed_unicode_answer() {
        let hub = Arc::new(Hub::default());
        let (output, events) = mpsc::sync_channel(4);
        let broker = Broker::new(1, None, hub.clone(), output).unwrap();
        let name = broker.name.clone();
        let client = thread::spawn(move || {
            let socket = if cfg!(windows) {
                name.as_str().to_ns_name::<GenericNamespaced>().unwrap()
            } else {
                name.as_str().to_fs_name::<GenericFilePath>().unwrap()
            };
            let mut stream = Stream::connect(socket).unwrap();
            stream.set_nonblocking(true).unwrap();
            let stop = AtomicBool::new(false);
            send(
                &mut stream,
                br#"{"text":"test's password:","hint":""}"#,
                &stop,
            )
            .unwrap();
            let bytes = receive(&mut stream, &stop, Duration::from_secs(3)).unwrap();
            let answer: Option<String> = serde_json::from_slice(&bytes).unwrap();
            assert_eq!(answer.as_deref(), Some("café فارسی"));
        });
        let event = events.recv_timeout(Duration::from_secs(3)).unwrap();
        let json: serde_json::Value = serde_json::from_slice(&event.payload).unwrap();
        let prompt = json["event"]["prompt"].as_u64().unwrap() as u32;
        thread::sleep(Duration::from_millis(100));
        hub.reply(prompt, Some(Zeroizing::new("café فارسی".into())))
            .unwrap();
        client.join().unwrap();
    }
}
