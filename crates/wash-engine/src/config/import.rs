use serde::Serialize;
use std::io::Read;
use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
};

#[derive(Debug, Serialize)]
pub struct Entry {
    pub alias: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub config: Option<String>,
}
#[derive(Debug, Serialize)]
pub struct ImportReport {
    pub entries: Vec<Entry>,
    pub warnings: Vec<String>,
}

pub fn read(path: Option<&str>) -> Result<ImportReport, String> {
    #[cfg(windows)]
    let home = std::env::var_os("USERPROFILE");
    #[cfg(not(windows))]
    let home = std::env::var_os("HOME");
    let home = home
        .map(PathBuf::from)
        .ok_or("Cannot locate the SSH config directory.")?;
    let source = path
        .map(|p| {
            p.strip_prefix("~/")
                .map_or_else(|| PathBuf::from(p), |rest| home.join(rest))
        })
        .unwrap_or_else(|| home.join(".ssh/config"));
    read_at(&source, &home)
}
pub fn read_at(source: &Path, home: &Path) -> Result<ImportReport, String> {
    if !source.is_file() {
        return Err("SSH config file was not found. Create one or choose another file.".into());
    }
    let source = fs::canonicalize(source).map_err(|_| "Cannot open SSH config.")?;
    let include_base = if source.starts_with("/etc/ssh") {
        PathBuf::from("/etc/ssh")
    } else {
        home.join(".ssh")
    };
    let mut reader = Reader {
        seen: HashSet::new(),
        aliases: HashSet::new(),
        bytes: 0,
        report: ImportReport {
            entries: vec![],
            warnings: vec![],
        },
        origin: if fs::canonicalize(home.join(".ssh/config")).ok().as_ref() == Some(&source) {
            None
        } else {
            Some(source.to_string_lossy().into_owned())
        },
        home: home.to_path_buf(),
        include_base,
    };
    reader.file(&source, 0)?;
    Ok(reader.report)
}
struct Reader {
    seen: HashSet<PathBuf>,
    aliases: HashSet<String>,
    bytes: usize,
    report: ImportReport,
    origin: Option<String>,
    home: PathBuf,
    include_base: PathBuf,
}
impl Reader {
    fn file(&mut self, path: &Path, depth: usize) -> Result<(), String> {
        if depth > 8 || self.seen.len() >= 64 {
            return Err("SSH config Includes exceed the import limit.".into());
        }
        let canonical =
            fs::canonicalize(path).map_err(|_| "An included SSH config file cannot be read.")?;
        if !self.seen.insert(canonical.clone()) {
            return Ok(());
        }
        let len = fs::metadata(&canonical)
            .map_err(|_| "Cannot inspect SSH config.")?
            .len();
        if len > 1_048_576 || self.bytes + len as usize > 1_048_576 {
            return Err("SSH config exceeds the 1 MiB import limit.".into());
        }
        if !fs::metadata(&canonical)
            .map_err(|_| "Cannot inspect SSH config.")?
            .is_file()
        {
            return Err("SSH Include must be a regular file.".into());
        }
        let mut source = String::new();
        fs::File::open(&canonical)
            .map_err(|_| "Cannot read SSH config.")?
            .take((1_048_577 - self.bytes) as u64)
            .read_to_string(&mut source)
            .map_err(|_| "SSH config must be readable UTF-8 text.")?;
        if self.bytes + source.len() > 1_048_576 {
            return Err("SSH config exceeds the 1 MiB import limit.".into());
        }
        self.bytes += source.len();
        for line in source.lines() {
            let line = line.trim_start();
            if line.starts_with('#') || line.is_empty() {
                continue;
            }
            let split = line
                .find(|c: char| c.is_whitespace() || c == '=')
                .unwrap_or(line.len());
            let key = line[..split].to_ascii_lowercase();
            let tail = line[split..]
                .trim_start()
                .strip_prefix('=')
                .unwrap_or(line[split..].trim_start());
            let values = words(tail);
            if key == "host" {
                for alias in values {
                    if alias.starts_with(['!', '-']) || alias.contains(['*', '?', '[']) {
                        continue;
                    }
                    if alias.is_empty()
                        || alias.len() > 512
                        || alias.chars().any(|c| c.is_whitespace() || c.is_control())
                    {
                        continue;
                    }
                    if self.aliases.insert(alias.clone()) {
                        if self.report.entries.len() >= 128 {
                            return Err("Import supports at most 128 SSH aliases.".into());
                        }
                        self.report.entries.push(Entry {
                            alias,
                            config: self.origin.clone(),
                        });
                    }
                }
            } else if key == "include" {
                for value in values {
                    if value.contains('%') || value.contains("${") {
                        self.report.warnings.push("A tokenized Include needs to be managed in SSH config; it was not expanded by the importer.".into());
                        continue;
                    }
                    let pattern = if let Some(rest) = value.strip_prefix("~/") {
                        self.home.join(rest)
                    } else {
                        let p = PathBuf::from(value);
                        if p.is_absolute() {
                            p
                        } else {
                            self.include_base.join(p)
                        }
                    };
                    let pattern = pattern
                        .to_str()
                        .ok_or("SSH Include path is not valid UTF-8.")?;
                    let matches =
                        glob::glob(pattern).map_err(|_| "Invalid SSH Include pattern.")?;
                    for included in matches {
                        let included =
                            included.map_err(|_| "An SSH Include could not be expanded.")?;
                        self.file(&included, depth + 1)?;
                    }
                }
            }
        }
        Ok(())
    }
}
fn words(source: &str) -> Vec<String> {
    let (mut result, mut word, mut quote, mut escaped) = (Vec::new(), String::new(), None, false);
    for ch in source.chars() {
        if escaped {
            word.push(ch);
            escaped = false;
            continue;
        }
        if ch == '\\' && quote != Some('\'') {
            escaped = true;
            continue;
        }
        if let Some(q) = quote {
            if ch == q {
                quote = None;
            } else {
                word.push(ch);
            }
            continue;
        }
        match ch {
            '#' => break,
            '"' | '\'' => quote = Some(ch),
            c if c.is_whitespace() => {
                if !word.is_empty() {
                    result.push(std::mem::take(&mut word));
                }
            }
            c => word.push(c),
        }
    }
    if !word.is_empty() {
        result.push(word);
    }
    result
}
