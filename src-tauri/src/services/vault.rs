use crate::error::{AppError, Result};
use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Nonce};
use argon2::{Algorithm, Argon2, Params, Version};
use base64::{Engine, engine::general_purpose::STANDARD};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use std::path::Path;
use zeroize::Zeroizing;

pub const CONFIG_AAD: &[u8] = b"sentra/config/v3";
pub const BACKUP_AAD: &[u8] = b"sentra/backup/v1";
pub type SecretKey = Zeroizing<[u8; 32]>;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PasswordKdf {
    pub salt: String,
    pub memory_kib: u32,
    pub iterations: u32,
    pub parallelism: u32,
}

impl Default for PasswordKdf {
    fn default() -> Self {
        Self {
            salt: STANDARD.encode(random_bytes::<16>()),
            memory_kib: if cfg!(test) { 1024 } else { 65_536 },
            iterations: if cfg!(test) { 1 } else { 3 },
            parallelism: 4,
        }
    }
}

pub fn random_bytes<const LENGTH: usize>() -> [u8; LENGTH] {
    let mut bytes = [0u8; LENGTH];
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    bytes
}

pub fn derive(password: &str, kdf: &PasswordKdf) -> Result<SecretKey> {
    if password.is_empty()
        || password.len() > 1024
        || !(1024..=262_144).contains(&kdf.memory_kib)
        || !(1..=6).contains(&kdf.iterations)
        || !(1..=8).contains(&kdf.parallelism)
    {
        return Err(AppError::InvalidInput(
            "Invalid password or key derivation parameters".into(),
        ));
    }
    let salt = STANDARD
        .decode(&kdf.salt)
        .map_err(|_| AppError::InvalidInput("Invalid vault salt".into()))?;
    if salt.len() != 16 {
        return Err(AppError::InvalidInput("Invalid vault salt length".into()));
    }
    let parameters = Params::new(kdf.memory_kib, kdf.iterations, kdf.parallelism, Some(32))
        .map_err(|_| AppError::InvalidInput("Invalid key derivation cost".into()))?;
    let mut key = Zeroizing::new([0u8; 32]);
    Argon2::new(Algorithm::Argon2id, Version::V0x13, parameters)
        .hash_password_into(password.as_bytes(), &salt, key.as_mut())
        .map_err(|_| AppError::Internal("Password derivation failed".into()))?;
    Ok(key)
}

pub fn seal(key: &[u8; 32], plaintext: &[u8], aad: &[u8]) -> Result<String> {
    let nonce = random_bytes::<12>();
    let mut output = nonce.to_vec();
    let ciphertext = Aes256Gcm::new(key.into())
        .encrypt(
            Nonce::from_slice(&nonce),
            Payload {
                msg: plaintext,
                aad,
            },
        )
        .map_err(|_| AppError::Internal("Encryption failed".into()))?;
    output.extend(ciphertext);
    Ok(STANDARD.encode(output))
}

pub fn open(key: &[u8; 32], ciphertext: &str, aad: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
    let bytes = STANDARD
        .decode(ciphertext)
        .map_err(|_| AppError::RecoveryRequired("Invalid encrypted data".into()))?;
    if bytes.len() < 28 {
        return Err(AppError::RecoveryRequired(
            "Encrypted data is truncated".into(),
        ));
    }
    Aes256Gcm::new(key.into())
        .decrypt(
            Nonce::from_slice(&bytes[..12]),
            Payload {
                msg: &bytes[12..],
                aad,
            },
        )
        .map(Zeroizing::new)
        .map_err(|_| {
            AppError::Authentication("Incorrect password or damaged encrypted data".into())
        })
}

pub fn os_key(directory: &Path, create: bool, isolated: bool) -> Result<SecretKey> {
    if isolated {
        let path = directory.join("isolated-test-key");
        if path.exists() {
            let bytes = super::filesystem::read_bounded(&path, 32)?;
            return bytes
                .try_into()
                .map(Zeroizing::new)
                .map_err(|_| AppError::RecoveryRequired("Invalid isolated test key".into()));
        }
        if !create {
            return Err(AppError::RecoveryRequired(
                "The isolated test key is missing".into(),
            ));
        }
        let key = random_bytes::<32>();
        super::filesystem::atomic_write(&path, &key)?;
        return Ok(Zeroizing::new(key));
    }
    platform_key(directory, create)
}

#[cfg(target_os = "macos")]
fn platform_key(_directory: &Path, create: bool) -> Result<SecretKey> {
    use security_framework::passwords::{get_generic_password, set_generic_password};
    let service = "com.sentra.desktop";
    let account = "configuration-v3";
    match get_generic_password(service, account) {
        Ok(bytes) => bytes.try_into().map(Zeroizing::new).map_err(|_| AppError::RecoveryRequired("The Keychain entry has an invalid length".into())),
        Err(error) if create && error.code() == -25300 => {
            let key = Zeroizing::new(random_bytes::<32>());
            set_generic_password(service, account, key.as_ref())
                .map_err(|_| AppError::PermissionDenied("Allow Sentra to store its key in macOS Keychain".into()))?;
            Ok(key)
        }
        Err(_) => Err(AppError::RecoveryRequired("Sentra cannot access its macOS Keychain key. Unlock the login keychain; no data has been replaced.".into())),
    }
}

#[cfg(windows)]
fn platform_key(directory: &Path, create: bool) -> Result<SecretKey> {
    let path = directory.join("vault-key.dpapi");
    if path.exists() {
        let encrypted = super::filesystem::read_bounded(&path, 64 * 1024)?;
        return super::legacy::dpapi(&encrypted, false)?
            .try_into()
            .map(Zeroizing::new)
            .map_err(|_| AppError::RecoveryRequired("Invalid Windows vault key".into()));
    }
    if !create {
        return Err(AppError::RecoveryRequired(
            "The Windows vault key is missing; restore it from the original installation".into(),
        ));
    }
    let key = Zeroizing::new(random_bytes::<32>());
    super::filesystem::atomic_write(&path, &super::legacy::dpapi(key.as_ref(), true)?)?;
    Ok(key)
}

#[cfg(not(any(target_os = "macos", windows)))]
fn platform_key(_directory: &Path, _create: bool) -> Result<SecretKey> {
    Err(AppError::Unsupported(
        "Native secure storage is supported on macOS and Windows".into(),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encryption_authenticates_key_data_and_purpose() {
        let key = random_bytes::<32>();
        let sealed = seal(&key, b"private accounts", CONFIG_AAD).unwrap();
        assert_eq!(
            &*open(&key, &sealed, CONFIG_AAD).unwrap(),
            b"private accounts"
        );
        assert!(open(&key, &sealed, BACKUP_AAD).is_err());
        assert!(open(&random_bytes::<32>(), &sealed, CONFIG_AAD).is_err());
        assert_ne!(sealed, seal(&key, b"private accounts", CONFIG_AAD).unwrap());
    }

    #[test]
    fn password_derivation_is_bounded() {
        let mut parameters = PasswordKdf::default();
        assert_eq!(
            *derive("test password", &parameters).unwrap(),
            *derive("test password", &parameters).unwrap()
        );
        parameters.memory_kib = u32::MAX;
        assert!(derive("test password", &parameters).is_err());
    }
}
