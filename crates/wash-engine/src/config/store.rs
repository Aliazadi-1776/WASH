use super::model::{Config, Profile, SavedLayout};
#[cfg(unix)]
use std::fs::File;
#[cfg(unix)]
use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
use std::{
    fs::{self, OpenOptions, TryLockError},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
    time::{Duration, Instant},
};
static TEMP: AtomicU64 = AtomicU64::new(1);

pub struct Store {
    root: PathBuf,
}
impl Store {
    pub fn new(root: PathBuf) -> Self {
        Self { root }
    }
    pub fn from_environment() -> Result<Self, String> {
        let root = if let Some(path) = std::env::var_os("WASH_CONFIG_DIR") {
            PathBuf::from(path)
        } else {
            #[cfg(target_os = "windows")]
            let base = std::env::var_os("APPDATA").map(PathBuf::from);
            #[cfg(target_os = "macos")]
            let base = std::env::var_os("HOME")
                .map(|p| PathBuf::from(p).join("Library/Application Support"));
            #[cfg(not(any(target_os = "windows", target_os = "macos")))]
            let base = std::env::var_os("XDG_CONFIG_HOME")
                .map(PathBuf::from)
                .or_else(|| std::env::var_os("HOME").map(|p| PathBuf::from(p).join(".config")));
            base.ok_or("Cannot locate the user config directory.")?
                .join("wash")
        };
        if !root.is_absolute() {
            return Err("WASH_CONFIG_DIR must be an absolute path.".into());
        }
        Ok(Self::new(root))
    }
    pub fn load(&self) -> Result<Config, String> {
        reject_symlink(&self.root)?;
        let path = self.root.join("config.toml");
        reject_symlink(&path)?;
        if !path.exists() {
            return Ok(Config::default());
        }
        if !path.is_file() {
            return Err("WASH config.toml must be a regular file.".into());
        }
        let mut options = OpenOptions::new();
        options.read(true);
        nofollow(&mut options);
        let file = options
            .open(path)
            .map_err(|_| "Could not open WASH config.toml.")?;
        let mut source = String::new();
        file.take(256_001)
            .read_to_string(&mut source)
            .map_err(|_| "Could not read WASH config.toml.")?;
        if source.len() > 256_000 {
            return Err("WASH config.toml is too large.".into());
        }
        let config: Config = toml::from_str(&source).map_err(
            |_| "WASH config.toml is invalid. Fix or restore it; it has not been overwritten.",
        )?;
        config.validate()?;
        Ok(config)
    }
    pub fn save_profile(&self, profile: Profile) -> Result<Config, String> {
        profile.validate()?;
        self.change(move |config| {
            if let Some(item) = config.profiles.iter_mut().find(|p| p.id == profile.id) {
                *item = profile;
            } else {
                config.profiles.push(profile);
            }
            Ok(())
        })
    }
    pub fn import_profiles(&self, profiles: Vec<Profile>) -> Result<Config, String> {
        if profiles.len() > 128 {
            return Err("Too many imported profiles.".into());
        }
        for profile in &profiles {
            profile.validate()?;
        }
        self.change(move |config| {
            for profile in profiles {
                if !config
                    .profiles
                    .iter()
                    .any(|p| p.target == profile.target && p.config == profile.config)
                {
                    config.profiles.push(profile);
                }
            }
            Ok(())
        })
    }
    pub fn delete_profile(&self, id: &str) -> Result<Config, String> {
        self.change(|config| {
            config.profiles.retain(|p| p.id != id);
            Ok(())
        })
    }
    pub fn save_layout(&self, layout: SavedLayout) -> Result<Config, String> {
        layout.validate()?;
        self.change(move |config| {
            if let Some(item) = config.layouts.iter_mut().find(|p| p.id == layout.id) {
                *item = layout;
            } else {
                config.layouts.push(layout);
            }
            Ok(())
        })
    }
    pub fn delete_layout(&self, id: &str) -> Result<Config, String> {
        self.change(|config| {
            config.layouts.retain(|p| p.id != id);
            Ok(())
        })
    }
    fn change(
        &self,
        operation: impl FnOnce(&mut Config) -> Result<(), String>,
    ) -> Result<Config, String> {
        reject_symlink(&self.root)?;
        let mut directory = fs::DirBuilder::new();
        directory.recursive(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            directory.mode(0o700);
        }
        directory
            .create(&self.root)
            .map_err(|_| "Cannot create the WASH config directory.")?;
        #[cfg(unix)]
        fs::set_permissions(&self.root, fs::Permissions::from_mode(0o700))
            .map_err(|_| "Cannot protect the WASH config directory.")?;
        let lock_path = self.root.join("config.lock");
        reject_symlink(&lock_path)?;
        let mut options = OpenOptions::new();
        options.read(true).write(true).create(true).truncate(false);
        nofollow(&mut options);
        #[cfg(unix)]
        options.mode(0o600);
        let lock = options
            .open(lock_path)
            .map_err(|_| "Cannot lock WASH config.")?;
        let deadline = Instant::now() + Duration::from_secs(1);
        loop {
            match lock.try_lock() {
                Ok(()) => break,
                Err(TryLockError::WouldBlock) if Instant::now() < deadline => {
                    std::thread::sleep(Duration::from_millis(10))
                }
                Err(_) => return Err("WASH config is busy. Retry the action.".into()),
            }
        }
        let mut config = self.load()?;
        operation(&mut config)?;
        config.validate()?;
        let source =
            toml::to_string_pretty(&config).map_err(|_| "Could not serialize WASH config.")?;
        let temp = self.root.join(format!(
            ".config-{}-{}.tmp",
            std::process::id(),
            TEMP.fetch_add(1, Ordering::Relaxed)
        ));
        let result = (|| -> Result<(), String> {
            let mut options = OpenOptions::new();
            options.write(true).create_new(true);
            nofollow(&mut options);
            #[cfg(unix)]
            options.mode(0o600);
            let mut file = options
                .open(&temp)
                .map_err(|_| "Could not create temporary WASH config.")?;
            file.write_all(source.as_bytes())
                .and_then(|_| file.sync_all())
                .map_err(|_| "Could not write WASH config.")?;
            fs::rename(&temp, self.root.join("config.toml"))
                .map_err(|_| "Could not replace WASH config atomically.")?;
            #[cfg(unix)]
            File::open(&self.root)
                .and_then(|f| f.sync_all())
                .map_err(|_| "Could not sync the WASH config directory.")?;
            Ok(())
        })();
        if result.is_err() {
            let _ = fs::remove_file(temp);
        }
        result?;
        Ok(config)
    }
}
fn reject_symlink(path: &Path) -> Result<(), String> {
    if fs::symlink_metadata(path).is_ok_and(|m| m.file_type().is_symlink()) {
        return Err("WASH config paths must not be symlinks.".into());
    }
    Ok(())
}
fn nofollow(options: &mut OpenOptions) {
    #[cfg(unix)]
    options.custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC);
    #[cfg(not(unix))]
    let _ = options;
}
