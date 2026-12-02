use super::{
    auth::{Broker, Hub},
    model::{Error, Result},
    process::Process,
    wire::{self, Reader},
};
use crate::{credentials::Binding, protocol::Frame, ssh::SshOptions};
use std::{
    io::{Read, Write},
    process::{Command, Stdio},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
        mpsc::{self, Receiver, SyncSender, TrySendError},
    },
    thread,
    time::{Duration, Instant},
};
pub struct Transport {
    process: Process,
    input: Option<SyncSender<Vec<u8>>>,
    output: Receiver<Result<Vec<u8>>>,
    diagnostics: Arc<Mutex<Vec<u8>>>,
    pub healthy: bool,
    stop: Arc<AtomicBool>,
    next: u32,
}
pub struct Connection<'a> {
    pub executable: &'a str,
    pub options: &'a SshOptions,
    pub context: u32,
    pub binding: Option<Binding>,
    pub hub: Arc<Hub>,
    pub output: SyncSender<Frame>,
    pub stop: Arc<AtomicBool>,
}
impl Transport {
    pub fn start(settings: Connection<'_>, cancel: &AtomicBool) -> Result<(Self, Vec<u8>)> {
        let Connection {
            executable,
            options,
            context,
            binding,
            hub,
            output,
            stop,
        } = settings;
        let saved = binding.is_some();
        let broker = Broker::new(context, binding, hub, output)?;
        let mut args = options.args().map_err(|m| Error::new("SSH_OPTIONS", m))?;
        args[0] = "-T".into();
        args.insert(1, "-s".into());
        args.splice(
            1..1,
            [
                "-o".into(),
                "ConnectTimeout=15".into(),
                "-o".into(),
                "ServerAliveInterval=15".into(),
                "-o".into(),
                "ServerAliveCountMax=2".into(),
            ],
        );
        if saved {
            args.splice(1..1, ["-o".into(), "NumberOfPasswordPrompts=1".into()]);
        }
        args.push("sftp".into());
        let mut command = Command::new(executable);
        command
            .args(args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .env("SSH_ASKPASS_REQUIRE", "force")
            .env("SSH_ASKPASS", std::env::current_exe()?)
            .env("WASH_FILE_ASKPASS", &broker.name)
            .env_remove("SSH_ASKPASS_PROMPT")
            .env_remove("WASH_ASKPASS_PROFILE")
            .env_remove("WASH_ASKPASS_ENDPOINT")
            .env_remove("WASH_ASKPASS_ONCE");
        let mut process = Process::spawn(&mut command)?;
        let mut stdin = process.child.stdin.take().unwrap();
        let mut stdout = process.child.stdout.take().unwrap();
        let mut stderr = process.child.stderr.take().unwrap();
        let (input, requests) = mpsc::sync_channel::<Vec<u8>>(1);
        thread::spawn(move || {
            while let Ok(bytes) = requests.recv() {
                if stdin.write_all(&bytes).and_then(|_| stdin.flush()).is_err() {
                    break;
                }
            }
        });
        let (packets, receive) = mpsc::sync_channel(2);
        thread::spawn(move || {
            loop {
                let result = (|| -> Result<Vec<u8>> {
                    let mut header = [0; 4];
                    stdout.read_exact(&mut header)?;
                    let len = u32::from_be_bytes(header) as usize;
                    if len == 0 || len > wire::MAX_PACKET {
                        return Err(wire::malformed());
                    }
                    let mut b = vec![0; len];
                    stdout.read_exact(&mut b)?;
                    Ok(b)
                })();
                let failed = result.is_err();
                if packets.send(result).is_err() || failed {
                    break;
                }
            }
        });
        let diagnostics = Arc::new(Mutex::new(Vec::new()));
        let collected = diagnostics.clone();
        thread::spawn(move || {
            let mut bytes = [0; 1024];
            loop {
                match stderr.read(&mut bytes) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        let mut value = collected.lock().unwrap();
                        let excess = (value.len() + n).saturating_sub(8192);
                        value.drain(..excess);
                        value.extend_from_slice(&bytes[..n]);
                    }
                }
            }
        });
        let mut transport = Self {
            process,
            input: Some(input),
            output: receive,
            diagnostics,
            healthy: true,
            stop,
            next: 1,
        };
        let init =
            transport.exchange(vec![vec![1, 0, 0, 0, 3]], cancel, Duration::from_secs(185))?;
        drop(broker);
        let version = init.into_iter().next().unwrap();
        Ok((transport, version))
    }
    fn failure(&mut self, error: Error) -> Error {
        self.healthy = false;
        self.process.stop();
        if error.code == "FILE_IO" {
            let diagnostics = super::paths::display(&self.diagnostics.lock().unwrap());
            Error::new(
                "SFTP_CONNECTION",
                if diagnostics.is_empty() {
                    "SFTP connection closed. Check authentication and whether the server enables the sftp subsystem.".into()
                } else {
                    format!(
                        "SFTP connection closed. {}",
                        diagnostics.chars().take(2000).collect::<String>()
                    )
                },
            )
        } else {
            error
        }
    }
    fn exchange(
        &mut self,
        packets: Vec<Vec<u8>>,
        cancel: &AtomicBool,
        timeout: Duration,
    ) -> Result<Vec<Vec<u8>>> {
        if !self.healthy {
            return Err(Error::new(
                "SFTP_CONNECTION",
                "The SFTP connection has closed. Retry to reconnect.",
            ));
        }
        let result = (|| -> Result<Vec<Vec<u8>>> {
            let deadline = Instant::now() + timeout;
            let count = packets.len();
            for packet in packets {
                let mut framed = Vec::with_capacity(packet.len() + 4);
                wire::u32v(packet.len() as u32, &mut framed);
                framed.extend_from_slice(&packet);
                loop {
                    self.check(cancel, deadline)?;
                    match self.input.as_ref().unwrap().try_send(framed) {
                        Ok(()) => break,
                        Err(TrySendError::Full(bytes)) => {
                            framed = bytes;
                            thread::sleep(Duration::from_millis(5));
                        }
                        Err(_) => {
                            return Err(Error::new(
                                "SFTP_CONNECTION",
                                "OpenSSH stopped accepting SFTP data.",
                            ));
                        }
                    }
                }
            }
            let mut responses = Vec::with_capacity(count);
            while responses.len() < count {
                self.check(cancel, deadline)?;
                match self.output.recv_timeout(Duration::from_millis(50)) {
                    Ok(packet) => responses.push(packet?),
                    Err(mpsc::RecvTimeoutError::Timeout) => {}
                    Err(_) => {
                        return Err(Error::new(
                            "SFTP_CONNECTION",
                            "OpenSSH closed the SFTP connection.",
                        ));
                    }
                }
            }
            Ok(responses)
        })();
        result.map_err(|error| self.failure(error))
    }
    fn check(&self, cancel: &AtomicBool, deadline: Instant) -> Result<()> {
        if cancel.load(Ordering::Acquire) || self.stop.load(Ordering::Acquire) {
            Err(Error::new("CANCELLED", "File operation cancelled."))
        } else if Instant::now() > deadline {
            Err(Error::new(
                "TIMEOUT",
                "The SFTP server did not respond. Check the network and retry.",
            ))
        } else {
            Ok(())
        }
    }
    pub fn batch(
        &mut self,
        requests: Vec<(u8, Vec<u8>)>,
        cancel: &AtomicBool,
    ) -> Result<Vec<(u8, Vec<u8>)>> {
        if requests.is_empty() || requests.len() > 16 {
            return Err(wire::malformed());
        }
        let mut ids = Vec::with_capacity(requests.len());
        let mut packets = Vec::with_capacity(requests.len());
        for (kind, payload) in requests {
            let id = self.next;
            self.next = self.next.checked_add(1).ok_or_else(wire::malformed)?;
            ids.push(id);
            let mut packet = vec![kind];
            wire::u32v(id, &mut packet);
            packet.extend_from_slice(&payload);
            packets.push(packet);
        }
        let replies = self.exchange(packets, cancel, Duration::from_secs(20))?;
        let mut result = vec![None; ids.len()];
        for reply in replies {
            let mut reader = Reader::new(&reply);
            let kind = reader.u8()?;
            let id = reader.u32()?;
            let Some(index) = ids.iter().position(|v| *v == id) else {
                return Err(self.failure(wire::malformed()));
            };
            if result[index].is_some() {
                return Err(self.failure(wire::malformed()));
            }
            result[index] = Some((kind, reader.take(reply.len() - 5)?.to_vec()));
        }
        result
            .into_iter()
            .map(|value| value.ok_or_else(wire::malformed))
            .collect()
    }
    pub fn request(
        &mut self,
        kind: u8,
        payload: Vec<u8>,
        cancel: &AtomicBool,
    ) -> Result<(u8, Vec<u8>)> {
        Ok(self.batch(vec![(kind, payload)], cancel)?.remove(0))
    }
}
impl Drop for Transport {
    fn drop(&mut self) {
        self.input.take();
        self.process.stop();
    }
}
