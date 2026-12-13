//! Explicit field/profile clipboard operations. Clipboard text is never logged.
use crate::{
    error::{AppError, Result},
    services::macro_bss::{BssProfile, GatherField},
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
#[cfg(feature = "desktop")]
use std::sync::Mutex;

const LIMIT: usize = 512 * 1024;
const PROFILE_LIMIT: usize = 4 * 1024 * 1024;
#[cfg(feature = "desktop")]
static ACCESS: Mutex<()> = Mutex::new(());

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct FieldEnvelope {
    format: String,
    version: u32,
    field: GatherField,
}
fn field_shape(value: &Value) -> Result<()> {
    if !value.is_object()
        || [
            "id",
            "field",
            "pattern",
            "gatherSeconds",
            "moveMs",
            "rows",
            "convertSeconds",
        ]
        .iter()
        .any(|key| value.get(key).is_none())
    {
        return Err(AppError::InvalidInput(
            "Copy a valid Sentra gathering field first".into(),
        ));
    }
    if !optional_items_have(
        value,
        "consumables",
        &["id", "slot", "intervalSeconds", "enabled"],
    ) || !movement_shape(value)
    {
        return Err(AppError::InvalidInput(
            "Copy a valid Sentra gathering field first".into(),
        ));
    }
    Ok(())
}
fn keys_present(value: &Value, keys: &[&str]) -> bool {
    value.is_object() && keys.iter().all(|key| value.get(key).is_some())
}
fn optional_items_have(value: &Value, key: &str, keys: &[&str]) -> bool {
    value.get(key).is_none_or(|items| {
        items
            .as_array()
            .is_some_and(|items| items.iter().all(|item| keys_present(item, keys)))
    })
}
fn movement_shape(value: &Value) -> bool {
    value.get("movement").is_none_or(|movement| {
        movement.is_null()
            || keys_present(movement, &["speedStudsPerSecond", "keyDelayMs", "legStuds"])
    })
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct ProfileEnvelope {
    format: String,
    version: u32,
    profile: BssProfile,
}
fn profile_shape(value: &Value) -> Result<()> {
    if !value.is_object()
        || [
            "field",
            "pattern",
            "gatherSeconds",
            "moveMs",
            "rows",
            "loops",
            "convertSeconds",
            "planters",
        ]
        .iter()
        .any(|key| value.get(key).is_none())
    {
        return Err(AppError::InvalidInput(
            "Copy a valid Sentra Gather profile first".into(),
        ));
    }
    let invalid = || AppError::InvalidInput("Copy a valid Sentra Gather profile first".into());
    for key in ["fieldRotation", "fieldDefaults"] {
        if let Some(cards) = value.get(key) {
            let cards = cards.as_array().ok_or_else(invalid)?;
            for card in cards {
                field_shape(card).map_err(|_| invalid())?;
            }
        }
    }
    if !movement_shape(value)
        || !optional_items_have(
            value,
            "consumables",
            &["id", "slot", "intervalSeconds", "enabled"],
        )
        || !optional_items_have(
            value,
            "planters",
            &[
                "id",
                "name",
                "field",
                "programId",
                "intervalMinutes",
                "nextDueAt",
                "enabled",
            ],
        )
        || !optional_items_have(
            value,
            "collections",
            &[
                "id",
                "name",
                "category",
                "programId",
                "intervalMinutes",
                "nextDueAt",
                "enabled",
            ],
        )
    {
        return Err(invalid());
    }
    Ok(())
}
fn encode_profile(value: Value) -> Result<String> {
    profile_shape(&value)?;
    let profile: BssProfile = serde_json::from_value(value)?;
    profile.validate()?;
    let text = serde_json::to_string(&ProfileEnvelope {
        format: "sentra-bss-profile".into(),
        version: 1,
        profile,
    })?;
    if text.len() > PROFILE_LIMIT {
        return Err(AppError::InvalidInput(
            "Copied profiles must be 4 MiB or smaller".into(),
        ));
    }
    Ok(text)
}
fn decode_profile(text: &str) -> Result<Value> {
    if text.len() > PROFILE_LIMIT {
        return Err(AppError::InvalidInput(
            "Copied profiles must be 4 MiB or smaller".into(),
        ));
    }
    let invalid = || AppError::InvalidInput("Copy a valid Sentra Gather profile first".into());
    let raw: Value = serde_json::from_str(text).map_err(|_| invalid())?;
    profile_shape(&raw["profile"])?;
    let envelope: ProfileEnvelope = serde_json::from_value(raw).map_err(|_| invalid())?;
    if envelope.format != "sentra-bss-profile" || envelope.version != 1 {
        return Err(invalid());
    }
    envelope.profile.validate().map_err(|_| invalid())?;
    // Bound the canonical result as well, including defaults filled by serde.
    let result = serde_json::to_value(envelope.profile)?;
    if serde_json::to_vec(&result)?.len() > PROFILE_LIMIT {
        return Err(invalid());
    }
    Ok(result)
}
fn validate(envelope: &FieldEnvelope) -> Result<()> {
    if envelope.format != "sentra-gather-field" || envelope.version != 1 {
        return Err(AppError::InvalidInput(
            "Copy a Sentra gathering field first".into(),
        ));
    }
    if envelope.field.id.trim().is_empty() || envelope.field.id.len() > 128 {
        return Err(AppError::InvalidInput(
            "The copied field has an invalid card ID".into(),
        ));
    }
    envelope
        .field
        .profile(&BssProfile {
            loops: 1,
            ..BssProfile::default()
        })
        .validate()
}
fn encode(value: Value) -> Result<String> {
    field_shape(&value)?;
    let field: GatherField = serde_json::from_value(value)?;
    let envelope = FieldEnvelope {
        format: "sentra-gather-field".into(),
        version: 1,
        field,
    };
    validate(&envelope)?;
    let text = serde_json::to_string(&envelope)?;
    if text.len() > LIMIT {
        return Err(AppError::InvalidInput(
            "Copied fields must be 512 KiB or smaller".into(),
        ));
    }
    Ok(text)
}
fn decode(text: &str) -> Result<Value> {
    if text.len() > LIMIT {
        return Err(AppError::InvalidInput(
            "Copied fields must be 512 KiB or smaller".into(),
        ));
    }
    // Do not surface parse details: unrelated clipboard contents may be private.
    let invalid = || AppError::InvalidInput("Copy a valid Sentra gathering field first".into());
    let raw: Value = serde_json::from_str(text).map_err(|_| invalid())?;
    field_shape(&raw["field"])?;
    let envelope: FieldEnvelope = serde_json::from_value(raw).map_err(|_| invalid())?;
    validate(&envelope).map_err(|_| invalid())?;
    Ok(serde_json::to_value(envelope.field)?)
}
#[cfg(feature = "desktop")]
fn write_text(text: String) -> Result<()> {
    let _access = ACCESS
        .lock()
        .map_err(|_| AppError::Internal("Clipboard unavailable".into()))?;
    let mut clipboard = arboard::Clipboard::new()
        .map_err(|_| AppError::Internal("Could not open the system clipboard".into()))?;
    clipboard
        .set_text(text)
        .map_err(|_| AppError::Internal("Could not copy to the system clipboard".into()))
}
#[cfg(feature = "desktop")]
fn read_text() -> Result<String> {
    let _access = ACCESS
        .lock()
        .map_err(|_| AppError::Internal("Clipboard unavailable".into()))?;
    let mut clipboard = arboard::Clipboard::new()
        .map_err(|_| AppError::Internal("Could not open the system clipboard".into()))?;
    clipboard
        .get_text()
        .map_err(|_| AppError::InvalidInput("The clipboard does not contain text to import".into()))
}
#[cfg(feature = "desktop")]
pub fn copy(value: Value) -> Result<()> {
    write_text(encode(value)?)
}
#[cfg(feature = "desktop")]
pub fn paste() -> Result<Value> {
    decode(&read_text()?)
}
#[cfg(feature = "desktop")]
pub fn copy_profile(value: Value) -> Result<()> {
    write_text(encode_profile(value)?)
}
#[cfg(feature = "desktop")]
pub fn paste_profile() -> Result<Value> {
    decode_profile(&read_text()?)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn builtin_collection_settings_round_trip_without_accessing_the_clipboard() {
        use crate::services::macro_bss::Collection;
        let profile = BssProfile {
            automatic_navigation: true,
            collections: vec![Collection {
                builtin: Some("honeydis".into()),
                enabled: true,
                ..Collection::default()
            }],
            ..BssProfile::default()
        };
        let value = json!(profile);
        let restored = decode_profile(&encode_profile(value.clone()).unwrap()).unwrap();
        assert_eq!(restored["collections"][0]["builtin"], "honeydis");
        assert_eq!(restored["collections"][0]["programId"], "");
        assert_eq!(restored["collections"][0]["intervalMinutes"], 60);
        for (builtin, program, interval) in [
            ("not_a_builtin", "", 60),
            ("honeydis", "recorded", 60),
            ("honeydis", "", 1),
        ] {
            let mut invalid = value.clone();
            invalid["collections"][0]["builtin"] = json!(builtin);
            invalid["collections"][0]["programId"] = json!(program);
            invalid["collections"][0]["intervalMinutes"] = json!(interval);
            assert!(encode_profile(invalid.clone()).is_err());
            let envelope = json!({"format":"sentra-bss-profile", "version":1, "profile":invalid});
            assert!(decode_profile(&envelope.to_string()).is_err());
        }
    }
    use serde_json::json;

    #[test]
    fn full_profiles_round_trip_gameplay_settings_without_account_metadata() {
        let mut raw = json!(BssProfile::default());
        raw["accountId"] = json!("private-account-marker");
        raw["username"] = json!("private-user-marker");
        let encoded = encode_profile(raw).unwrap();
        assert!(!encoded.contains("private-account-marker"));
        assert!(!encoded.contains("private-user-marker"));
        let decoded = decode_profile(&encoded).unwrap();
        assert_eq!(decoded["field"], "Pine Tree");
        assert_eq!(decoded["jobPriority"], "earliestDue");
        assert!(decoded.get("accountId").is_none());
    }
    #[test]
    fn profile_clipboard_rejects_bad_formats_and_redacts_private_contents() {
        let marker = "private-clipboard-marker";
        for text in [
            marker.to_string(),
            json!({"format":"sentra-bss-profile","version":1,"profile":{}}).to_string(),
            json!({"format":"other","version":1,"profile":BssProfile::default()}).to_string(),
            json!({"format":"sentra-bss-profile","version":2,"profile":BssProfile::default()})
                .to_string(),
        ] {
            let error = decode_profile(&text).unwrap_err().to_string();
            assert!(!error.contains(marker));
        }
        assert!(
            decode_profile(&"x".repeat(PROFILE_LIMIT + 1))
                .unwrap_err()
                .to_string()
                .contains("4 MiB")
        );
        let mut invalid = json!(BssProfile::default());
        invalid["gatherSeconds"] = json!(0);
        assert!(encode_profile(invalid).is_err());
        for key in [
            "fieldRotation",
            "fieldDefaults",
            "planters",
            "collections",
            "consumables",
        ] {
            let mut incomplete = json!(BssProfile::default());
            incomplete[key] = json!([{}]);
            assert!(encode_profile(incomplete.clone()).is_err());
            assert!(
                decode_profile(
                    &json!({"format":"sentra-bss-profile","version":1,"profile":incomplete})
                        .to_string()
                )
                .is_err()
            );
        }
    }

    #[test]
    fn copied_fields_round_trip_without_recursive_profiles() {
        let field = GatherField::from_profile(&BssProfile::default(), "card".into());
        let encoded = encode(json!(field)).unwrap();
        let decoded = decode(&encoded).unwrap();
        assert_eq!(decoded["id"], "card");
        assert!(decoded.get("fieldDefaults").is_none());
        assert!(decoded.get("fieldRotation").is_none());
        let mut nested = json!(field);
        nested["fieldDefaults"] = json!([]);
        assert!(encode(nested).is_err());
    }
    #[test]
    fn unrelated_clipboard_text_never_appears_in_errors() {
        let secret = "private-clipboard-value";
        let error = decode(secret).unwrap_err().to_string();
        assert!(!error.contains(secret));
        assert!(
            decode(&"x".repeat(LIMIT + 1))
                .unwrap_err()
                .to_string()
                .contains("512 KiB")
        );
        let field = GatherField::default();
        for (format, version) in [("other-format", 1), ("sentra-gather-field", 2)] {
            assert!(
                decode(&json!({"format":format,"version":version,"field":field}).to_string())
                    .is_err()
            );
        }
    }
    #[test]
    fn invalid_card_settings_are_rejected_before_clipboard_access() {
        let mut field = GatherField::default();
        field.id.clear();
        assert!(encode(json!(field)).is_err());
        field.id = "field".into();
        field.gather_seconds = 0;
        assert!(encode(json!(field)).is_err());
    }
    #[test]
    fn field_clipboard_requires_real_settings_and_redacts_script_validation_errors() {
        assert!(
            decode(&json!({"format":"sentra-gather-field","version":1,"field":{}}).to_string())
                .is_err()
        );
        assert!(encode(json!({})).is_err());
        let mut field = json!(GatherField::default());
        field["pattern"] = json!("script");
        field["scriptPattern"] =
            json!({"name":"Private pattern","source":"private_clipboard_identifier()"});
        let text = json!({"format":"sentra-gather-field","version":1,"field":field}).to_string();
        let error = decode(&text).unwrap_err().to_string();
        assert!(!error.contains("private_clipboard_identifier"));
        assert!(!error.contains("Private pattern"));
    }
}
