mod askpass;
mod config;
mod credentials;
#[cfg(windows)]
mod desktop_properties;
#[cfg(windows)]
mod desktop_windows;
mod files;
mod protocol;
mod session;
mod ssh;

use protocol::{Command, Frame, Kind, VERSION, failure};
use serde_json::json;
use session::Session;
use ssh::SshOptions;
use std::sync::{
    Arc,
    atomic::{AtomicUsize, Ordering},
};
use std::{collections::HashMap, io, sync::mpsc::sync_channel, thread};
use zeroize::Zeroize;

fn run() -> Result<(), Box<dyn std::error::Error>> {
    let executable = std::env::var("WASH_SSH").unwrap_or_else(|_| "ssh".into());
    let (output, receiver) = sync_channel::<Frame>(session::OUTPUT_CHUNKS);
    let writer = thread::spawn(move || {
        let mut stdout = io::stdout().lock();
        let mut usable = true;
        while let Ok(frame) = receiver.recv() {
            if usable && frame.write(&mut stdout).is_err() {
                // Drain rather than deadlock PTY cleanup after a broken pipe.
                usable = false;
            }
        }
    });
    let mut sessions = HashMap::<u32, Session>::new();
    let mut next_session: u32 = 1;
    let mut negotiated = false;
    let mut input = io::stdin().lock();
    let files = files::Manager::new(executable.clone(), output.clone());
    let credential_tasks = Arc::new(AtomicUsize::new(0));
    let result = (|| -> Result<(), Box<dyn std::error::Error>> {
        while let Some(mut frame) = Frame::read(&mut input)? {
            sessions.retain(|_, session| !session.finished());
            if frame.kind == Kind::Input {
                if !negotiated {
                    return Err("handshake required".into());
                }
                if let Some(session) = sessions.get(&frame.id)
                    && session.input(frame.payload).is_err()
                {
                    output.send(Frame::json(Kind::Event, frame.id,
                            json!({"type":"io_error","code":"PTY_WRITE","message":"SSH stopped accepting input."})))?;
                }
                continue;
            }
            if frame.kind != Kind::Control || frame.id == 0 {
                return Err("expected a control request with a nonzero request ID".into());
            }
            let parsed = serde_json::from_slice::<Command>(&frame.payload);
            frame.payload.zeroize();
            let command = match parsed {
                Ok(command) => command,
                Err(_) => {
                    output.send(failure(
                        frame.id,
                        "INVALID_REQUEST",
                        "Invalid control message.",
                    ))?;
                    continue;
                }
            };
            if let Command::Hello { protocol } = command {
                if protocol != VERSION {
                    output.send(failure(
                        frame.id,
                        "PROTOCOL_VERSION",
                        "WASH protocol version mismatch.",
                    ))?;
                    break;
                }
                negotiated = true;
                output.send(Frame::json(Kind::Control, frame.id,
                    json!({"type":"hello","protocol":VERSION,"engineVersion":env!("CARGO_PKG_VERSION")})))?;
                continue;
            }
            if !negotiated {
                output.send(failure(
                    frame.id,
                    "HANDSHAKE_REQUIRED",
                    "Send hello before engine requests.",
                ))?;
                continue;
            }
            if let Command::Files { request } = command {
                files.handle(request, frame.id);
                continue;
            }
            // Keyring unlock may show a desktop prompt; never stall terminal input/close.
            if matches!(
                command,
                Command::ProfileSave { .. } | Command::ProfileDelete { .. }
            ) {
                if credential_tasks.load(Ordering::Acquire) >= 4 {
                    output.send(failure(
                        frame.id,
                        "KEYRING_BUSY",
                        "Wait for the current password operation to finish.",
                    ))?;
                    continue;
                }
                credential_tasks.fetch_add(1, Ordering::AcqRel);
                let tasks = credential_tasks.clone();
                let output = output.clone();
                let id = frame.id;
                thread::spawn(move || {
                    if let Some(response) = config::handle(&command, id) {
                        let _ = output.send(response);
                    }
                    tasks.fetch_sub(1, Ordering::AcqRel);
                });
                continue;
            }
            if let Some(response) = config::handle(&command, frame.id) {
                output.send(response)?;
                continue;
            }
            let response = match command {
                Command::Create {
                    target,
                    cols,
                    rows,
                    port,
                    user,
                    identity,
                    config,
                    auth,
                    credential,
                } => {
                    if sessions.len() >= 16 {
                        failure(
                            frame.id,
                            "SESSION_LIMIT",
                            "Close a session before opening another (limit 16).",
                        )
                    } else {
                        let options = SshOptions {
                            target,
                            port,
                            user,
                            identity,
                            config,
                            auth,
                        };
                        let spawned = ssh::detect(&executable).and_then(|_| {
                            let binding = credential
                                .as_deref()
                                .map(|id| credentials::for_connection(id, &options))
                                .transpose()?;
                            Session::spawn(
                                next_session,
                                &executable,
                                options,
                                cols,
                                rows,
                                output.clone(),
                                binding,
                            )
                        });
                        match spawned {
                            Ok(session) => {
                                let pid = session.pid();
                                sessions.insert(next_session, session);
                                let response = Frame::json(
                                    Kind::Control,
                                    frame.id,
                                    json!({"type":"created","session":next_session,"pid":pid,"state":"ssh_running"}),
                                );
                                next_session =
                                    next_session.checked_add(1).ok_or("session IDs exhausted")?;
                                response
                            }
                            Err(message) => failure(frame.id, "SESSION_CREATE", &message),
                        }
                    }
                }
                Command::Resize {
                    session,
                    cols,
                    rows,
                } => {
                    match sessions
                        .get(&session)
                        .ok_or("Session has exited.")
                        .and_then(|s| {
                            s.resize(cols, rows)
                                .map_err(|_| "Invalid dimensions or terminal resize failed.")
                        }) {
                        Ok(()) => Frame::json(Kind::Control, frame.id, json!({"type":"ok"})),
                        Err(message) => failure(frame.id, "SESSION_RESIZE", message),
                    }
                }
                Command::Close { session } => {
                    if let Some(mut session) = sessions.remove(&session) {
                        session.close();
                    }
                    Frame::json(Kind::Control, frame.id, json!({"type":"ok"}))
                }
                Command::Shutdown {} => {
                    sessions.clear();
                    output.send(Frame::json(Kind::Control, frame.id, json!({"type":"ok"})))?;
                    break;
                }
                Command::Files { .. }
                | Command::Hello { .. }
                | Command::ConfigGet {}
                | Command::ProfileSave { .. }
                | Command::ProfileImport { .. }
                | Command::ProfileDelete { .. }
                | Command::LayoutSave { .. }
                | Command::LayoutDelete { .. }
                | Command::SshImport { .. } => unreachable!(),
            };
            output.send(response)?;
            for session in sessions.values_mut() {
                session.activate();
            }
        }
        Ok(())
    })();
    credentials::cancel_pending();
    files.shutdown();
    drop(files);
    sessions.clear();
    drop(output);
    // The client continues draining stdout through orderly shutdown.
    let _ = writer.join();
    result
}

fn main() {
    #[cfg(windows)]
    if std::env::args_os()
        .nth(1)
        .is_some_and(|arg| arg == "--desktop-window")
    {
        match desktop_windows::run(std::env::args_os().skip(2)) {
            Ok(code) => std::process::exit(code),
            Err(error) => {
                let args: Vec<_> = std::env::args_os().collect();
                if args.get(3).is_some_and(|arg| arg == "--desktop-check")
                    && let Some(report) = args.get(4)
                {
                    let _ = std::fs::write(report, json!({"error": error.to_string()}).to_string());
                }
                eprintln!("WASH desktop: {error}");
                std::process::exit(1);
            }
        }
    }
    if let Some(success) = files::auth::invoked() {
        std::process::exit(if success { 0 } else { 1 });
    }
    if let Some(success) = askpass::invoked() {
        std::process::exit(if success { 0 } else { 1 });
    }
    if std::env::args().nth(1).as_deref() == Some("--version") {
        println!("wash-engine {}", env!("CARGO_PKG_VERSION"));
        return;
    }
    if let Err(error) = run() {
        eprintln!("wash-engine: {error}");
        std::process::exit(1);
    }
}
