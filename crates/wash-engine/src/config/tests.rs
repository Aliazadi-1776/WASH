use super::{
    import,
    model::{Config, Profile},
    store::Store,
};
use crate::ssh::Auth;
use std::{
    fs,
    path::PathBuf,
    sync::atomic::{AtomicU64, Ordering},
};
static ID: AtomicU64 = AtomicU64::new(0);
struct Temp(PathBuf);
impl Temp {
    fn new() -> Self {
        let p = std::env::temp_dir().join(format!(
            "wash-config-test-{}-{}",
            std::process::id(),
            ID.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&p).unwrap();
        Self(p)
    }
}
impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
fn profile(id: &str) -> Profile {
    Profile {
        id: id.into(),
        name: "Production".into(),
        target: "deploy@example.test".into(),
        port: Some(2222),
        user: None,
        identity: None,
        config: None,
        auth: Auth::Auto,
        group: "Services".into(),
        favorite: true,
        credential: None,
    }
}
#[test]
fn atomic_profile_crud_is_versioned_private_and_contains_no_credentials() {
    let temp = Temp::new();
    let store = Store::new(temp.0.join("wash"));
    assert!(store.load().unwrap().profiles.is_empty());
    let mut value = profile("one");
    store.save_profile(value.clone()).unwrap();
    value.name = "Renamed".into();
    store.save_profile(value).unwrap();
    let source = fs::read_to_string(temp.0.join("wash/config.toml")).unwrap();
    let config: Config = toml::from_str(&source).unwrap();
    assert_eq!(config.version, 1);
    assert_eq!(config.profiles.len(), 1);
    assert_eq!(config.profiles[0].name, "Renamed");
    assert!(!source.contains("password"));
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(
            fs::metadata(temp.0.join("wash/config.toml"))
                .unwrap()
                .permissions()
                .mode()
                & 0o777,
            0o600
        );
        assert_eq!(
            fs::metadata(temp.0.join("wash"))
                .unwrap()
                .permissions()
                .mode()
                & 0o777,
            0o700
        );
    }
    assert!(store.delete_profile("one").unwrap().profiles.is_empty());
}
#[test]
fn malformed_or_future_config_is_never_overwritten_and_errors_do_not_echo_contents() {
    let temp = Temp::new();
    let store = Store::new(temp.0.clone());
    let path = temp.0.join("config.toml");
    for source in [
        "version = 99\n",
        "version = 1\npassword = 'do-not-log-this'\n",
        "not valid TOML\n",
    ] {
        fs::write(&path, source).unwrap();
        let error = store.save_profile(profile("one")).unwrap_err();
        assert!(!error.contains("do-not-log-this"));
        assert_eq!(fs::read_to_string(&path).unwrap(), source);
    }
}
#[test]
fn concurrent_writers_do_not_lose_profiles() {
    let temp = Temp::new();
    let root = temp.0.join("wash");
    let handles = (0..4)
        .map(|id| {
            let root = root.clone();
            std::thread::spawn(move || {
                Store::new(root)
                    .save_profile(profile(&id.to_string()))
                    .unwrap()
            })
        })
        .collect::<Vec<_>>();
    for handle in handles {
        handle.join().unwrap();
    }
    assert_eq!(Store::new(root).load().unwrap().profiles.len(), 4);
}
#[cfg(unix)]
#[test]
fn config_symlinks_are_refused() {
    let temp = Temp::new();
    let outside = temp.0.join("outside");
    fs::write(&outside, "version = 1\n").unwrap();
    let root = temp.0.join("wash");
    fs::create_dir(&root).unwrap();
    std::os::unix::fs::symlink(&outside, root.join("config.toml")).unwrap();
    let store = Store::new(root);
    assert!(store.load().is_err());
    assert!(store.save_profile(profile("one")).is_err());
    assert_eq!(fs::read_to_string(&outside).unwrap(), "version = 1\n");
}
#[test]
fn ssh_import_reads_aliases_and_includes_without_rewriting_or_running_directives() {
    let temp = Temp::new();
    let ssh = temp.0.join(".ssh");
    fs::create_dir(&ssh).unwrap();
    fs::write(
        ssh.join("included.conf"),
        "Host staging\n HostName staging.example.test\n",
    )
    .unwrap();
    let path = ssh.join("config");
    let source = "Host production api\n HostName prod.example.test\n ProxyCommand touch NEVER_RUN_THIS\n IdentityFile /not/read/private_key\nHost *.example.test !excluded\nInclude included.conf\n";
    fs::write(&path, source).unwrap();
    let report = import::read_at(&path, &temp.0).unwrap();
    assert_eq!(
        report
            .entries
            .iter()
            .map(|e| e.alias.as_str())
            .collect::<Vec<_>>(),
        ["production", "api", "staging"]
    );
    assert_eq!(fs::read_to_string(path).unwrap(), source);
    assert!(!temp.0.join("NEVER_RUN_THIS").exists());
    assert!(report.entries.iter().all(|entry| entry.config.is_none()));
}

#[test]
fn bulk_import_is_atomic_deduplicates_aliases_and_rejects_credentials() {
    let temp = Temp::new();
    let store = Store::new(temp.0.clone());
    let one = profile("one");
    let mut duplicate = profile("two");
    duplicate.name = "Another label".into();
    assert_eq!(
        store
            .import_profiles(vec![one, duplicate])
            .unwrap()
            .profiles
            .len(),
        1
    );
    let before = fs::read(temp.0.join("config.toml")).unwrap();
    let mut invalid = profile("bad");
    invalid.target = "-oProxyCommand=bad".into();
    assert!(
        store
            .import_profiles(vec![profile("new"), invalid])
            .is_err()
    );
    assert_eq!(fs::read(temp.0.join("config.toml")).unwrap(), before);
    assert!(
        serde_json::from_value::<Profile>(
            serde_json::json!({"id":"x","name":"x","target":"host","password":"secret"})
        )
        .is_err()
    );
}

#[test]
fn saved_layout_validates_all_references_and_roundtrips_through_toml() {
    use super::model::{Axis, LayoutNode, SavedLayout, SavedPane};
    let temp = Temp::new();
    let store = Store::new(temp.0.clone());
    let layout = SavedLayout {
        id: "two-pane".into(),
        name: "Operations".into(),
        focused: 2,
        panes: vec![
            SavedPane {
                id: 1,
                connection: profile("a"),
            },
            SavedPane {
                id: 2,
                connection: profile("b"),
            },
        ],
        tree: LayoutNode::Split {
            id: "s".into(),
            axis: Axis::Vertical,
            ratio: 0.6,
            first: Box::new(LayoutNode::Pane { pane: 1 }),
            second: Box::new(LayoutNode::Pane { pane: 2 }),
        },
    };
    store.save_layout(layout.clone()).unwrap();
    assert_eq!(store.load().unwrap().layouts[0].focused, 2);
    let before = fs::read(temp.0.join("config.toml")).unwrap();
    let mut bad = layout.clone();
    bad.focused = 999;
    assert!(store.save_layout(bad).is_err());
    let mut bad = layout.clone();
    bad.tree = LayoutNode::Pane { pane: 1 };
    assert!(store.save_layout(bad).is_err());
    let mut bad = layout;
    bad.panes.push(bad.panes[0].clone());
    assert!(store.save_layout(bad).is_err());
    assert_eq!(fs::read(temp.0.join("config.toml")).unwrap(), before);
    assert!(store.delete_layout("two-pane").unwrap().layouts.is_empty());
}
