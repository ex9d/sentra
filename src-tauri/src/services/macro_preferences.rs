//! Global Macro preferences, persisted with the encrypted macro records.
//! Runtime values are read at preparation/run start rather than mutating an
//! active input sequence or its existing monotonic deadline.
use crate::error::{AppError, Result};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

const KIND: &str = "preferences";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct MacroPreferences {
    pub start_delay_seconds: u8,
    pub load_timeout_seconds: u16,
    pub detection_fps: u8,
}
impl Default for MacroPreferences {
    fn default() -> Self {
        Self {
            start_delay_seconds: 3,
            load_timeout_seconds: 120,
            detection_fps: 4,
        }
    }
}
impl MacroPreferences {
    pub fn validate(&self) -> Result<()> {
        if self.start_delay_seconds > 10
            || !(30..=120).contains(&self.load_timeout_seconds)
            || ![1, 2, 4].contains(&self.detection_fps)
        {
            return Err(AppError::InvalidInput(
                "Use start delay 0–10 seconds, load timeout 30–120 seconds and detection rate 1, 2 or 4 FPS".into(),
            ));
        }
        Ok(())
    }
    pub fn parse(value: Value) -> Result<Self> {
        let preferences: Self = serde_json::from_value(value)
            .map_err(|_| AppError::InvalidInput("Enter valid Macro preferences".into()))?;
        preferences.validate()?;
        Ok(preferences)
    }
    pub fn observation_interval_ms(self) -> u64 {
        1000 / u64::from(self.detection_fps)
    }
}

pub fn get(records: &[Value]) -> Result<MacroPreferences> {
    let mut matching = records.iter().filter(|record| record["kind"] == KIND);
    let Some(record) = matching.next() else {
        return Ok(MacroPreferences::default());
    };
    if matching.next().is_some() {
        return Err(AppError::InvalidInput(
            "Multiple Macro preference records were found. Save Macro preferences again.".into(),
        ));
    }
    MacroPreferences::parse(record.get("preferences").cloned().ok_or_else(|| {
        AppError::InvalidInput("Macro preferences are incomplete. Save them again.".into())
    })?)
}

pub fn save(records: &[Value], preferences: MacroPreferences) -> Result<Vec<Value>> {
    preferences.validate()?;
    let mut next = records.to_vec();
    next.retain(|record| record["kind"] != KIND);
    next.push(json!({"kind":KIND,"id":"macro-preferences","preferences":preferences}));
    Ok(next)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_bounds_and_replacement_preserve_other_macro_records() {
        let defaults = get(&[]).unwrap();
        assert_eq!(defaults.start_delay_seconds, 3);
        assert_eq!(defaults.load_timeout_seconds, 120);
        assert_eq!(defaults.observation_interval_ms(), 250);
        for value in [
            json!({"startDelaySeconds":11}),
            json!({"loadTimeoutSeconds":29}),
            json!({"loadTimeoutSeconds":121}),
            json!({"detectionFps":0}),
            json!({"detectionFps":3}),
        ] {
            assert!(MacroPreferences::parse(value).is_err());
        }
        let configured = MacroPreferences::parse(json!({
            "startDelaySeconds":0, "loadTimeoutSeconds":45, "detectionFps":2
        }))
        .unwrap();
        let other = json!({"kind":"bssAccountSettings","accountId":"a","settings":{}});
        let records = save(std::slice::from_ref(&other), configured).unwrap();
        assert_eq!(get(&records).unwrap(), configured);
        assert_eq!(get(&records).unwrap().observation_interval_ms(), 500);
        let replaced = save(&records, defaults).unwrap();
        assert_eq!(replaced.len(), 2);
        assert_eq!(replaced[0], other);
        assert_eq!(get(&replaced).unwrap(), defaults);
    }
}
