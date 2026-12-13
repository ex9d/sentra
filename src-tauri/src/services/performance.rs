use crate::error::{AppError, Result};
use crate::services::config::ConfigStore;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PerformanceProfile {
    pub fps_cap_enabled: Option<bool>,
    pub fps_cap: Option<u32>,
    pub low_graphics: Option<bool>,
    pub auto_restart: Option<bool>,
    pub max_restart_attempts: Option<u32>,
    pub restart_delay_seconds: Option<u32>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfilePreview {
    pub source: String,
    pub settings: PerformanceProfile,
    pub ignored_fields: Vec<String>,
}

pub fn parse(text: &str) -> Result<ProfilePreview> {
    if text.len() > 64 * 1024 {
        return Err(AppError::InvalidInput(
            "Performance profiles must be smaller than 64 KiB".into(),
        ));
    }
    let document: Value = serde_json::from_str(text)?;
    let format = document["format"].as_str().unwrap_or_default();
    if !["sentra-performance", "roalt-performance"].contains(&format) || document["version"] != 1 {
        return Err(AppError::InvalidInput(
            "Unsupported performance profile format or version".into(),
        ));
    }
    let fields = document["settings"]
        .as_object()
        .ok_or_else(|| AppError::InvalidInput("Profile settings must be an object".into()))?;
    let mut allowed = serde_json::Map::new();
    let mut ignored = Vec::new();
    for (name, value) in fields {
        if [
            "fpsCapEnabled",
            "fpsCap",
            "lowGraphics",
            "autoRestart",
            "maxRestartAttempts",
            "restartDelaySeconds",
        ]
        .contains(&name.as_str())
        {
            allowed.insert(name.clone(), value.clone());
        } else {
            ignored.push(name.clone());
        }
    }
    let mut profile: PerformanceProfile = serde_json::from_value(Value::Object(allowed))?;
    if format == "roalt-performance" {
        match profile.fps_cap {
            Some(0) => {
                profile.fps_cap = None;
                profile.fps_cap_enabled = Some(false);
            }
            Some(5..=14) => {
                profile.fps_cap = None;
                ignored.push("fpsCap".into());
            }
            _ => {}
        }
    }
    if profile.fps_cap.is_some() {
        profile.fps_cap_enabled.get_or_insert(true);
    }
    validate(&profile)?;
    Ok(ProfilePreview {
        source: format.into(),
        settings: profile,
        ignored_fields: ignored,
    })
}

pub fn validate(profile: &PerformanceProfile) -> Result<()> {
    if profile
        .fps_cap
        .is_some_and(|value| !(15..=360).contains(&value))
        || profile.max_restart_attempts.is_some_and(|value| value > 10)
        || profile
            .restart_delay_seconds
            .is_some_and(|value| !(1..=300).contains(&value))
    {
        return Err(AppError::InvalidInput(
            "Performance profile values are outside supported limits".into(),
        ));
    }
    Ok(())
}

pub fn apply(store: &mut ConfigStore, profile: PerformanceProfile) -> Result<()> {
    validate(&profile)?;
    store.update(|document| {
        if !document["robloxSettings"].is_object() {
            document["robloxSettings"] = json!({});
        }
        if !document["watcherConfig"].is_object() {
            document["watcherConfig"] = json!({});
        }
        if let Some(value) = profile.fps_cap {
            document["robloxSettings"]["framerateCapEnabled"] = json!(true);
            document["robloxSettings"]["framerateCapValue"] = json!(value);
        }
        if let Some(value) = profile.fps_cap_enabled {
            document["robloxSettings"]["framerateCapEnabled"] = json!(value);
        }
        if let Some(value) = profile.low_graphics {
            document["robloxSettings"]["lowEndGraphics"] = json!(value);
        }
        if let Some(value) = profile.auto_restart {
            document["watcherConfig"]["autoRestart"] = json!(value);
        }
        if let Some(value) = profile.max_restart_attempts {
            document["watcherConfig"]["maxRestartAttempts"] = json!(value);
        }
        if let Some(value) = profile.restart_delay_seconds {
            document["watcherConfig"]["restartDelaySeconds"] = json!(value);
        }
        Ok(())
    })
}

pub fn export(store: &ConfigStore) -> Result<String> {
    let roblox = store.read("robloxSettings")?;
    let watcher = store.read("watcherConfig")?;
    let profile = PerformanceProfile {
        fps_cap_enabled: roblox["framerateCapEnabled"].as_bool(),
        fps_cap: roblox["framerateCapValue"]
            .as_u64()
            .map(|value| value.min(360) as u32),
        low_graphics: roblox["lowEndGraphics"].as_bool(),
        auto_restart: watcher["autoRestart"].as_bool(),
        max_restart_attempts: watcher["maxRestartAttempts"]
            .as_u64()
            .map(|value| value as u32),
        restart_delay_seconds: watcher["restartDelaySeconds"]
            .as_u64()
            .map(|value| value as u32),
    };
    serde_json::to_string_pretty(
        &json!({"format":"sentra-performance","version":1,"settings":profile}),
    )
    .map_err(Into::into)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roalt_profiles_preview_only_supported_fields_and_report_the_rest() {
        let preview = parse(r#"{"format":"roalt-performance","version":1,"settings":{"fpsCap":60,"lowGraphics":true,"launchArgs":"untrusted","webhook":"secret"}}"#).unwrap();
        assert_eq!(preview.settings.fps_cap, Some(60));
        assert_eq!(preview.settings.fps_cap_enabled, Some(true));
        assert_eq!(preview.ignored_fields, vec!["launchArgs", "webhook"]);
        assert!(
            !serde_json::to_string(&preview.settings)
                .unwrap()
                .contains("secret")
        );
    }

    #[test]
    fn roalt_profiles_disable_the_cap_at_zero_and_skip_unsupported_low_caps() {
        let default_cap = parse(
            r#"{"format":"roalt-performance","version":1,"settings":{"fpsCap":0,"lowGraphics":true}}"#,
        )
        .unwrap();
        assert_eq!(default_cap.settings.fps_cap, None);
        assert_eq!(default_cap.settings.fps_cap_enabled, Some(false));
        assert_eq!(default_cap.settings.low_graphics, Some(true));

        let low_cap = parse(
            r#"{"format":"roalt-performance","version":1,"settings":{"fpsCap":10,"lowGraphics":true}}"#,
        )
        .unwrap();
        assert_eq!(low_cap.settings.fps_cap, None);
        assert_eq!(low_cap.settings.fps_cap_enabled, None);
        assert_eq!(low_cap.settings.low_graphics, Some(true));
        assert_eq!(low_cap.ignored_fields, vec!["fpsCap"]);
    }

    #[test]
    fn invalid_profiles_do_not_apply() {
        assert!(parse(r#"{"format":"sentra-performance","version":2,"settings":{}}"#).is_err());
        assert!(
            parse(r#"{"format":"sentra-performance","version":1,"settings":{"fpsCap":0}}"#)
                .is_err()
        );
    }

    #[test]
    fn exporting_a_disabled_fps_cap_does_not_enable_it_on_import() {
        let directory = tempfile::tempdir().unwrap();
        let paths = crate::services::paths::AppPaths {
            data: directory.path().to_path_buf(),
            roblox_logs: directory.path().join("logs"),
            legacy_configs: vec![],
            isolated: true,
        };
        let mut store = ConfigStore::open(paths).unwrap();
        store
            .write(
                "robloxSettings",
                json!({"framerateCapEnabled":false,"framerateCapValue":60}),
            )
            .unwrap();
        let exported = export(&store).unwrap();
        store
            .write("robloxSettings", json!({"framerateCapEnabled":true}))
            .unwrap();
        apply(&mut store, parse(&exported).unwrap().settings).unwrap();
        assert_eq!(
            store.read("robloxSettings").unwrap()["framerateCapEnabled"],
            false
        );
    }
}
