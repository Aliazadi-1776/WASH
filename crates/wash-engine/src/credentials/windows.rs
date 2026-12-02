//! User-scoped Generic Credentials. Only a public binding hash is metadata.
use super::{MAX_PASSWORD, STOPPING, validate_password};
use std::sync::atomic::Ordering;
use windows::{
    Win32::{
        Foundation::ERROR_NOT_FOUND,
        Security::{
            Credentials::{
                CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC, CREDENTIALW, CredDeleteW, CredFree,
                CredReadW, CredWriteW,
            },
            Cryptography::{BCRYPT_SHA256_ALG_HANDLE, BCryptHash},
        },
    },
    core::{PCWSTR, PWSTR},
};
use zeroize::{Zeroize, Zeroizing};

const ERROR: &str = "Secure password storage failed. Windows Credential Manager is unavailable in this logon session.";
fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(Some(0)).collect()
}
fn digest(endpoint: &str) -> Result<String, String> {
    let mut hash = [0; 32];
    unsafe {
        BCryptHash(
            BCRYPT_SHA256_ALG_HANDLE,
            None,
            endpoint.as_bytes(),
            &mut hash,
        )
    }
    .ok()
    .map_err(|_| ERROR)?;
    Ok(hash.iter().map(|b| format!("{b:02x}")).collect())
}
struct Item(*mut CREDENTIALW);
impl Drop for Item {
    fn drop(&mut self) {
        // CredRead allocates one block. Erase its secret before CredFree.
        unsafe {
            let item = &*self.0;
            if !item.CredentialBlob.is_null() && item.CredentialBlobSize > 0 {
                std::slice::from_raw_parts_mut(
                    item.CredentialBlob,
                    item.CredentialBlobSize as usize,
                )
                .zeroize();
            }
            CredFree(self.0.cast());
        }
    }
}
pub(super) fn tool(
    action: &str,
    profile: &str,
    endpoint: Option<&str>,
    label: Option<&str>,
    password: Option<&str>,
) -> Result<Zeroizing<Vec<u8>>, String> {
    if STOPPING.load(Ordering::Acquire) {
        return Err("Password operation cancelled.".into());
    }
    let mut target = wide(&format!("WASH/SSH/{profile}"));
    if action == "store" {
        let password = password.ok_or(ERROR)?;
        validate_password(password)?;
        let mut bytes = Zeroizing::new(password.as_bytes().to_vec());
        let mut binding = wide(&digest(endpoint.ok_or(ERROR)?)?);
        let mut comment = wide(&format!("WASH SSH · {}", label.unwrap_or(profile)));
        // These are borrowed pointers valid for this synchronous call. CREDENTIALW
        // has no owning Drop implementation (unlike PROPVARIANT).
        let item = CREDENTIALW {
            Type: CRED_TYPE_GENERIC,
            TargetName: PWSTR(target.as_mut_ptr()),
            UserName: PWSTR(binding.as_mut_ptr()),
            Comment: PWSTR(comment.as_mut_ptr()),
            CredentialBlobSize: bytes.len() as u32,
            CredentialBlob: bytes.as_mut_ptr(),
            Persist: CRED_PERSIST_LOCAL_MACHINE,
            ..Default::default()
        };
        unsafe { CredWriteW(&item, 0) }.map_err(|_| ERROR)?;
        return Ok(Zeroizing::new(Vec::new()));
    }
    let mut pointer = std::ptr::null_mut();
    match unsafe {
        CredReadW(
            PCWSTR(target.as_ptr()),
            CRED_TYPE_GENERIC,
            None,
            &mut pointer,
        )
    } {
        Ok(()) => {}
        Err(e) if e.code() == ERROR_NOT_FOUND.to_hresult() && action != "lookup" => {
            return Ok(Zeroizing::new(Vec::new()));
        }
        Err(_) => return Err(ERROR.into()),
    }
    let item = Item(pointer);
    let value = unsafe { &*item.0 };
    if let Some(endpoint) = endpoint {
        let binding = digest(endpoint)?;
        // Bounded comparison; UserName must be exactly the 64-character hash.
        if value.UserName.is_null() || (0..=64).any(|i| unsafe { *value.UserName.0.add(i) } != binding.as_bytes().get(i).copied().unwrap_or(0) as u16) {
            return if action == "lookup" { Err("Saved password belongs to different connection settings.".into()) } else { Ok(Zeroizing::new(Vec::new())) };
        }
    }
    match action {
        "clear" => {
            unsafe { CredDeleteW(PCWSTR(target.as_ptr()), CRED_TYPE_GENERIC, None) }
                .map_err(|_| ERROR)?;
            Ok(Zeroizing::new(Vec::new()))
        }
        "search" => Ok(Zeroizing::new(Vec::new())),
        "lookup" => {
            if value.CredentialBlobSize == 0
                || value.CredentialBlobSize as usize > MAX_PASSWORD
                || value.CredentialBlob.is_null()
            {
                return Err(ERROR.into());
            }
            let bytes = Zeroizing::new(
                unsafe {
                    std::slice::from_raw_parts(
                        value.CredentialBlob,
                        value.CredentialBlobSize as usize,
                    )
                }
                .to_vec(),
            );
            validate_password(std::str::from_utf8(&bytes).map_err(|_| ERROR)?)?;
            Ok(bytes)
        }
        _ => Err(ERROR.into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn native_vault_round_trip_binding_update_and_delete() {
        use windows::Win32::Security::Cryptography::{
            BCRYPT_USE_SYSTEM_PREFERRED_RNG, BCryptGenRandom,
        };
        let mut random = [0; 16];
        unsafe { BCryptGenRandom(None, &mut random, BCRYPT_USE_SYSTEM_PREFERRED_RNG) }
            .ok()
            .unwrap();
        let id = format!(
            "test-{}",
            random
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect::<String>()
        );
        struct Cleanup(String);
        impl Drop for Cleanup {
            fn drop(&mut self) {
                let _ = tool("clear", &self.0, None, None, None);
            }
        }
        let _cleanup = Cleanup(id.clone());
        let secret = "  café فارسی 🔑  ";
        tool(
            "store",
            &id,
            Some("endpoint-one"),
            Some("Test only"),
            Some(secret),
        )
        .unwrap();
        assert_eq!(
            tool("lookup", &id, Some("endpoint-one"), None, None)
                .unwrap()
                .as_slice(),
            secret.as_bytes()
        );
        assert!(tool("lookup", &id, Some("endpoint-two"), None, None).is_err());
        tool("clear", &id, Some("endpoint-two"), None, None).unwrap();
        assert!(tool("lookup", &id, Some("endpoint-one"), None, None).is_ok());
        tool(
            "store",
            &id,
            Some("endpoint-two"),
            None,
            Some("replacement"),
        )
        .unwrap();
        assert!(tool("lookup", &id, Some("endpoint-one"), None, None).is_err());
        tool("clear", &id, None, None, None).unwrap();
        assert!(tool("lookup", &id, Some("endpoint-two"), None, None).is_err());
        tool("clear", &id, None, None, None).unwrap();
    }
}
