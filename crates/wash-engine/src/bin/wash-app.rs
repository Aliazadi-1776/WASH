#![cfg_attr(windows, windows_subsystem = "windows")]

#[cfg(windows)]
#[path = "../desktop_properties.rs"]
mod desktop_properties;

#[cfg(windows)]
fn run() -> Result<i32, Box<dyn std::error::Error>> {
    use std::{path::PathBuf, process::Command};
    use windows::Win32::Storage::EnhancedStorage::PKEY_AppUserModel_ID;
    use windows::Win32::System::Com::{
        CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, CoCreateInstance, CoInitializeEx,
        CoUninitialize, IPersistFile, STGM_READWRITE,
    };
    use windows::Win32::UI::Shell::{IShellLinkW, PropertiesSystem::IPropertyStore, ShellLink};
    use windows::core::{HSTRING, Interface};

    let args: Vec<_> = std::env::args_os().skip(1).collect();
    if args.first().is_some_and(|arg| arg == "--set-shortcut-id") {
        let link = args.get(1).ok_or("Pass a shortcut path")?;
        // SAFETY: initialize this thread's COM apartment and use documented
        // ShellLink interfaces on the installer-created, per-user shortcut.
        unsafe {
            CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok()?;
            let result = (|| -> Result<(), Box<dyn std::error::Error>> {
                let shell: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)
                    .map_err(|e| format!("Create ShellLink: {e}"))?;
                let file: IPersistFile = shell.cast()?;
                file.Load(
                    &HSTRING::from(link.to_string_lossy().as_ref()),
                    STGM_READWRITE,
                )
                .map_err(|e| format!("Load shortcut: {e}"))?;
                let properties: IPropertyStore = shell.cast()?;
                desktop_properties::set_text(
                    &properties,
                    &PKEY_AppUserModel_ID,
                    "io.github.aliazadi1776.Wash",
                )
                .map_err(|e| format!("Set shortcut identity: {e}"))?;
                file.Save(None, true)
                    .map_err(|e| format!("Save shortcut: {e}"))?;
                Ok(())
            })();
            CoUninitialize();
            result?;
        }
        return Ok(0);
    }
    let executable = std::env::current_exe()?;
    let directory = executable.parent().ok_or("Cannot locate WASH")?;
    let root = [directory.join(".."), directory.join("../..")]
        .into_iter()
        .find(|path| path.join("package.json").is_file())
        .ok_or("Keep wash-app.exe inside the WASH source/bundle directory")?
        .canonicalize()?;
    let engine = [
        directory.join("wash-engine.exe"),
        root.join("lib/wash-engine.exe"),
    ]
    .into_iter()
    .find(|path| path.is_file())
    .ok_or("Build WASH first: npm run build")?;
    let system = PathBuf::from(std::env::var_os("SystemRoot").ok_or("SystemRoot is unavailable")?)
        .join("System32/conhost.exe");
    // An explicit system console host avoids changing the user's default
    // terminal, and gives WASH a visible window it can identify and brand.
    let status = Command::new(system)
        .arg("--")
        .arg(engine)
        .arg("--desktop-window")
        .arg(root)
        .args(args)
        .status()?;
    Ok(status.code().unwrap_or(1))
}

#[cfg(windows)]
fn main() {
    match run() {
        Ok(code) => std::process::exit(code),
        Err(error) => {
            eprintln!("WASH app: {error}");
            let args: Vec<_> = std::env::args_os().skip(1).collect();
            let report = if args.first().is_some_and(|arg| arg == "--set-shortcut-id") {
                args.get(2)
            } else if args.first().is_some_and(|arg| arg == "--desktop-check") {
                args.get(1)
            } else {
                None
            };
            if let Some(report) = report {
                let _ = std::fs::write(
                    report,
                    serde_json::json!({"error": error.to_string()}).to_string(),
                );
            }
            // Automated diagnostic invocations must fail without a modal box.
            if !std::env::args_os()
                .any(|arg| arg == "--desktop-check" || arg == "--set-shortcut-id")
            {
                use windows::Win32::UI::WindowsAndMessaging::{MB_ICONERROR, MB_OK, MessageBoxW};
                use windows::core::{HSTRING, w};
                // SAFETY: both strings live through this synchronous dialog.
                unsafe {
                    MessageBoxW(
                        None,
                        &HSTRING::from(error.to_string()),
                        w!("WASH could not open"),
                        MB_OK | MB_ICONERROR,
                    );
                }
            }
            std::process::exit(1);
        }
    }
}

#[cfg(not(windows))]
fn main() {
    eprintln!("Use bin/wash-app on Linux.");
    std::process::exit(1);
}
