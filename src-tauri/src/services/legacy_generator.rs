use crate::error::{AppError, Result};
use aes_gcm::aead::{Aead, KeyInit};
use serde_json::{Value, json};
use zeroize::Zeroizing;

pub fn decode(bytes: &[u8]) -> Result<Value> {
    let text = std::str::from_utf8(bytes)
        .map_err(|_| AppError::InvalidInput("Legacy generated accounts are not valid text".into()))?
        .trim();
    let plaintext = if let Some(encoded) = text.strip_prefix("sgen2:") {
        super::legacy::safe_storage(encoded)?
    } else {
        let encrypted = hex::decode(text).map_err(|_| {
            AppError::InvalidInput("Unrecognized legacy generated-account format".into())
        })?;
        if encrypted.len() < 44 {
            return Err(AppError::InvalidInput(
                "Legacy generated accounts are truncated".into(),
            ));
        }
        let mut key = Zeroizing::new([0u8; 32]);
        pbkdf2::pbkdf2_hmac::<sha2::Sha256>(
            b"sentra-generator-v1",
            &encrypted[..16],
            100_000,
            key.as_mut(),
        );
        let mut payload = encrypted[44..].to_vec();
        payload.extend_from_slice(&encrypted[28..44]);
        Zeroizing::new(aes_gcm::Aes256Gcm::new((&*key).into()).decrypt((&encrypted[16..28]).into(), payload.as_slice())
            .map_err(|_| AppError::Authentication("Legacy generated-account data is damaged or cannot be decrypted on this device".into()))?)
    };
    let accounts: Value = serde_json::from_slice(&plaintext)?;
    let entries = accounts
        .as_array()
        .filter(|accounts| accounts.len() <= 5000)
        .ok_or_else(|| AppError::InvalidInput("Invalid legacy account collection".into()))?;
    if entries.iter().any(|entry| {
        !entry.is_object()
            || entry["username"]
                .as_str()
                .is_none_or(|name| name.is_empty() || name.len() > 100)
    }) {
        return Err(AppError::InvalidInput(
            "Legacy accounts are missing valid usernames".into(),
        ));
    }
    Ok(json!({"accounts": accounts}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn historical_generator_encryption_remains_readable() {
        let salt = [7u8; 16];
        let nonce = [9u8; 12];
        let mut key = [0u8; 32];
        pbkdf2::pbkdf2_hmac::<sha2::Sha256>(b"sentra-generator-v1", &salt, 100_000, &mut key);
        let ciphertext = aes_gcm::Aes256Gcm::new((&key).into()).encrypt((&nonce).into(), br#"[{"id":"legacy","username":"saved","password":"preserved","cookie":"session"}]"#.as_ref()).unwrap();
        let split = ciphertext.len() - 16;
        let encoded = hex::encode(
            [
                salt.as_slice(),
                nonce.as_slice(),
                &ciphertext[split..],
                &ciphertext[..split],
            ]
            .concat(),
        );
        let document = decode(encoded.as_bytes()).unwrap();
        assert_eq!(document["accounts"][0]["password"], "preserved");
        assert_eq!(document["accounts"][0]["cookie"], "session");
        assert!(decode(b"truncated").is_err());
    }
}
