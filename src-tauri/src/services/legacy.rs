use crate::error::{AppError, Result};
use aes_gcm::aead::{Aead, KeyInit};
use base64::{Engine, engine::general_purpose::STANDARD};
use pbkdf2::pbkdf2_hmac;
use serde_json::Value;
use sha2::{Sha256, Sha512};
use subtle::ConstantTimeEq;
use zeroize::Zeroizing;

pub fn unwrap_document(bytes: &[u8]) -> Result<Value> {
    let text = std::str::from_utf8(bytes).map_err(|_| {
        AppError::RecoveryRequired(
            "Configuration is not valid UTF-8; the original is preserved".into(),
        )
    })?;
    let mut document: Value = serde_json::from_str(text.trim_start_matches('\u{feff}').trim())
        .map_err(|_| AppError::RecoveryRequired("Configuration is malformed or uses an unrecognized encryption format; the original is preserved".into()))?;
    if document.get("v").and_then(Value::as_u64) == Some(2) {
        let envelope = document.get("ss").and_then(Value::as_str).ok_or_else(|| {
            AppError::RecoveryRequired("The legacy secure-storage envelope is incomplete".into())
        })?;
        let decrypted = safe_storage(envelope)?;
        document = serde_json::from_slice(&decrypted).map_err(|_| {
            AppError::RecoveryRequired("Decrypted legacy configuration is invalid".into())
        })?;
    }
    if !document.is_object() {
        return Err(AppError::RecoveryRequired(
            "Configuration must be an object".into(),
        ));
    }
    Ok(document)
}

pub fn needs_password(document: &Value) -> bool {
    document.get("encrypted").is_some()
        || document
            .pointer("/settings/pinCodeHash")
            .is_some_and(|value| !value.is_null())
        || document
            .get("pinCodeHash")
            .is_some_and(|value| !value.is_null())
}

pub fn migrate(mut document: Value, password: Option<&str>) -> Result<Value> {
    if needs_password(&document) {
        let password = password.ok_or(AppError::Locked)?;
        let metadata = document
            .pointer("/settings/pinCodeHash")
            .or_else(|| document.get("pinCodeHash"))
            .and_then(Value::as_str)
            .ok_or_else(|| AppError::RecoveryRequired("Legacy PIN metadata is missing".into()))?;
        let pin_data: Value = serde_json::from_slice(&safe_storage(metadata)?)
            .map_err(|_| AppError::RecoveryRequired("Legacy PIN metadata cannot be read".into()))?;
        let salt = decode_field(&pin_data, "salt")?;
        let expected = decode_field(&pin_data, "hash")?;
        let mut actual = Zeroizing::new([0u8; 64]);
        pbkdf2_hmac::<Sha512>(password.as_bytes(), &salt, 350_000, actual.as_mut());
        if expected.len() != 64 || !bool::from(actual.as_ref().ct_eq(&expected)) {
            return Err(AppError::Authentication("Incorrect legacy PIN".into()));
        }
        if let Some(encrypted) = document.get("encrypted").and_then(Value::as_str) {
            let salt = decode_field(&pin_data, "encryptionSalt")?;
            let mut key = Zeroizing::new([0u8; 32]);
            pbkdf2_hmac::<Sha256>(password.as_bytes(), &salt, 50_000, key.as_mut());
            let bytes = STANDARD.decode(encrypted).map_err(|_| {
                AppError::RecoveryRequired("Invalid legacy encrypted configuration".into())
            })?;
            if bytes.len() < 32 {
                return Err(AppError::RecoveryRequired(
                    "Legacy configuration is truncated".into(),
                ));
            }
            let mut ciphertext = bytes[32..].to_vec();
            ciphertext.extend_from_slice(&bytes[16..32]);
            let cipher =
                aes_gcm::AesGcm::<aes::Aes256, aes_gcm::aead::consts::U16>::new((&*key).into());
            let plaintext = Zeroizing::new(
                cipher
                    .decrypt((&bytes[..16]).into(), ciphertext.as_ref())
                    .map_err(|_| {
                        AppError::Authentication(
                            "Legacy configuration authentication failed".into(),
                        )
                    })?,
            );
            document = serde_json::from_slice(&plaintext)?;
        }
    }
    for (old_name, new_name) in [
        ("encryptedAccounts", "accounts"),
        ("encryptedSniperAccounts", "sniperAccounts"),
    ] {
        if let Some(encrypted) = document.get(old_name).and_then(Value::as_str) {
            let accounts: Value = if encrypted.trim_start().starts_with('[') {
                serde_json::from_str(encrypted)?
            } else {
                let password = password.ok_or(AppError::Locked)?;
                let bytes = hex::decode(encrypted).map_err(|_| {
                    AppError::RecoveryRequired("Legacy account encryption is invalid".into())
                })?;
                if bytes.len() < 44 {
                    return Err(AppError::RecoveryRequired(
                        "Legacy account data is truncated".into(),
                    ));
                }
                let mut key = Zeroizing::new([0u8; 32]);
                pbkdf2_hmac::<Sha256>(password.as_bytes(), &bytes[..16], 100_000, key.as_mut());
                let mut ciphertext = bytes[44..].to_vec();
                ciphertext.extend_from_slice(&bytes[28..44]);
                let plaintext = Zeroizing::new(
                    aes_gcm::Aes256Gcm::new((&*key).into())
                        .decrypt((&bytes[16..28]).into(), ciphertext.as_ref())
                        .map_err(|_| {
                            AppError::Authentication("Could not decrypt legacy accounts".into())
                        })?,
                );
                serde_json::from_slice(&plaintext)?
            };
            if !accounts.is_array() {
                return Err(AppError::RecoveryRequired(
                    "Legacy accounts are not an array".into(),
                ));
            }
            if document.get(new_name).is_some_and(|current| {
                current != &accounts
                    && current
                        .as_array()
                        .is_some_and(|entries| !entries.is_empty())
            }) {
                return Err(AppError::RecoveryRequired(
                    "Legacy configuration contains conflicting account collections".into(),
                ));
            }
            document[new_name] = accounts;
            document.as_object_mut().unwrap().remove(old_name);
        }
    }
    document.as_object_mut().unwrap().remove("pinCodeHash");
    if let Some(settings) = document.get_mut("settings").and_then(Value::as_object_mut) {
        settings.remove("pinCodeHash");
        settings.remove("pinLockout");
    }
    Ok(document)
}

fn decode_field(document: &Value, name: &str) -> Result<Vec<u8>> {
    STANDARD
        .decode(
            document
                .get(name)
                .and_then(Value::as_str)
                .unwrap_or_default(),
        )
        .map_err(|_| AppError::RecoveryRequired(format!("Legacy {name} is invalid")))
}

pub fn safe_storage(encoded: &str) -> Result<Zeroizing<Vec<u8>>> {
    let encrypted = STANDARD
        .decode(encoded)
        .map_err(|_| AppError::RecoveryRequired("Invalid legacy safe-storage data".into()))?;
    platform_decrypt(&encrypted).map(Zeroizing::new)
}

#[cfg(target_os = "macos")]
fn platform_decrypt(encrypted: &[u8]) -> Result<Vec<u8>> {
    use cbc::cipher::{BlockDecryptMut, KeyIvInit, block_padding::Pkcs7};
    if !encrypted.starts_with(b"v10") {
        return Err(AppError::RecoveryRequired(
            "Unsupported legacy macOS encryption version".into(),
        ));
    }
    for application in ["sentra", "Sentra", "Electron"] {
        if let Ok(password) = security_framework::passwords::get_generic_password(
            &format!("{application} Safe Storage"),
            &format!("{application} Key"),
        ) {
            let password = Zeroizing::new(password);
            let mut key = Zeroizing::new([0u8; 16]);
            pbkdf2_hmac::<sha1::Sha1>(&password, b"saltysalt", 1003, key.as_mut());
            if let Ok(plaintext) =
                cbc::Decryptor::<aes::Aes128>::new((&*key).into(), (&[b' '; 16]).into())
                    .decrypt_padded_vec_mut::<Pkcs7>(&encrypted[3..])
                && std::str::from_utf8(&plaintext).is_ok()
            {
                return Ok(plaintext);
            }
        }
    }
    Err(AppError::RecoveryRequired("The original Sentra Safe Storage key is inaccessible. Restore access to the original macOS login Keychain; the configuration has not been changed.".into()))
}

#[cfg(windows)]
fn platform_decrypt(encrypted: &[u8]) -> Result<Vec<u8>> {
    dpapi(encrypted, false)
}

#[cfg(not(any(target_os = "macos", windows)))]
fn platform_decrypt(_encrypted: &[u8]) -> Result<Vec<u8>> {
    Err(AppError::RecoveryRequired(
        "Import this configuration on the macOS or Windows account that encrypted it".into(),
    ))
}

#[cfg(windows)]
pub fn dpapi(bytes: &[u8], protect: bool) -> Result<Vec<u8>> {
    use windows::Win32::Foundation::{HLOCAL, LocalFree};
    use windows::Win32::Security::Cryptography::{
        CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData, CryptUnprotectData,
    };
    let input = CRYPT_INTEGER_BLOB {
        cbData: bytes.len() as u32,
        pbData: bytes.as_ptr() as *mut u8,
    };
    let mut output = CRYPT_INTEGER_BLOB::default();
    let result = unsafe {
        if protect {
            CryptProtectData(
                &input,
                None,
                None,
                None,
                None,
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        } else {
            CryptUnprotectData(
                &input,
                None,
                None,
                None,
                None,
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        }
    };
    result.map_err(|_| {
        AppError::RecoveryRequired("Windows could not unlock this data for the current user".into())
    })?;
    let bytes =
        unsafe { std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec() };
    unsafe {
        let _ = LocalFree(Some(HLOCAL(output.pbData.cast())));
    }
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migrates_plain_legacy_arrays_without_dropping_unknown_fields() {
        let document = serde_json::json!({"encryptedAccounts":"[{\"id\":\"account-1\",\"cookie\":\"secret\"}]", "futureField":{"enabled":true}});
        let migrated = migrate(document, None).unwrap();
        assert_eq!(migrated["accounts"][0]["id"], "account-1");
        assert_eq!(migrated["futureField"]["enabled"], true);
        assert!(migrated.get("encryptedAccounts").is_none());
    }

    #[test]
    fn never_treats_corruption_or_unknown_encryption_as_empty_accounts() {
        for bytes in [b"{".as_slice(), b"null", b"[]", b"not-json"] {
            assert!(unwrap_document(bytes).is_err());
        }
        assert!(migrate(serde_json::json!({"encryptedAccounts":"deadbeef"}), None).is_err());
    }
}
