//! Own only the dedicated desktop console; CLI terminals keep their identity.
use crate::desktop_properties::set_text;
use serde_json::json;
use std::{ffi::OsString, path::PathBuf, process::Command};
use windows::Win32::{
    Foundation::{LPARAM, WPARAM},
    Storage::EnhancedStorage::{
        PKEY_AppUserModel_ID, PKEY_AppUserModel_RelaunchCommand,
        PKEY_AppUserModel_RelaunchDisplayNameResource, PKEY_AppUserModel_RelaunchIconResource,
    },
    System::Com::{
        COINIT_APARTMENTTHREADED, CoInitializeEx, CoUninitialize,
        StructuredStorage::{PROPVARIANT, PropVariantClear, PropVariantToString},
    },
    System::Console::{
        CONSOLE_MODE, GetConsoleMode, GetConsoleWindow, GetStdHandle, STD_INPUT_HANDLE,
        STD_OUTPUT_HANDLE, SetConsoleTitleW,
    },
    UI::Shell::{
        PropertiesSystem::{IPropertyStore, SHGetPropertyStoreForWindow},
        SetCurrentProcessExplicitAppUserModelID,
    },
    UI::WindowsAndMessaging::{
        GetSystemMetrics, IMAGE_ICON, IsWindowVisible, LR_LOADFROMFILE, LoadImageW, SM_CXICON,
        SM_CXSMICON, SM_CYICON, SM_CYSMICON, SendMessageW, WM_GETICON, WM_SETICON,
    },
};
use windows::core::{HSTRING, w};

struct WindowIdentity(IPropertyStore);
impl Drop for WindowIdentity {
    fn drop(&mut self) {
        for key in [
            PKEY_AppUserModel_ID,
            PKEY_AppUserModel_RelaunchCommand,
            PKEY_AppUserModel_RelaunchDisplayNameResource,
            PKEY_AppUserModel_RelaunchIconResource,
        ] {
            // SAFETY: window properties are cleared before their console closes,
            // as required by SHGetPropertyStoreForWindow. VT_EMPTY owns no memory.
            let _ = unsafe { self.0.SetValue(&key, &PROPVARIANT::default()) };
        }
    }
}

pub fn run(mut args: impl Iterator<Item = OsString>) -> Result<i32, Box<dyn std::error::Error>> {
    let root = PathBuf::from(args.next().ok_or("Missing WASH directory")?);
    let args: Vec<_> = args.collect();
    let executable = std::env::current_exe()?;
    let launcher = [
        root.join("bin/wash-app.exe"),
        executable.with_file_name("wash-app.exe"),
    ]
    .into_iter()
    .find(|path| path.is_file())
    .ok_or("WASH desktop launcher is missing")?;
    let icon = root.join("assets/wash.ico");
    let icon_path = HSTRING::from(icon.to_string_lossy().as_ref());
    let node = root.join("tools/node/node.exe");
    let node = if node.is_file() {
        node.into_os_string()
    } else {
        OsString::from("node")
    };
    // SAFETY: initialize the desktop helper's main thread before using COM.
    unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok()?;
    }
    struct Apartment;
    impl Drop for Apartment {
        fn drop(&mut self) {
            // SAFETY: balances this thread's successful CoInitializeEx.
            unsafe {
                CoUninitialize();
            }
        }
    }
    let _apartment = Apartment;
    let identity;
    // SAFETY: this branch is reached only through wash-app's dedicated conhost.
    // Reject invisible ConPTY windows before changing any window properties.
    unsafe {
        let window = GetConsoleWindow();
        if window.0.is_null() || !IsWindowVisible(window).as_bool() {
            return Err(
                "Open the desktop app with wash-app.exe; use wash-ssh.cmd inside a terminal".into(),
            );
        }
        SetConsoleTitleW(w!("WASH"))?;
        SetCurrentProcessExplicitAppUserModelID(w!("io.github.aliazadi1776.Wash"))?;
        identity = WindowIdentity(SHGetPropertyStoreForWindow(window)?);
        let properties = &identity.0;
        set_text(
            properties,
            &PKEY_AppUserModel_RelaunchCommand,
            &format!("\"{}\"", launcher.display()),
        )?;
        set_text(
            properties,
            &PKEY_AppUserModel_RelaunchIconResource,
            &format!("{},0", icon.display()),
        )?;
        set_text(
            properties,
            &PKEY_AppUserModel_RelaunchDisplayNameResource,
            &format!("@{},-101", launcher.display()),
        )?;
        set_text(
            properties,
            &PKEY_AppUserModel_ID,
            "io.github.aliazadi1776.Wash",
        )?;
        let big = LoadImageW(
            None,
            &icon_path,
            IMAGE_ICON,
            GetSystemMetrics(SM_CXICON),
            GetSystemMetrics(SM_CYICON),
            LR_LOADFROMFILE,
        )?;
        let small = LoadImageW(
            None,
            &icon_path,
            IMAGE_ICON,
            GetSystemMetrics(SM_CXSMICON),
            GetSystemMetrics(SM_CYSMICON),
            LR_LOADFROMFILE,
        )?;
        SendMessageW(
            window,
            WM_SETICON,
            Some(WPARAM(1)),
            Some(LPARAM(big.0 as isize)),
        );
        SendMessageW(
            window,
            WM_SETICON,
            Some(WPARAM(0)),
            Some(LPARAM(small.0 as isize)),
        );
        // Icons are retained until this console owner exits. Windows reclaims
        // these process-owned handles; never free an icon still used by a window.
        if args.first().is_some_and(|arg| arg == "--desktop-check") {
            let output = args.get(1).ok_or("Pass a diagnostic report path")?;
            let mut id = properties.GetValue(&PKEY_AppUserModel_ID)?;
            let mut text = [0u16; 256];
            let result = PropVariantToString(&id, &mut text);
            PropVariantClear(&mut id)?;
            result?;
            let length = text.iter().position(|ch| *ch == 0).unwrap_or(text.len());
            let mut mode = CONSOLE_MODE::default();
            GetConsoleMode(GetStdHandle(STD_INPUT_HANDLE)?, &mut mode)?;
            GetConsoleMode(GetStdHandle(STD_OUTPUT_HANDLE)?, &mut mode)?;
            let status = Command::new(&node)
                .arg(root.join("scripts/launch.mjs"))
                .arg("--help")
                .status()?;
            std::fs::write(
                PathBuf::from(output),
                serde_json::to_vec(&json!({
                    "appId": String::from_utf16(&text[..length])?, "visible": true,
                    "bigIcon": SendMessageW(window, WM_GETICON, Some(WPARAM(1)), None).0 == big.0 as isize,
                    "smallIcon": SendMessageW(window, WM_GETICON, Some(WPARAM(0)), None).0 == small.0 as isize,
                    "iconPath": icon, "cliSuccess": status.success(),
                }))?,
            )?;
            return Ok(if status.success() { 0 } else { 1 });
        }
    }
    let status = Command::new(node)
        .arg(root.join("scripts/launch.mjs"))
        .args(args)
        .status()?;
    Ok(status.code().unwrap_or(1))
}
