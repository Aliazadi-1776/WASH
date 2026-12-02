//! Windows askpass uses a one-use kernel semaphore, never a password file.
use crate::credentials::MAX_PASSWORD;
use std::{
    fs::OpenOptions,
    os::windows::{fs::OpenOptionsExt, io::AsRawHandle},
    path::{Path, PathBuf},
};
use windows::{
    Win32::{
        Foundation::{
            CloseHandle, ERROR_ALREADY_EXISTS, GetLastError, HANDLE, HLOCAL, LocalFree,
            WAIT_OBJECT_0,
        },
        Security::{
            Authorization::{
                ConvertStringSecurityDescriptorToSecurityDescriptorW, SDDL_REVISION_1,
            },
            Cryptography::{BCRYPT_USE_SYSTEM_PREFERRED_RNG, BCryptGenRandom},
            PSECURITY_DESCRIPTOR, SECURITY_ATTRIBUTES,
        },
        System::{
            Console::{
                CONSOLE_MODE, ENABLE_ECHO_INPUT, ENABLE_LINE_INPUT, ENABLE_PROCESSED_INPUT,
                GetConsoleMode, ReadConsoleW, SetConsoleMode, WriteConsoleW,
            },
            Threading::{
                CreateSemaphoreW, OpenSemaphoreW, SYNCHRONIZATION_SYNCHRONIZE, WaitForSingleObject,
            },
        },
    },
    core::{PCWSTR, w},
};
use zeroize::Zeroizing;
struct Handle(HANDLE);
impl Drop for Handle {
    fn drop(&mut self) {
        unsafe {
            let _ = CloseHandle(self.0);
        }
    }
}
// HANDLE is an opaque kernel object, held across session worker threads.
unsafe impl Send for Handle {}
pub struct Ticket {
    name: PathBuf,
    _handle: Handle,
}
impl Ticket {
    pub fn new() -> Result<Self, String> {
        const ERROR: &str = "Cannot create a private password request.";
        let mut random = [0; 16];
        unsafe { BCryptGenRandom(None, &mut random, BCRYPT_USE_SYSTEM_PREFERRED_RNG) }
            .ok()
            .map_err(|_| ERROR)?;
        let name = format!(
            "Local\\WASH-ASKPASS-{}",
            random
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect::<String>()
        );
        let wide: Vec<u16> = name.encode_utf16().chain(Some(0)).collect();
        let mut descriptor = PSECURITY_DESCRIPTOR::default();
        // Protected DACL: owner and SYSTEM only, no inherited broad user access.
        unsafe {
            ConvertStringSecurityDescriptorToSecurityDescriptorW(
                w!("D:P(A;;GA;;;OW)(A;;GA;;;SY)"),
                SDDL_REVISION_1,
                &mut descriptor,
                None,
            )
        }
        .map_err(|_| ERROR)?;
        let attributes = SECURITY_ATTRIBUTES {
            nLength: size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: descriptor.0,
            bInheritHandle: false.into(),
        };
        let result = unsafe { CreateSemaphoreW(Some(&attributes), 1, 1, PCWSTR(wide.as_ptr())) };
        let collision = unsafe { GetLastError() } == ERROR_ALREADY_EXISTS;
        unsafe {
            let _ = LocalFree(Some(HLOCAL(descriptor.0)));
        }
        let handle = Handle(result.map_err(|_| ERROR)?);
        if collision {
            return Err(ERROR.into());
        }
        Ok(Self {
            name: name.into(),
            _handle: handle,
        })
    }
    pub fn marker(&self) -> PathBuf {
        self.name.clone()
    }
}
pub fn claim(path: &Path) -> bool {
    let Some(name) = path.to_str() else {
        return false;
    };
    if !name.starts_with("Local\\WASH-ASKPASS-") || name.len() != 51 {
        return false;
    }
    let wide: Vec<u16> = name.encode_utf16().chain(Some(0)).collect();
    let Ok(handle) =
        (unsafe { OpenSemaphoreW(SYNCHRONIZATION_SYNCHRONIZE, false, PCWSTR(wide.as_ptr())) })
    else {
        return false;
    };
    let handle = Handle(handle);
    // Atomically consumes the only permit; no ReleaseSemaphore anywhere.
    unsafe { WaitForSingleObject(handle.0, 0) == WAIT_OBJECT_0 }
}
pub fn read_tty(prompt: &str, echo: bool) -> std::io::Result<Zeroizing<Vec<u8>>> {
    // The helper inherits the SSH child's ConPTY console. stdout is OpenSSH's
    // reply pipe, so it must never be used to display a prompt or echoed input.
    let input = OpenOptions::new()
        .read(true)
        .write(true)
        .share_mode(3)
        .open("CONIN$")?;
    let output = OpenOptions::new()
        .write(true)
        .share_mode(3)
        .open("CONOUT$")?;
    let handle = HANDLE(input.as_raw_handle());
    let mut previous = CONSOLE_MODE::default();
    unsafe { GetConsoleMode(handle, &mut previous) }?;
    struct Restore(HANDLE, CONSOLE_MODE);
    impl Drop for Restore {
        fn drop(&mut self) {
            unsafe {
                let _ = SetConsoleMode(self.0, self.1);
            }
        }
    }
    let _restore = Restore(handle, previous);
    let mut mode = previous | ENABLE_LINE_INPUT | ENABLE_PROCESSED_INPUT;
    if echo {
        mode |= ENABLE_ECHO_INPUT;
    } else {
        mode &= !ENABLE_ECHO_INPUT;
    }
    unsafe { SetConsoleMode(handle, mode) }?;
    let prompt: Vec<u16> = format!("\r{prompt}").encode_utf16().collect();
    unsafe { WriteConsoleW(HANDLE(output.as_raw_handle()), &prompt, None, None) }?;
    let mut buffer = Zeroizing::new(vec![0u16; MAX_PASSWORD + 2]);
    let mut length = 0;
    unsafe {
        ReadConsoleW(
            handle,
            buffer.as_mut_ptr().cast(),
            buffer.len() as u32,
            &mut length,
            None,
        )
    }?;
    let line = &buffer[..length as usize];
    if !line.ends_with(&[10]) {
        return Err(std::io::ErrorKind::InvalidInput.into());
    }
    let mut answer =
        Zeroizing::new(String::from_utf16(line).map_err(|_| std::io::ErrorKind::InvalidData)?);
    while answer.ends_with(['\r', '\n']) {
        answer.pop();
    }
    if answer.len() > MAX_PASSWORD {
        return Err(std::io::ErrorKind::InvalidInput.into());
    }
    if !echo {
        unsafe { WriteConsoleW(HANDLE(output.as_raw_handle()), &[13, 10], None, None) }?;
    }
    Ok(Zeroizing::new(answer.as_bytes().to_vec()))
}
