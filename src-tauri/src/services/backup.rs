use super::vault::{self, BACKUP_AAD, PasswordKdf};
use crate::error::{AppError, Result};
use aes_gcm::aead::{Aead, KeyInit};
use base64::{Engine, engine::general_purpose::STANDARD};
use cbc::cipher::{BlockDecryptMut, KeyIvInit, block_padding::Pkcs7};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use zeroize::Zeroizing;

#[derive(Serialize, Deserialize)]
struct BackupEnvelope {
    format: String,
    version: u32,
    kdf: PasswordKdf,
    ciphertext: String,
}

pub fn encode(document: &Value, password: &str) -> Result<Vec<u8>> {
    if password.len() < 6 {
        return Err(AppError::InvalidInput(
            "Use a backup password of at least six characters".into(),
        ));
    }
    let kdf = PasswordKdf::default();
    let key = vault::derive(password, &kdf)?;
    let plaintext = Zeroizing::new(serde_json::to_vec(document)?);
    serde_json::to_vec_pretty(&BackupEnvelope {
        format: "sentra-backup".into(),
        version: 1,
        kdf,
        ciphertext: vault::seal(&key, &plaintext, BACKUP_AAD)?,
    })
    .map_err(Into::into)
}

pub fn decode(bytes: &[u8], password: &str) -> Result<Value> {
    if bytes.len() > 32 * 1024 * 1024 {
        return Err(AppError::InvalidInput(
            "Backup exceeds the size limit".into(),
        ));
    }
    let text = std::str::from_utf8(bytes)
        .map_err(|_| invalid_backup())?
        .trim_start_matches('\u{feff}')
        .trim();
    let plaintext = if text.starts_with('{') {
        let envelope: BackupEnvelope = serde_json::from_str(text).map_err(|_| invalid_backup())?;
        if envelope.format != "sentra-backup" || envelope.version != 1 {
            return Err(invalid_backup());
        }
        vault::open(
            &*vault::derive(password, &envelope.kdf)?,
            &envelope.ciphertext,
            BACKUP_AAD,
        )?
    } else if text.starts_with("sg1:") {
        decode_sg1(text, password)?
    } else {
        decode_cbc(text, password)?
    };
    let document: Value = serde_json::from_slice(&plaintext).map_err(|_| invalid_backup())?;
    let accounts = document
        .get("accounts")
        .and_then(Value::as_array)
        .ok_or_else(invalid_backup)?;
    if accounts.len() > 5000 || accounts.iter().any(|account| !account.is_object()) {
        return Err(invalid_backup());
    }
    Ok(document)
}

fn decode_sg1(text: &str, password: &str) -> Result<Zeroizing<Vec<u8>>> {
    let parts: Vec<_> = text.split(':').collect();
    if parts.len() != 5 {
        return Err(invalid_backup());
    }
    let decoded = parts[1..]
        .iter()
        .map(|part| STANDARD.decode(part).map_err(|_| invalid_backup()))
        .collect::<Result<Vec<_>>>()?;
    let [salt, nonce, tag, ciphertext] = decoded.as_slice() else {
        return Err(invalid_backup());
    };
    if salt.len() != 16 || nonce.len() != 12 || tag.len() != 16 {
        return Err(invalid_backup());
    }
    let mut key = Zeroizing::new([0u8; 32]);
    let parameters = scrypt::Params::new(14, 8, 1, 32).map_err(|_| invalid_backup())?;
    scrypt::scrypt(password.as_bytes(), salt, &parameters, key.as_mut())
        .map_err(|_| invalid_backup())?;
    let mut encrypted = ciphertext.clone();
    encrypted.extend_from_slice(tag);
    aes_gcm::Aes256Gcm::new((&*key).into())
        .decrypt(nonce.as_slice().into(), encrypted.as_ref())
        .map(Zeroizing::new)
        .map_err(|_| invalid_backup())
}

fn decode_cbc(text: &str, password: &str) -> Result<Zeroizing<Vec<u8>>> {
    let (nonce, ciphertext) = text.split_once(':').ok_or_else(invalid_backup)?;
    let is_hex = nonce.len() == 32 && nonce.bytes().all(|byte| byte.is_ascii_hexdigit());
    let decode = |value: &str| {
        if is_hex {
            hex::decode(value).map_err(|_| invalid_backup())
        } else {
            STANDARD.decode(value).map_err(|_| invalid_backup())
        }
    };
    let nonce = decode(nonce)?;
    if nonce.len() != 16 {
        return Err(invalid_backup());
    }
    let mut key = Zeroizing::new([0u8; 32]);
    pbkdf2::pbkdf2_hmac::<sha2::Sha256>(
        password.as_bytes(),
        b"sentra-backup-salt-v1",
        100_000,
        key.as_mut(),
    );
    cbc::Decryptor::<aes::Aes256>::new((&*key).into(), nonce.as_slice().into())
        .decrypt_padded_vec_mut::<Pkcs7>(&decode(ciphertext)?)
        .map(Zeroizing::new)
        .map_err(|_| invalid_backup())
}

fn invalid_backup() -> AppError {
    AppError::Authentication("Incorrect backup password or damaged/unsupported backup".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encrypted_backups_roundtrip_and_authenticate_passwords() {
        let document = serde_json::json!({"accounts":[{"id":"one","cookie":"private"}],"settings":{"theme":"dark"},"unknown":123});
        let encoded = encode(&document, "backup-password").unwrap();
        assert!(!String::from_utf8_lossy(&encoded).contains("private"));
        assert_eq!(decode(&encoded, "backup-password").unwrap(), document);
        assert!(decode(&encoded, "wrong-password").is_err());
    }

    #[test]
    fn reads_existing_sg1_backups() {
        let salt = [1u8; 16];
        let nonce = [2u8; 12];
        let mut key = [0u8; 32];
        scrypt::scrypt(
            b"old-password",
            &salt,
            &scrypt::Params::new(14, 8, 1, 32).unwrap(),
            &mut key,
        )
        .unwrap();
        let ciphertext = aes_gcm::Aes256Gcm::new((&key).into())
            .encrypt(
                (&nonce).into(),
                br#"{"accounts":[{"id":"legacy"}]}"#.as_ref(),
            )
            .unwrap();
        let split = ciphertext.len() - 16;
        let encoded = format!(
            "sg1:{}:{}:{}:{}",
            STANDARD.encode(salt),
            STANDARD.encode(nonce),
            STANDARD.encode(&ciphertext[split..]),
            STANDARD.encode(&ciphertext[..split])
        );
        assert_eq!(
            decode(encoded.as_bytes(), "old-password").unwrap()["accounts"][0]["id"],
            "legacy"
        );
    }
}
