use crate::error::{AppError, Result};
use crate::models::{LaunchTarget, ParsedInput};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::HashSet;

pub const MAX_PRESETS: usize = 50;

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LaunchPreset {
    pub id: String,
    pub name: String,
    pub place_id: i64,
    pub private_server_target: String,
    pub account_ids: Vec<String>,
}

impl LaunchPreset {
    fn validate(&self) -> Result<()> {
        validate_id(&self.id)?;
        if self.name.trim().is_empty()
            || self.name != self.name.trim()
            || self.name.chars().count() > 60
            || self.name.chars().any(char::is_control)
        {
            return Err(AppError::InvalidInput(
                "Give the launch preset a name of 1 to 60 characters".into(),
            ));
        }
        super::launcher::validate_target(&LaunchTarget::Place {
            place_id: self.place_id,
            launch_data: None,
        })?;
        if self.private_server_target.len() > 4096 {
            return Err(AppError::InvalidInput(
                "Saved server target is too long".into(),
            ));
        }
        let input = self.private_server_target.trim();
        if !input.is_empty() {
            let lower = input.to_ascii_lowercase();
            let target = if lower.starts_with("https://") {
                match super::target::parse(input) {
                    ParsedInput::Target { target } => target,
                    _ => {
                        return Err(AppError::InvalidInput(
                            "Choose a supported Roblox launch link".into(),
                        ));
                    }
                }
            } else if lower.starts_with("accesscode:") {
                LaunchTarget::PrivateAccess {
                    place_id: self.place_id,
                    access_code: input["accessCode:".len()..].trim().into(),
                }
            } else {
                let code = if lower.starts_with("privateserverlinkcode:") {
                    input["privateServerLinkCode:".len()..].trim()
                } else {
                    input
                };
                LaunchTarget::PrivateLink {
                    place_id: self.place_id,
                    link_code: code.into(),
                }
            };
            super::launcher::validate_target(&target)?;
        }
        let mut accounts = HashSet::new();
        if self.account_ids.len() > 30
            || self
                .account_ids
                .iter()
                .any(|id| id.is_empty() || id.len() > 128 || !accounts.insert(id))
        {
            return Err(AppError::InvalidInput(
                "Save at most 30 unique account selections".into(),
            ));
        }
        Ok(())
    }
}

fn validate_id(id: &str) -> Result<()> {
    if !super::target::is_uuid(id) {
        return Err(AppError::InvalidInput("Invalid launch preset ID".into()));
    }
    Ok(())
}

pub fn validate_list(value: &Value) -> Result<()> {
    let presets: Vec<LaunchPreset> = serde_json::from_value(value.clone()).map_err(|_| {
        AppError::InvalidInput("Saved launches must be a list of launch presets".into())
    })?;
    if presets.len() > MAX_PRESETS {
        return Err(AppError::InvalidInput(
            "Save at most 50 launch presets".into(),
        ));
    }
    let mut ids = HashSet::new();
    for preset in presets {
        preset.validate()?;
        if !ids.insert(preset.id) {
            return Err(AppError::InvalidInput(
                "Launch presets need unique IDs".into(),
            ));
        }
    }
    Ok(())
}

pub fn edit(document: &mut Value, action: &str, value: Value) -> Result<()> {
    let id = match action {
        "add" => {
            let preset: LaunchPreset = serde_json::from_value(value.clone())
                .map_err(|_| AppError::InvalidInput("Invalid launch preset".into()))?;
            preset.validate()?;
            preset.id
        }
        "remove" => {
            let id = value
                .as_str()
                .ok_or_else(|| AppError::InvalidInput("Choose a saved launch to remove".into()))?;
            validate_id(id)?;
            id.into()
        }
        _ => {
            return Err(AppError::InvalidInput(
                "Unknown launch preset action".into(),
            ));
        }
    };
    if document.get("launchPresets").is_none() {
        document["launchPresets"] = json!([]);
    }
    let list = document["launchPresets"]
        .as_array_mut()
        .ok_or_else(|| AppError::RecoveryRequired("Saved launches are invalid".into()))?;
    if let Some(index) = list.iter().position(|item| item["id"] == id) {
        if action == "add" {
            list[index] = value;
        } else {
            list.remove(index);
        }
    } else if action == "add" {
        if list.len() >= MAX_PRESETS {
            return Err(AppError::InvalidInput(
                "Save at most 50 launch presets".into(),
            ));
        }
        list.push(value);
    }
    validate_list(&document["launchPresets"])
}

#[cfg(test)]
mod tests {
    use super::*;

    fn preset() -> Value {
        json!({"id":uuid::Uuid::new_v4().to_string(),"name":"Evening game","placeId":123,"privateServerTarget":"","accountIds":["one","two"]})
    }

    #[test]
    fn edits_are_atomic_per_item_and_preserve_order_and_other_presets() {
        let mut document = json!({});
        let mut one = preset();
        let two = preset();
        edit(&mut document, "add", one.clone()).unwrap();
        edit(&mut document, "add", two.clone()).unwrap();
        one["name"] = json!("Renamed");
        edit(&mut document, "add", one.clone()).unwrap();
        assert_eq!(document["launchPresets"], json!([one, two]));
        edit(&mut document, "remove", one["id"].clone()).unwrap();
        assert_eq!(document["launchPresets"], json!([two]));
    }

    #[test]
    fn rejects_invalid_names_targets_accounts_and_secret_fields() {
        for (field, invalid) in [
            ("name", json!(" ")),
            ("name", json!("a".repeat(61))),
            ("placeId", json!(0)),
            ("placeId", json!(9_007_199_254_740_992i64)),
            (
                "privateServerTarget",
                json!("roblox-player:1+launchmode:play+gameinfo:ticket"),
            ),
            ("privateServerTarget", json!("https://evil.test/games/123")),
            ("accountIds", json!(["one", "one"])),
            ("cookie", json!("should-never-be-here")),
        ] {
            let mut invalid_preset = preset();
            invalid_preset[field] = invalid;
            assert!(validate_list(&json!([invalid_preset])).is_err(), "{field}");
        }
        let mut duplicate = preset();
        assert!(validate_list(&json!([duplicate.clone(), duplicate.clone()])).is_err());
        duplicate["accountIds"] = json!(
            (0..31)
                .map(|id| format!("account-{id}"))
                .collect::<Vec<_>>()
        );
        assert!(validate_list(&json!([duplicate])).is_err());
    }

    #[test]
    fn accepts_private_links_codes_and_bounded_collections() {
        for input in [
            "123456",
            "privateServerLinkCode:123456",
            "accessCode:aaaabbbb-cccc-dddd-eeee-ffff00001111",
            "https://www.roblox.com/games/123?privateServerLinkCode=123456",
        ] {
            let mut value = preset();
            value["privateServerTarget"] = json!(input);
            validate_list(&json!([value])).unwrap();
        }
        let mut document =
            json!({"launchPresets":(0..MAX_PRESETS).map(|_| preset()).collect::<Vec<_>>()});
        assert!(edit(&mut document, "add", preset()).is_err());
        let mut value = document["launchPresets"][0].clone();
        value["name"] = json!("Updated at capacity");
        edit(&mut document, "add", value).unwrap();
    }
}
