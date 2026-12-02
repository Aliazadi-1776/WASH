//! File operations dispatch, separate from connection/listing lifecycle.
use super::{
    job::Spec,
    manager::Manager,
    model::{Error, Request, Result},
    operations, paths,
    provider::Provider,
};
use serde_json::json;
impl Manager {
    pub(super) fn action(&self, request: Request, id: u32) {
        match request {
            Request::Metadata { entry } => {
                let path = self.catalog.lock().unwrap().resolve(entry);
                let remotes = self.remotes.clone();
                let stop = self.stop.clone();
                self.work(id,move||{let path=path?;let mut provider=Provider::for_path(&path,&remotes,&stop)?;let m=provider.stat(&path,&stop)?;Ok(json!({"kind":"metadata","path":paths::text(&path).chars().take(2048).collect::<String>(),"metadata":{"kind":m.kind,"size":m.size.to_string(),"modified":m.modified,"permissions":m.permissions}}))});
            }
            Request::Mkdir { directory, name } => {
                let directory = self.catalog.lock().unwrap().resolve(directory);
                let remotes = self.remotes.clone();
                let stop = self.stop.clone();
                self.work(id, move || {
                    let directory = directory?;
                    let mut provider = Provider::for_path(&directory, &remotes, &stop)?;
                    operations::ensure_directory(&mut provider, &directory, &stop)?;
                    let path = paths::child(&directory, name.as_bytes())?;
                    provider.mkdir(&path, &stop)?;
                    Ok(json!({"kind":"ok"}))
                });
            }
            Request::Rename { entry, name } => {
                let path = self.catalog.lock().unwrap().record(entry).map(|r| r.path);
                let remotes = self.remotes.clone();
                let stop = self.stop.clone();
                self.work(id, move || {
                    let source = path?;
                    paths::name(&source)?;
                    let destination = paths::child(&paths::parent(&source), name.as_bytes())?;
                    if source != destination {
                        let mut provider = Provider::for_path(&source, &remotes, &stop)?;
                        if operations::exists(&mut provider, &destination, &stop)?.is_some() {
                            return Err(Error::new(
                                "EXISTS",
                                "Destination already exists. Choose another filename.",
                            ));
                        }
                        provider.rename(&source, &destination, false, &stop)?;
                    }
                    Ok(json!({"kind":"ok"}))
                });
            }
            Request::Delete {
                entries,
                recursive,
                confirmed,
            } => {
                if !confirmed || entries.is_empty() || entries.len() > 200 {
                    self.reply(
                        id,
                        Err(Error::new(
                            "CONFIRM_DELETE",
                            "Confirm the selected items before deleting (maximum 200).",
                        )),
                    );
                    return;
                }
                let selected = {
                    let catalog = self.catalog.lock().unwrap();
                    entries
                        .into_iter()
                        .map(|id| catalog.record(id).map(|r| r.path))
                        .collect::<Result<Vec<_>>>()
                };
                let remotes = self.remotes.clone();
                let stop = self.stop.clone();
                self.work(id,move||{let selected=selected?;let mut completed=0;let mut failed=Vec::new();let mut remaining=0;for path in selected{let result=(||{paths::name(&path)?;let mut provider=Provider::for_path(&path,&remotes,&stop)?;operations::delete(&mut provider,&path,recursive,&stop)})();match result{Ok(())=>completed+=1,Err(error)=>{if failed.len()<32{failed.push(json!({"path":paths::text(&path).chars().take(200).collect::<String>(),"code":error.code,"message":error.message}));}else{remaining+=1;}}}}Ok(json!({"kind":"mutation","completed":completed,"failed":failed,"remaining_errors":remaining}))});
            }
            Request::Enqueue {
                entries,
                destination,
                preserve,
            } => {
                let result = (|| {
                    if entries.is_empty() || entries.len() > 200 {
                        return Err(Error::new("QUEUE_LIMIT", "Select 1–200 items to transfer."));
                    }
                    let catalog = self.catalog.lock().unwrap();
                    let destination = catalog.resolve(destination)?;
                    let mut specs = Vec::new();
                    let mut seen = std::collections::HashSet::new();
                    for entry in entries {
                        if !seen.insert(entry) {
                            continue;
                        }
                        let source = catalog.record(entry)?.path;
                        let name = paths::name(&source)?;
                        specs.push(Spec {
                            source,
                            directory: destination.clone(),
                            name,
                            preserve,
                        });
                    }
                    drop(catalog);
                    self.queue.enqueue(specs)
                })();
                self.reply(id, result.map(|ids| json!({"kind":"enqueued","ids":ids})));
            }
            Request::Resolve {
                transfer,
                decision,
                name,
            } => self.reply(
                id,
                self.queue
                    .resolve(transfer, decision, name)
                    .map(|_| json!({"kind":"ok"})),
            ),
            Request::Cancel { transfer } => self.reply(
                id,
                self.queue.cancel(transfer).map(|_| json!({"kind":"ok"})),
            ),
            Request::Retry { transfer } => self.reply(
                id,
                self.queue
                    .retry(transfer)
                    .map(|ids| json!({"kind":"enqueued","ids":ids})),
            ),
            Request::Clear {} => {
                self.reply(id, Ok(json!({"kind":"cleared","ids":self.queue.clear()})))
            }
            _ => self.reply(id, Err(Error::new("FILE_ACTION", "Unknown file action."))),
        }
    }
}
