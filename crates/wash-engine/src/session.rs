use crate::protocol::{Frame, Kind};
use crate::ssh::SshOptions;
use portable_pty::{ChildKiller, CommandBuilder, MasterPty, PtySize, native_pty_system};
use serde_json::json;
use std::io::{Read, Write};
use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
    mpsc::{Sender, SyncSender, channel, sync_channel},
};
use std::thread;
use std::time::{Duration, Instant};

pub const OUTPUT_CHUNKS: usize = 32;
const CHUNK: usize = 16_384;
const INPUT_CHUNKS: usize = 16;

#[cfg(windows)]
type SessionMaster = Arc<std::sync::Mutex<Option<Box<dyn MasterPty + Send>>>>;
#[cfg(not(windows))]
type SessionMaster = Box<dyn MasterPty + Send>;

pub struct Session {
    master: SessionMaster,
    killer: Box<dyn ChildKiller + Send + Sync>,
    input: Option<SyncSender<Vec<u8>>>,
    finished: Arc<AtomicBool>,
    pid: Option<u32>,
    start: Option<Sender<()>>,
    _password_ticket: Option<crate::askpass::Ticket>,
}

pub fn size(cols: u16, rows: u16) -> Result<PtySize, String> {
    // Cap the live grid as well as frame lengths; 65535² cells is not practical.
    if cols == 0
        || rows == 0
        || cols > 1000
        || rows > 1000
        || u32::from(cols) * u32::from(rows) > 250_000
    {
        return Err("Terminal dimensions must be 1–1000 with at most 250000 cells.".into());
    }
    Ok(PtySize {
        rows,
        cols,
        pixel_width: 0,
        pixel_height: 0,
    })
}

impl Session {
    pub fn spawn(
        id: u32,
        executable: &str,
        options: SshOptions,
        cols: u16,
        rows: u16,
        events: SyncSender<Frame>,
        credential: Option<crate::credentials::Binding>,
    ) -> Result<Self, String> {
        let mut args = options.args()?;
        if credential.is_some() {
            args.splice(0..0, ["-o".into(), "NumberOfPasswordPrompts=1".into()]);
        }
        let pair = native_pty_system()
            .openpty(size(cols, rows)?)
            .map_err(|_| "Could not allocate a local PTY.".to_string())?;
        let mut reader = pair
            .master
            .try_clone_reader()
            .map_err(|_| "Could not open PTY reader.".to_string())?;
        let mut writer = pair
            .master
            .take_writer()
            .map_err(|_| "Could not open PTY writer.".to_string())?;
        let mut command = CommandBuilder::new(executable);
        // Match ssh::detect's executable search. On Windows portable-pty would
        // otherwise replace a shell/version-manager PATH with the registry PATH.
        if let Some(path) = std::env::var_os("PATH") {
            command.env("PATH", path);
        }
        command.args(args);
        command.env("TERM", "xterm-256color");
        command.env("COLORTERM", "truecolor");
        // OpenSSH must prompt in this PTY, even when a desktop askpass is set.
        command.env("SSH_ASKPASS_REQUIRE", "never");
        command.env_remove("SSH_ASKPASS_PROMPT");
        command.env_remove("WASH_FILE_ASKPASS");
        command.env_remove("WASH_ASKPASS_PROFILE");
        command.env_remove("WASH_ASKPASS_ENDPOINT");
        command.env_remove("WASH_ASKPASS_ONCE");
        let mut ticket = None;
        if let Some(binding) = credential {
            command.env("SSH_ASKPASS_REQUIRE", "force");
            command.env(
                "SSH_ASKPASS",
                std::env::current_exe()
                    .map_err(|_| "Could not locate the WASH password helper.")?,
            );
            command.env("WASH_ASKPASS_PROFILE", binding.profile);
            command.env("WASH_ASKPASS_ENDPOINT", binding.endpoint);
            let request = crate::askpass::Ticket::new()?;
            command.env("WASH_ASKPASS_ONCE", request.marker());
            ticket = Some(request);
        }
        let mut child = pair
            .slave
            .spawn_command(command)
            .map_err(|_| "Could not launch OpenSSH in the local PTY.".to_string())?;
        drop(pair.slave);
        let killer = child.clone_killer();
        let pid = child.process_id();
        let finished = Arc::new(AtomicBool::new(false));
        let (input, receiver) = sync_channel::<Vec<u8>>(INPUT_CHUNKS);
        let write_events = events.clone();
        thread::spawn(move || {
            while let Ok(bytes) = receiver.recv() {
                let bytes = zeroize::Zeroizing::new(bytes);
                if writer
                    .write_all(&bytes)
                    .and_then(|_| writer.flush())
                    .is_err()
                {
                    let _ = write_events.send(Frame::json(Kind::Event, id,
                        json!({"type":"io_error","code":"PTY_WRITE","message":"SSH stopped accepting input."})));
                    break;
                }
            }
        });
        #[cfg(not(windows))]
        let master = pair.master;
        #[cfg(windows)]
        let master = Arc::new(std::sync::Mutex::new(Some(pair.master)));
        #[cfg(windows)]
        let exit = {
            let (send, receive) = channel();
            let master = master.clone();
            thread::spawn(move || {
                let result = child.wait();
                // ConPTY keeps its output pipe open after ssh exits. Close the
                // pseudo-console while the reader continues draining final output,
                // then deliver exit only after EOF. Never close the host console.
                master.lock().unwrap().take();
                let _ = send.send(result);
            });
            receive
        };
        let done = finished.clone();
        let (start, started) = channel();
        thread::spawn(move || {
            let _ = started.recv();
            let mut bytes = [0; CHUNK];
            loop {
                match reader.read(&mut bytes) {
                    Ok(0) => break,
                    Ok(len) => {
                        if events
                            .send(Frame {
                                kind: Kind::Output,
                                id,
                                payload: bytes[..len].to_vec(),
                            })
                            .is_err()
                        {
                            break;
                        }
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                    // Unix PTYs commonly report EIO when the slave closes.
                    Err(e) if e.raw_os_error() == Some(5) => break,
                    Err(_) => {
                        let _ = events.send(Frame::json(Kind::Event, id,
                            json!({"type":"io_error","code":"PTY_READ","message":"Could not read the SSH terminal."})));
                        break;
                    }
                }
            }
            #[cfg(not(windows))]
            let result = child.wait();
            #[cfg(windows)]
            let result = exit
                .recv()
                .unwrap_or_else(|_| Err(std::io::ErrorKind::BrokenPipe.into()));
            done.store(true, Ordering::Release);
            let (code, signal) = match result {
                Ok(status) => (Some(status.exit_code()), status.signal().map(str::to_owned)),
                Err(_) => (None, None),
            };
            // This event is queued by the reader after every final output chunk.
            let _ = events.send(Frame::json(
                Kind::Event,
                id,
                json!({"type":"exit","code":code,"signal":signal}),
            ));
        });
        Ok(Self {
            master,
            killer,
            input: Some(input),
            finished,
            pid,
            start: Some(start),
            _password_ticket: ticket,
        })
    }

    pub fn input(&self, bytes: Vec<u8>) -> Result<(), String> {
        self.input
            .as_ref()
            .ok_or("Session is closing.")?
            .send(bytes)
            .map_err(|_| "SSH stopped accepting input.".into())
    }

    pub fn resize(&self, cols: u16, rows: u16) -> Result<(), String> {
        let size = size(cols, rows)?;
        #[cfg(windows)]
        let master = self.master.lock().map_err(|_| "SSH terminal is closing.")?;
        #[cfg(windows)]
        let master = master.as_ref().ok_or("SSH terminal is closed.")?;
        #[cfg(not(windows))]
        let master = &self.master;
        master
            .resize(size)
            .map_err(|_| "Could not resize the SSH terminal.".into())
    }

    pub fn finished(&self) -> bool {
        self.finished.load(Ordering::Acquire)
    }
    pub fn pid(&self) -> Option<u32> {
        self.pid
    }

    pub fn activate(&mut self) {
        if let Some(start) = self.start.take() {
            let _ = start.send(());
        }
    }

    pub fn close(&mut self) {
        self.activate();
        self.input.take();
        if self.finished() {
            return;
        }
        #[cfg(unix)]
        if let Some(pid) = self.pid {
            // portable-pty creates a new session/process group for the child.
            // Guard the group ID so WASH never signals its own process group.
            unsafe {
                if libc::getpgid(pid as i32) == pid as i32 {
                    libc::kill(-(pid as i32), libc::SIGHUP);
                }
            }
        }
        #[cfg(not(unix))]
        let _ = self.killer.kill();
        let deadline = Instant::now() + Duration::from_millis(500);
        while !self.finished() && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(10));
        }
        if !self.finished() {
            #[cfg(unix)]
            if let Some(pid) = self.pid {
                unsafe {
                    if libc::getpgid(pid as i32) == pid as i32 {
                        libc::kill(-(pid as i32), libc::SIGKILL);
                    }
                }
            }
            let _ = self.killer.kill();
        }
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        self.close();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_unbounded_or_zero_terminal_grids() {
        assert!(size(120, 40).is_ok());
        for (cols, rows) in [(0, 24), (80, 0), (65535, 24), (1000, 1000)] {
            assert!(size(cols, rows).is_err());
        }
    }
}
