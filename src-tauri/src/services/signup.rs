use crate::error::{AppError, Result};
use rand::{Rng, seq::SliceRandom};
use serde_json::{Value, json};
use zeroize::Zeroizing;

pub const URL: &str = "https://www.roblox.com/CreateAccount";

pub fn record_completed(document: &mut Value, identifier: &str) -> Result<()> {
    if !document["accounts"].as_array().is_some_and(|accounts| {
        accounts.iter().any(|account| {
            account["id"] == identifier
                && account["cookie"]
                    .as_str()
                    .is_some_and(|cookie| !cookie.is_empty())
        })
    }) {
        return Err(AppError::InvalidInput(
            "A completed signup must refer to a saved account with a session.".into(),
        ));
    }
    if document.get("generatorConfig").is_none() {
        document["generatorConfig"] = json!({});
    }
    let settings = document["generatorConfig"]
        .as_object_mut()
        .ok_or_else(|| AppError::Storage("Saved generator settings are invalid.".into()))?;
    let records = settings
        .entry("createdAccounts")
        .or_insert_with(|| json!([]))
        .as_array_mut()
        .ok_or_else(|| AppError::Storage("Saved generator history is invalid.".into()))?;
    if records.len() >= 10_000 && !records.iter().any(|record| record["id"] == identifier) {
        return Err(AppError::InvalidInput(
            "Clear some generator history before saving another signup.".into(),
        ));
    }
    let created_at = records
        .iter()
        .find(|record| record["id"] == identifier && record["source"] == "generator")
        .and_then(|record| record["createdAt"].as_i64())
        .unwrap_or_else(|| chrono::Utc::now().timestamp_millis());
    records.retain(|record| record["id"] != identifier);
    records.push(json!({"id":identifier,"createdAt":created_at,"source":"generator"}));
    Ok(())
}

pub fn validate_config(config: &Value) -> Result<()> {
    if !config.is_object() {
        return Err(AppError::InvalidInput(
            "Generator settings must be an object.".into(),
        ));
    }
    for name in ["usernamePrefix", "birthDate"] {
        if config.get(name).is_some_and(|value| !value.is_string()) {
            return Err(AppError::InvalidInput(format!("{name} must be text.")));
        }
    }
    if config
        .get("includeSpecialChars")
        .is_some_and(|value| !value.is_boolean())
    {
        return Err(AppError::InvalidInput(
            "includeSpecialChars must be a boolean.".into(),
        ));
    }
    let prefix = config["usernamePrefix"].as_str().unwrap_or("sentra_");
    if prefix.is_empty()
        || prefix.len() > 12
        || !prefix
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
        || prefix.starts_with('_')
        || prefix.bytes().filter(|byte| *byte == b'_').count() > 1
    {
        return Err(AppError::InvalidInput("Use a username prefix of 1–12 letters or numbers, starting with a letter or number and containing at most one underscore.".into()));
    }
    let length = config
        .get("passwordLength")
        .map_or(Some(16), Value::as_u64)
        .unwrap_or(0);
    if !(8..=32).contains(&length) {
        return Err(AppError::InvalidInput(
            "Password length must be between 8 and 32.".into(),
        ));
    }
    let birthdate = config["birthDate"].as_str().unwrap_or("");
    if !birthdate.is_empty()
        && (chrono::NaiveDate::parse_from_str(birthdate, "%Y-%m-%d").is_err()
            || birthdate > chrono::Utc::now().format("%Y-%m-%d").to_string().as_str())
    {
        return Err(AppError::InvalidInput(
            "Choose a valid birth date that is not in the future.".into(),
        ));
    }
    if config.get("multiGenerateCount").is_some_and(|value| {
        !value
            .as_u64()
            .is_some_and(|value| (1..=25).contains(&value))
    }) {
        return Err(AppError::InvalidInput(
            "Choose between 1 and 25 accounts per batch.".into(),
        ));
    }
    Ok(())
}

pub struct Prepared {
    pub username: String,
    pub password: Zeroizing<String>,
    birth_date: String,
}

impl Prepared {
    pub fn script(&self) -> Zeroizing<String> {
        let data = json!({"username":self.username,"password":&*self.password,"birthDate":self.birth_date,"trackPassword":true});
        Zeroizing::new(format!(
            "(() => {{ const prefill = {data}; {} }})();",
            include_str!("../assets/signup-prefill.js")
        ))
    }
}

pub fn generate(config: &Value) -> Result<Prepared> {
    validate_config(config)?;
    let prefix = config["usernamePrefix"].as_str().unwrap_or("sentra_");
    let length = config["passwordLength"].as_u64().unwrap_or(16);
    let birthdate = config["birthDate"].as_str().unwrap_or("");
    let mut rng = rand::rngs::OsRng;
    let username = format!("{prefix}{:08}", rng.gen_range(10_000_000u32..100_000_000));
    let alphabet = if config["includeSpecialChars"].as_bool().unwrap_or(true) {
        b"ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%".as_slice()
    } else {
        b"ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789".as_slice()
    };
    let mut bytes: Vec<u8> = (0..length)
        .map(|_| alphabet[rng.gen_range(0..alphabet.len())])
        .collect();
    bytes[0] = b'A' + rng.gen_range(0..26);
    bytes[1] = b'a' + rng.gen_range(0..26);
    bytes[2] = b'2' + rng.gen_range(0..8);
    if config["includeSpecialChars"].as_bool().unwrap_or(true) {
        bytes[3] = b"!@#$%"[rng.gen_range(0..5)];
    }
    bytes.shuffle(&mut rng);
    let password = String::from_utf8(bytes).unwrap();
    Ok(Prepared {
        username,
        password: Zeroizing::new(password),
        birth_date: birthdate.into(),
    })
}

/// Only a generated-password submission can enable retention; an edit
/// permanently disables it. No password or cookie crosses this navigation.
pub fn password_signal(url: &url::Url, state: &std::sync::atomic::AtomicU8) -> bool {
    use std::sync::atomic::Ordering;
    if url.scheme() != "https"
        || url.host_str() != Some("www.roblox.com")
        || !url.path().starts_with("/_sentra/signup/")
    {
        return false;
    }
    match url.path() {
        "/_sentra/signup/edited" => {
            state.store(2, Ordering::Release);
        }
        "/_sentra/signup/submitted" => {
            let _ = state.compare_exchange(0, 1, Ordering::AcqRel, Ordering::Acquire);
        }
        _ => {}
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn completed_history_requires_a_saved_session_and_is_bounded() {
        for accounts in [
            json!([]),
            json!([{"id":"fixture"}]),
            json!([{"id":"fixture","cookie":""}]),
        ] {
            assert!(record_completed(&mut json!({"accounts":accounts}), "fixture").is_err());
        }
        let records: Vec<Value> = (0..10_000)
            .map(|id| json!({"id":id.to_string(),"source":"generator","createdAt":1000}))
            .collect();
        let mut document = json!({"accounts":[{"id":"fixture","cookie":"synthetic-session"}],"generatorConfig":{"createdAccounts":records}});
        assert!(record_completed(&mut document, "fixture").is_err());
        assert_eq!(
            document["generatorConfig"]["createdAccounts"]
                .as_array()
                .unwrap()
                .len(),
            10_000
        );
        document["accounts"][0]["id"] = json!("0");
        record_completed(&mut document, "0").unwrap();
        let records = document["generatorConfig"]["createdAccounts"]
            .as_array()
            .unwrap();
        assert_eq!(records.len(), 10_000);
        assert_eq!(records.last().unwrap()["createdAt"], 1000);
    }
    #[test]
    fn signup_settings_are_validated_and_scripts_are_unique() {
        assert!(generate(&json!({"usernamePrefix":"<script>"})).is_err());
        assert!(generate(&json!({"passwordLength":1})).is_err());
        assert!(generate(&json!({"birthDate":"2020-02-31"})).is_err());
        let config = json!({"usernamePrefix":"sentra_","birthDate":"2000-01-02"});
        let one = generate(&config).unwrap().script();
        assert_ne!(one, generate(&config).unwrap().script());
        assert!(one.contains("2000-01-02"));
    }

    #[test]
    fn editing_a_generated_password_or_username_permanently_disables_retention() {
        use std::sync::atomic::{AtomicU8, Ordering};
        let state = AtomicU8::new(0);
        for (url, expected) in [
            ("https://www.roblox.com/_sentra/signup/submitted", 1),
            ("https://www.roblox.com/_sentra/signup/edited", 2),
            ("https://www.roblox.com/_sentra/signup/submitted", 2),
        ] {
            assert!(password_signal(&url.parse().unwrap(), &state));
            assert_eq!(state.load(Ordering::Acquire), expected);
        }
        assert!(!password_signal(
            &"https://www.roblox.com".parse().unwrap(),
            &state
        ));
    }

    #[test]
    fn signup_keeps_a_missing_birth_date_empty() {
        for config in [json!({}), json!({"birthDate":""})] {
            let prepared = generate(&config).unwrap();
            assert!(prepared.birth_date.is_empty());
        }
    }
}
