use super::{
    auth::Hub,
    model::{Error, Result},
    sftp::Client,
    transport::Transport,
};
use crate::{credentials, protocol::Frame, ssh::SshOptions};
use std::{
    ops::{Deref, DerefMut},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicUsize, Ordering},
        mpsc::SyncSender,
    },
};
pub struct Remote {
    pub id: u32,
    pub options: SshOptions,
    pub stop: Arc<AtomicBool>,
    credential: Option<String>,
    executable: String,
    idle: Mutex<Vec<Client>>,
    total: AtomicUsize,
    hub: Arc<Hub>,
    output: SyncSender<Frame>,
}
impl Remote {
    pub fn new(
        id: u32,
        options: SshOptions,
        credential: Option<String>,
        executable: String,
        hub: Arc<Hub>,
        output: SyncSender<Frame>,
    ) -> Self {
        Self {
            id,
            options,
            credential,
            executable,
            stop: Arc::new(AtomicBool::new(false)),
            idle: Mutex::new(Vec::new()),
            total: AtomicUsize::new(0),
            hub,
            output,
        }
    }
    pub fn acquire(self: &Arc<Self>, cancel: &AtomicBool) -> Result<Lease> {
        if self.stop.load(Ordering::Acquire) || cancel.load(Ordering::Acquire) {
            return Err(Error::new("CANCELLED", "This SFTP connection is closed."));
        }
        if let Some(client) = self.idle.lock().unwrap().pop() {
            return Ok(Lease {
                remote: self.clone(),
                client: Some(client),
            });
        }
        let previous = self.total.fetch_add(1, Ordering::AcqRel);
        if previous >= 3 {
            self.total.fetch_sub(1, Ordering::AcqRel);
            return Err(Error::new(
                "SFTP_BUSY",
                "SFTP channels are busy. Wait for an operation to finish, then refresh.",
            ));
        }
        let created = (|| {
            crate::ssh::detect(&self.executable).map_err(|m| Error::new("SSH_UNAVAILABLE", m))?;
            let binding = self
                .credential
                .as_deref()
                .map(|id| credentials::for_connection(id, &self.options))
                .transpose()
                .map_err(|m| Error::new("CREDENTIAL_BINDING", m))?;
            let (transport, version) = Transport::start(
                super::transport::Connection {
                    executable: &self.executable,
                    options: &self.options,
                    context: self.id,
                    binding,
                    hub: self.hub.clone(),
                    output: self.output.clone(),
                    stop: self.stop.clone(),
                },
                cancel,
            )?;
            Client::initialize(transport, version)
        })();
        match created {
            Ok(client) => Ok(Lease {
                remote: self.clone(),
                client: Some(client),
            }),
            Err(error) => {
                self.total.fetch_sub(1, Ordering::AcqRel);
                Err(error)
            }
        }
    }
    pub fn existing(self: &Arc<Self>) -> Result<Lease> {
        if self.stop.load(Ordering::Acquire) {
            return Err(Error::new(
                "DISCONNECTED",
                "This SFTP connection is closed.",
            ));
        }
        let client = self.idle.lock().unwrap().pop().ok_or_else(|| {
            Error::new(
                "SFTP_BUSY",
                "No existing SFTP channel is available for partial cleanup.",
            )
        })?;
        Ok(Lease {
            remote: self.clone(),
            client: Some(client),
        })
    }
    pub fn close(&self) {
        self.stop.store(true, Ordering::Release);
        let clients = std::mem::take(&mut *self.idle.lock().unwrap());
        self.total.fetch_sub(clients.len(), Ordering::AcqRel);
        drop(clients);
    }
}
pub struct Lease {
    remote: Arc<Remote>,
    client: Option<Client>,
}
impl Deref for Lease {
    type Target = Client;
    fn deref(&self) -> &Client {
        self.client.as_ref().unwrap()
    }
}
impl DerefMut for Lease {
    fn deref_mut(&mut self) -> &mut Client {
        self.client.as_mut().unwrap()
    }
}
impl Drop for Lease {
    fn drop(&mut self) {
        let mut client = self.client.take().unwrap();
        if !client.open_handles.is_empty() {
            client.transport.healthy = false;
        }
        let mut idle = self.remote.idle.lock().unwrap();
        if client.transport.healthy && !self.remote.stop.load(Ordering::Acquire) {
            idle.push(client);
        } else {
            self.remote.total.fetch_sub(1, Ordering::AcqRel);
            drop(idle);
            drop(client);
        }
    }
}
