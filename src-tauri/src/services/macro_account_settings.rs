//! Account-owned movement calibration is independent of transferable profiles.
//! These settings describe commanded input; they do not measure live movement.
use super::{macro_bss::BssProfile, macro_motion::MovementCalibration, macro_routes::MoveMethod};
use crate::error::{AppError, Result};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::BTreeMap;

const KIND: &str = "bssAccountSettings";
const MAX_SETTINGS_BYTES: usize = 256 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AccountSettings {
    pub move_speed: f64,
    pub key_delay_ms: u32,
    pub sprinkler_slot: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub navigation: Option<NavigationSettings>,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NavigationSettings {
    pub enabled: bool,
    pub preferred_hive_slot: u8,
    pub bee_count: u8,
    pub max_resets: u8,
    #[serde(default = "default_move_method")]
    pub move_method: MoveMethod,
    #[serde(default)]
    pub fast_pine_return: bool,
    #[serde(default)]
    pub claim_method: ClaimMethod,
}
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ClaimMethod {
    #[default]
    PreferredFirst,
    FirstAvailable,
}
fn default_move_method() -> MoveMethod {
    MoveMethod::Walk
}
impl NavigationSettings {
    pub fn validate(&self) -> Result<()> {
        if !(1..=6).contains(&self.preferred_hive_slot)
            || !(1..=50).contains(&self.bee_count)
            || !(1..=5).contains(&self.max_resets)
        {
            return Err(AppError::InvalidInput(
                "Navigation needs hive slot 1–6, bee count 1–50 and 1–5 recovery attempts".into(),
            ));
        }
        Ok(())
    }
}

impl AccountSettings {
    pub fn validate(&self) -> Result<()> {
        if let Some(navigation) = self.navigation {
            navigation.validate()?;
        }
        if !self.move_speed.is_finite()
            || !(1.0..=200.0).contains(&self.move_speed)
            || self.key_delay_ms > 500
            || self
                .sprinkler_slot
                .is_some_and(|slot| !(1..=9).contains(&slot))
        {
            return Err(AppError::InvalidInput(
                "Bee Swarm setup needs move speed 1–200, key delay 0–500 ms, and a sprinkler slot 1–9 or none".into(),
            ));
        }
        Ok(())
    }

    pub fn parse(value: Value) -> Result<Self> {
        let settings: Self = serde_json::from_value(value).map_err(|_| {
            AppError::InvalidInput("Enter valid Bee Swarm account setup settings".into())
        })?;
        settings.validate()?;
        Ok(settings)
    }

    fn movement(
        &self,
        current: Option<MovementCalibration>,
        move_ms: u32,
        pattern: &str,
    ) -> Result<MovementCalibration> {
        let leg_studs = match current {
            Some(movement) => movement.leg_studs,
            // Lua supplies its own distances, and stationary gathering has
            // no walking legs. Their old raw timing was never consumed.
            None if matches!(pattern, "script" | "stationary") => {
                MovementCalibration::default().leg_studs
            }
            None => {
                let distance = f64::from(move_ms) * self.move_speed / 1000.0;
                if !(0.25..=200.0).contains(&distance) {
                    return Err(AppError::InvalidInput(
                        "Legacy movement is outside the supported distance range. Set Distance (0.25–200 studs) and save the profile before finishing Bee Swarm setup.".into(),
                    ));
                }
                distance
            }
        };
        let movement = MovementCalibration {
            speed_studs_per_second: self.move_speed,
            key_delay_ms: self.key_delay_ms,
            leg_studs,
        };
        movement.validate()?;
        Ok(movement)
    }

    /// Keep field geometry while overriding account-dependent input settings.
    /// Legacy timing is converted once into commanded distance, never guessed
    /// to be a measured location or a built-in hive/field route.
    pub fn apply(&self, profile: &mut BssProfile) -> Result<()> {
        self.validate()?;
        let field_movements: Vec<_> = profile
            .field_rotation
            .iter()
            .map(|field| self.movement(field.movement, field.move_ms, &field.pattern))
            .collect::<Result<_>>()?;
        let default_movements: Vec<_> = profile
            .field_defaults
            .iter()
            .map(|field| self.movement(field.movement, field.move_ms, &field.pattern))
            .collect::<Result<_>>()?;
        // Rotation owns the actual settings; its outer profile is only a
        // legacy editor mirror and may contain invalid, unused calibration.
        let root_movement = match field_movements.first() {
            Some(first) => *first,
            None => self.movement(profile.movement, profile.move_ms, &profile.pattern)?,
        };
        profile.movement = Some(root_movement);
        profile.automatic_navigation = self.navigation.is_some_and(|settings| settings.enabled);
        profile.sprinkler_slot = self.sprinkler_slot;
        for (field, movement) in profile
            .field_rotation
            .iter_mut()
            .chain(&mut profile.field_defaults)
            .zip(field_movements.into_iter().chain(default_movements))
        {
            field.movement = Some(movement);
            field.sprinkler_slot = self.sprinkler_slot;
        }
        Ok(())
    }
}

fn validate_account(account_id: &str) -> Result<()> {
    if account_id.is_empty()
        || account_id != account_id.trim()
        || account_id.len() > 128
        || account_id.chars().any(char::is_control)
    {
        return Err(AppError::InvalidInput(
            "Choose an account in Accounts first".into(),
        ));
    }
    Ok(())
}

fn record_id(account_id: &str) -> String {
    format!("bss-account-settings:{account_id}")
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Stored {
    kind: String,
    id: String,
    account_id: String,
    settings: AccountSettings,
}

fn check_budget(records: &[Value]) -> Result<()> {
    let selected: Vec<_> = records
        .iter()
        .filter(|record| record["kind"] == KIND)
        .collect();
    if serde_json::to_vec(&selected)?.len() > MAX_SETTINGS_BYTES {
        return Err(AppError::RecoveryRequired(
            "Bee Swarm account setup exceeds its storage limit".into(),
        ));
    }
    Ok(())
}

pub fn all(records: &[Value]) -> Result<BTreeMap<String, AccountSettings>> {
    check_budget(records)?;
    let mut result = BTreeMap::new();
    for record in records.iter().filter(|record| record["kind"] == KIND) {
        let stored: Stored = serde_json::from_value(record.clone()).map_err(|_| {
            AppError::RecoveryRequired("A saved Bee Swarm account setup is invalid".into())
        })?;
        if stored.kind != KIND
            || validate_account(&stored.account_id).is_err()
            || stored.id != record_id(&stored.account_id)
            || stored.settings.validate().is_err()
            || result.insert(stored.account_id, stored.settings).is_some()
        {
            return Err(AppError::RecoveryRequired(
                "Saved Bee Swarm account setups conflict or are invalid".into(),
            ));
        }
    }
    Ok(result)
}

pub fn get(records: &[Value], account_id: &str) -> Result<Option<AccountSettings>> {
    validate_account(account_id)?;
    let id = record_id(account_id);
    let selected: Vec<_> = records
        .iter()
        .filter(|record| {
            record["kind"] == KIND && (record["accountId"] == account_id || record["id"] == id)
        })
        .cloned()
        .collect();
    Ok(all(&selected)?.get(account_id).copied())
}

/// Keep unrelated damaged setups visible for repair without hiding the healthy
/// accounts or authorizing input from an ambiguous account identity.
pub fn available(records: &[Value]) -> (BTreeMap<String, AccountSettings>, Vec<Value>) {
    let mut groups: BTreeMap<String, Vec<Value>> = BTreeMap::new();
    let mut issues = Vec::new();
    for record in records.iter().filter(|record| record["kind"] == KIND) {
        let account = record["accountId"]
            .as_str()
            .filter(|id| validate_account(id).is_ok());
        let tagged = record["id"]
            .as_str()
            .and_then(|id| id.strip_prefix("bss-account-settings:"))
            .filter(|id| validate_account(id).is_ok());
        if account.is_none() && tagged.is_none() {
            issues.push(json!({"id":format!("account-setup-record:{}", issues.len()),"kind":"accountSetupRecord",
                "name":"Unassigned game setup","error":"A saved game setup has no valid account identity. The original record was preserved."}));
        }
        for id in account
            .into_iter()
            .chain(tagged.filter(|tag| Some(*tag) != account))
        {
            groups.entry(id.into()).or_default().push(record.clone());
        }
    }
    let mut settings = BTreeMap::new();
    for (account, group) in groups {
        match all(&group) {
            Ok(values) => settings.extend(values),
            Err(error) => issues.push(json!({"id":record_id(&account),"kind":"accountSetup",
                "accountId":account,"name":"Game setup","error":error.to_string()})),
        }
    }
    (settings, issues)
}

pub fn normalize(records: &[Value], account_id: &str, profile: &mut BssProfile) -> Result<bool> {
    match get(records, account_id)? {
        Some(settings) => {
            settings.apply(profile)?;
            Ok(true)
        }
        None => Ok(false),
    }
}

fn migrate_legacy_field(field: &mut Value, settings: AccountSettings) -> Result<()> {
    let object = field.as_object_mut().ok_or_else(|| {
        AppError::RecoveryRequired("A saved Bee Swarm field has invalid settings".into())
    })?;
    if object.get("movement").is_none_or(Value::is_null) {
        let move_ms = match object.get("moveMs") {
            Some(value) => value
                .as_u64()
                .and_then(|value| u32::try_from(value).ok())
                .ok_or_else(|| {
                    AppError::RecoveryRequired(
                        "A saved Bee Swarm field has invalid legacy movement".into(),
                    )
                })?,
            None => BssProfile::default().move_ms,
        };
        let pattern = object
            .get("pattern")
            .and_then(Value::as_str)
            .unwrap_or("rectangle");
        let movement = settings.movement(None, move_ms, pattern)?;
        object.insert("movement".into(), json!(movement));
    }
    Ok(())
}

/// Materialize geometry once, without reserializing profiles or checking route
/// completeness. Opaque/future JSON fields and all existing calibration stay
/// intact. The surrounding settings transaction owns the only disk commit.
fn migrate_legacy_profile(profile: &mut Value, settings: AccountSettings) -> Result<()> {
    let rotation = match profile.get_mut("fieldRotation") {
        Some(Value::Array(fields)) => {
            for field in fields.iter_mut() {
                migrate_legacy_field(field, settings)?;
            }
            !fields.is_empty()
        }
        None => false,
        Some(_) => {
            return Err(AppError::RecoveryRequired(
                "Saved Bee Swarm field rotation is invalid".into(),
            ));
        }
    };
    if !rotation {
        migrate_legacy_field(profile, settings)?;
    }
    match profile.get_mut("fieldDefaults") {
        Some(Value::Array(fields)) => {
            for field in fields {
                migrate_legacy_field(field, settings)?;
            }
        }
        None => {}
        Some(_) => {
            return Err(AppError::RecoveryRequired(
                "Saved Bee Swarm field defaults are invalid".into(),
            ));
        }
    }
    Ok(())
}

pub fn save(records: &[Value], account_id: &str, settings: AccountSettings) -> Result<Vec<Value>> {
    validate_account(account_id)?;
    settings.validate()?;
    let previous = match get(records, account_id) {
        Ok(previous) => previous.unwrap_or(settings),
        Err(_) => {
            // Explicitly saving valid setup can repair broken metadata, but it
            // must not guess an old speed to reinterpret legacy timed fields.
            for record in records.iter().filter(|record| {
                record["accountId"] == account_id
                    && matches!(record["kind"].as_str(), Some("bssProfile" | "bssPreset"))
            }) {
                let mut probe = record["profile"].clone();
                migrate_legacy_profile(&mut probe, settings)?;
                if probe != record["profile"] {
                    return Err(AppError::RecoveryRequired("Repair this account's legacy field calibration before replacing its damaged game setup".into()));
                }
            }
            settings
        }
    };
    let mut next: Vec<_> = records
        .iter()
        .filter(|record| !(record["kind"] == KIND && record["accountId"] == account_id))
        .cloned()
        .collect();
    for record in &mut next {
        if record["accountId"] == account_id
            && matches!(record["kind"].as_str(), Some("bssProfile" | "bssPreset"))
        {
            let context = if record["kind"] == "bssPreset" {
                record["name"]
                    .as_str()
                    .filter(|name| {
                        !name.is_empty()
                            && name.chars().count() <= 64
                            && !name.chars().any(char::is_control)
                    })
                    .map_or_else(
                        || "Saved preset".to_owned(),
                        |name| format!("Preset {name}"),
                    )
            } else {
                "Account profile".into()
            };
            migrate_legacy_profile(&mut record["profile"], previous).map_err(
                |error| match error {
                    AppError::InvalidInput(message) => AppError::InvalidInput(format!(
                        "{context}: {message} Update this profile or preset first."
                    )),
                    other => other,
                },
            )?;
        }
    }
    next.push(
        json!({"kind":KIND,"id":record_id(account_id),"accountId":account_id,"settings":settings}),
    );
    get(&next, account_id)?;
    check_budget(&next)?;
    super::macro_presets::check_budget(&next)?;
    Ok(next)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn damaged_other_account_does_not_hide_or_block_healthy_calibration() {
        let damaged = json!({"kind":KIND,"id":record_id("damaged"),"accountId":"damaged",
            "settings":{"moveSpeed":0,"keyDelayMs":50,"sprinklerSlot":null}});
        let mut records = save(&[], "healthy", settings()).unwrap();
        records.push(damaged.clone());
        assert_eq!(get(&records, "healthy").unwrap(), Some(settings()));
        assert!(get(&records, "damaged").is_err());
        let (visible, issues) = available(&records);
        assert_eq!(visible.len(), 1);
        assert_eq!(visible["healthy"], settings());
        assert_eq!(issues[0]["accountId"], "damaged");
        let next = save(&records, "healthy", settings()).unwrap();
        assert!(next.contains(&damaged));
        assert!(all(&next).is_err());
    }

    #[test]
    fn explicit_setup_repair_preserves_geometry_and_refuses_legacy_guessing() {
        let damaged = json!({"kind":KIND,"id":record_id("a"),"accountId":"a","settings":{}});
        let profile = json!({"kind":"bssProfile","accountId":"a","profile":{
            "moveMs":500,"pattern":"rectangle","movement":{
                "speedStudsPerSecond":32,"keyDelayMs":50,"legStuds":16}}});
        let fixed = save(&[damaged.clone(), profile.clone()], "a", settings()).unwrap();
        assert!(fixed.contains(&profile));
        assert_eq!(get(&fixed, "a").unwrap(), Some(settings()));
        let mut legacy = profile;
        legacy["profile"]
            .as_object_mut()
            .unwrap()
            .remove("movement");
        let records = vec![damaged, legacy];
        let unchanged = records.clone();
        assert!(save(&records, "a", settings()).is_err());
        assert_eq!(records, unchanged);
    }
    #[test]
    fn old_navigation_defaults_to_walk_and_account_travel_choices_round_trip() {
        let legacy = json!({
            "moveSpeed":24, "keyDelayMs":50, "sprinklerSlot":null,
            "navigation":{"enabled":true,"preferredHiveSlot":3,"beeCount":35,"maxResets":5}
        });
        let mut configured = AccountSettings::parse(legacy.clone()).unwrap();
        let navigation = configured.navigation.as_mut().unwrap();
        assert_eq!(navigation.move_method, MoveMethod::Walk);
        assert!(!navigation.fast_pine_return);
        navigation.move_method = MoveMethod::Cannon;
        navigation.fast_pine_return = true;
        let records = save(&[], "account", configured).unwrap();
        assert_eq!(get(&records, "account").unwrap(), Some(configured));
        let mut imported = BssProfile::default();
        normalize(&records, "account", &mut imported).unwrap();
        assert_eq!(get(&records, "account").unwrap(), Some(configured));
        assert!(json!(imported).get("moveMethod").is_none());
        assert!(json!(imported).get("fastPineReturn").is_none());
        for invalid in [json!("teleport"), json!("Cannon"), Value::Null, json!(1)] {
            let mut value = legacy.clone();
            value["navigation"]["moveMethod"] = invalid;
            assert!(AccountSettings::parse(value).is_err());
        }
        for invalid in [json!("true"), Value::Null, json!(1)] {
            let mut value = legacy.clone();
            value["navigation"]["fastPineReturn"] = invalid;
            assert!(AccountSettings::parse(value).is_err());
        }
    }
    use crate::services::macro_bss::GatherField;

    fn settings() -> AccountSettings {
        AccountSettings {
            move_speed: 24.0,
            key_delay_ms: 60,
            sprinkler_slot: Some(3),
            navigation: None,
        }
    }

    #[test]
    fn setup_rejects_nonfinite_out_of_range_and_unrelated_fields() {
        for speed in [f64::NAN, f64::INFINITY, 0.0, 201.0] {
            assert!(
                AccountSettings {
                    move_speed: speed,
                    ..settings()
                }
                .validate()
                .is_err()
            );
        }
        assert!(
            AccountSettings {
                key_delay_ms: 501,
                ..settings()
            }
            .validate()
            .is_err()
        );
        for slot in [0, 10] {
            assert!(
                AccountSettings {
                    sprinkler_slot: Some(slot),
                    ..settings()
                }
                .validate()
                .is_err()
            );
        }
        assert!(
            AccountSettings::parse(json!({"moveSpeed":24,"keyDelayMs":50,"accountId":"other"}))
                .is_err()
        );
        assert!(AccountSettings::parse(json!({"keyDelayMs":50})).is_err());
        assert!(AccountSettings::parse(json!({"moveSpeed":24,"keyDelayMs":-1})).is_err());
        assert!(
            AccountSettings::parse(json!({"moveSpeed":24,"keyDelayMs":50,"sprinklerSlot":null}))
                .is_ok()
        );
    }

    #[test]
    fn account_navigation_controls_global_route_mode_without_requiring_recordings() {
        let configured = AccountSettings {
            navigation: Some(NavigationSettings {
                enabled: true,
                preferred_hive_slot: 3,
                bee_count: 35,
                max_resets: 5,
                move_method: MoveMethod::Walk,
                fast_pine_return: false,
                claim_method: ClaimMethod::PreferredFirst,
            }),
            ..settings()
        };
        let mut profile = BssProfile {
            loops: 0,
            convert_seconds: 30,
            ..BssProfile::default()
        };
        profile.field_rotation = vec![
            GatherField::from_profile(&profile, "first".into()),
            GatherField::from_profile(&profile, "second".into()),
        ];
        configured.apply(&mut profile).unwrap();
        assert!(profile.automatic_navigation);
        profile.validate().unwrap();
        settings().apply(&mut profile).unwrap();
        assert!(!profile.automatic_navigation);
        assert!(profile.validate().is_err());
        for invalid in [
            NavigationSettings {
                preferred_hive_slot: 0,
                ..configured.navigation.unwrap()
            },
            NavigationSettings {
                bee_count: 0,
                ..configured.navigation.unwrap()
            },
            NavigationSettings {
                max_resets: 6,
                ..configured.navigation.unwrap()
            },
        ] {
            assert!(invalid.validate().is_err());
        }
    }

    #[test]
    fn account_setups_remain_separate_from_profiles_and_other_accounts() {
        let profile =
            json!({"kind":"bssProfile","accountId":"one","profile":BssProfile::default()});
        let records = save(std::slice::from_ref(&profile), "one", settings()).unwrap();
        let records = save(
            &records,
            "two",
            AccountSettings {
                move_speed: 40.0,
                ..settings()
            },
        )
        .unwrap();
        assert_eq!(get(&records, "one").unwrap(), Some(settings()));
        assert_eq!(get(&records, "two").unwrap().unwrap().move_speed, 40.0);
        assert!(get(&records, "three").unwrap().is_none());
        let mut migrated = records[0].clone();
        assert_eq!(migrated["profile"]["movement"]["legStuds"], json!(16.8));
        migrated["profile"]["movement"] = Value::Null;
        assert_eq!(migrated, profile);
        let next = save(
            &records,
            "one",
            AccountSettings {
                move_speed: 30.0,
                ..settings()
            },
        )
        .unwrap();
        assert_eq!(next.len(), records.len());
        assert_eq!(get(&next, "two").unwrap(), get(&records, "two").unwrap());
        for invalid in ["", " leading", "trailing ", "bad\nowner"] {
            assert!(save(&records, invalid, settings()).is_err());
        }
    }

    #[test]
    fn conflicting_malformed_and_owner_mismatched_records_fail_closed() {
        let records = save(&[], "one", settings()).unwrap();
        assert!(all(&[records[0].clone(), records[0].clone()]).is_err());
        let mut malformed = records[0].clone();
        malformed["settings"]["moveSpeed"] = json!(0);
        assert!(all(&[malformed]).is_err());
        let mut owner = records[0].clone();
        owner["accountId"] = json!("two");
        assert!(all(&[owner]).is_err());
        let mut extra = records[0].clone();
        extra["unexpected"] = json!(true);
        assert!(all(&[extra]).is_err());
        let over_budget:Vec<_>=(0..2000).map(|id|json!({"kind":KIND,"id":record_id(&format!("account-{id}")),"accountId":format!("account-{id}"),"settings":settings()})).collect();
        assert!(all(&over_budget).is_err());
    }

    #[test]
    fn applying_setup_preserves_field_geometry_and_normalizes_every_card_and_default() {
        let mut profile = BssProfile {
            move_ms: 500,
            ..BssProfile::default()
        };
        let mut card = GatherField::from_profile(&profile, "first".into());
        card.movement = Some(MovementCalibration {
            speed_studs_per_second: 100.0,
            key_delay_ms: 0,
            leg_studs: 7.5,
        });
        card.sprinkler_slot = Some(9);
        profile.field_rotation = vec![
            card.clone(),
            GatherField::from_profile(&profile, "second".into()),
        ];
        profile.field_defaults = vec![card];
        settings().apply(&mut profile).unwrap();
        assert_eq!(profile.movement.unwrap().leg_studs, 7.5);
        assert_eq!(profile.field_rotation[0].movement.unwrap().leg_studs, 7.5);
        assert_eq!(profile.field_rotation[1].movement.unwrap().leg_studs, 12.0);
        for field in profile.field_rotation.iter().chain(&profile.field_defaults) {
            let movement = field.movement.unwrap();
            assert_eq!(movement.speed_studs_per_second, 24.0);
            assert_eq!(movement.key_delay_ms, 60);
            assert_eq!(field.sprinkler_slot, Some(3));
        }
        let old_distance = profile.movement.unwrap().leg_studs;
        AccountSettings {
            move_speed: 48.0,
            ..settings()
        }
        .apply(&mut profile)
        .unwrap();
        assert_eq!(profile.movement.unwrap().leg_studs, old_distance);
        assert_eq!(profile.field_rotation[0].movement.unwrap().leg_studs, 7.5);
    }

    #[test]
    fn imports_keep_target_account_calibration_and_do_not_create_setup_implicitly() {
        let records = save(&[], "target", settings()).unwrap();
        let mut incoming = BssProfile {
            movement: Some(MovementCalibration {
                speed_studs_per_second: 90.0,
                key_delay_ms: 1,
                leg_studs: 9.0,
            }),
            sprinkler_slot: Some(8),
            ..BssProfile::default()
        };
        assert!(normalize(&records, "target", &mut incoming).unwrap());
        assert_eq!(incoming.movement.unwrap().speed_studs_per_second, 24.0);
        assert_eq!(incoming.movement.unwrap().leg_studs, 9.0);
        assert_eq!(incoming.sprinkler_slot, Some(3));
        let mut legacy = BssProfile::default();
        assert!(!normalize(&records, "other", &mut legacy).unwrap());
        assert!(legacy.movement.is_none());
        legacy.movement = Some(MovementCalibration {
            leg_studs: f64::NAN,
            ..MovementCalibration::default()
        });
        assert!(normalize(&records, "target", &mut legacy).is_err());
    }

    #[test]
    fn setup_materializes_legacy_geometry_once_for_owned_profiles_and_presets() {
        let profile = json!({"kind":"bssProfile","accountId":"one","extraRecord":{"keep":true},"profile":{"field":"Pine Tree","moveMs":700,"movement":null,"future":{"keep":[1,2]},"fieldRotation":[{"id":"a","moveMs":500},{"id":"b","moveMs":1000}],"fieldDefaults":[{"id":"d","moveMs":250}]}});
        let preset = json!({"kind":"bssPreset","id":"preset","name":"Old","accountId":"one","updatedAt":0,"futureRecord":"keep","profile":{"moveMs":700,"futureProfile":"keep"}});
        let foreign = json!({"kind":"bssProfile","accountId":"two","profile":{"moveMs":700}});
        let original = vec![profile, preset, foreign.clone()];
        let first = save(&original, "one", settings()).unwrap();
        assert_eq!(first[0]["profile"]["movement"], Value::Null);
        assert_eq!(
            first[0]["profile"]["fieldRotation"][0]["movement"]["legStuds"],
            json!(12.0)
        );
        assert_eq!(
            first[0]["profile"]["fieldRotation"][1]["movement"]["legStuds"],
            json!(24.0)
        );
        assert_eq!(
            first[0]["profile"]["fieldDefaults"][0]["movement"]["legStuds"],
            json!(6.0)
        );
        assert_eq!(first[1]["profile"]["movement"]["legStuds"], json!(16.8));
        assert_eq!(first[2], foreign);
        let second = save(
            &first,
            "one",
            AccountSettings {
                move_speed: 48.0,
                ..settings()
            },
        )
        .unwrap();
        assert_eq!(second[0], first[0]);
        assert_eq!(second[1], first[1]);
        let mut restored = first[..3].to_vec();
        for field in restored[0]["profile"]["fieldRotation"]
            .as_array_mut()
            .unwrap()
        {
            field.as_object_mut().unwrap().remove("movement");
        }
        for field in restored[0]["profile"]["fieldDefaults"]
            .as_array_mut()
            .unwrap()
        {
            field.as_object_mut().unwrap().remove("movement");
        }
        restored[1]["profile"]
            .as_object_mut()
            .unwrap()
            .remove("movement");
        assert_eq!(restored, original);
    }

    #[test]
    fn existing_setup_is_the_basis_when_migrating_legacy_geometry_during_an_edit() {
        let mut original = save(&[], "one", settings()).unwrap();
        original.push(json!({"kind":"bssProfile","accountId":"one","profile":{"moveMs":700}}));
        let changed = save(
            &original,
            "one",
            AccountSettings {
                move_speed: 48.0,
                ..settings()
            },
        )
        .unwrap();
        let profile = changed.iter().find(|r| r["kind"] == "bssProfile").unwrap();
        assert_eq!(profile["profile"]["movement"]["legStuds"], json!(16.8));
        assert_eq!(get(&changed, "one").unwrap().unwrap().move_speed, 48.0);
        let mut effective: BssProfile = serde_json::from_value(profile["profile"].clone()).unwrap();
        normalize(&changed, "one", &mut effective).unwrap();
        assert_eq!(effective.movement.unwrap().leg_studs, 16.8);
        assert_eq!(effective.movement.unwrap().leg_duration_ms().unwrap(), 350);
    }

    #[test]
    fn legacy_distance_outside_supported_bounds_is_rejected_without_clamping_or_mutation() {
        for (speed, timing) in [(1.0, 50), (200.0, 10_000)] {
            let original =
                vec![json!({"kind":"bssProfile","accountId":"one","profile":{"moveMs":timing}})];
            let snapshot = original.clone();
            let error = save(
                &original,
                "one",
                AccountSettings {
                    move_speed: speed,
                    ..settings()
                },
            )
            .unwrap_err()
            .to_string();
            assert!(error.contains("Set Distance"));
            assert_eq!(original, snapshot);
            assert!(get(&original, "one").unwrap().is_none());
        }
        for (speed, timing, distance) in [(5.0, 50, 0.25), (200.0, 1000, 200.0)] {
            let original =
                vec![json!({"kind":"bssProfile","accountId":"one","profile":{"moveMs":timing}})];
            let migrated = save(
                &original,
                "one",
                AccountSettings {
                    move_speed: speed,
                    ..settings()
                },
            )
            .unwrap();
            assert_eq!(
                migrated[0]["profile"]["movement"]["legStuds"],
                json!(distance)
            );
        }
    }

    #[test]
    fn script_and_stationary_setup_do_not_convert_unused_legacy_timing() {
        for pattern in ["script", "stationary"] {
            let original = vec![
                json!({"kind":"bssProfile","accountId":"one","profile":{"pattern":pattern,"moveMs":10000}}),
            ];
            let configured = AccountSettings {
                move_speed: 200.0,
                ..settings()
            };
            let migrated = save(&original, "one", configured).unwrap();
            assert_eq!(migrated[0]["profile"]["movement"]["legStuds"], json!(8.0));
            let mut profile = BssProfile {
                pattern: pattern.into(),
                move_ms: 10000,
                ..BssProfile::default()
            };
            configured.apply(&mut profile).unwrap();
            assert_eq!(profile.movement.unwrap().leg_studs, 8.0);
        }
    }

    #[test]
    fn rotation_normalization_ignores_stale_unused_root_movement() {
        let mut profile = BssProfile {
            movement: Some(MovementCalibration {
                leg_studs: 0.0,
                ..MovementCalibration::default()
            }),
            move_ms: u32::MAX,
            ..BssProfile::default()
        };
        let field = GatherField::from_profile(
            &BssProfile {
                movement: Some(MovementCalibration {
                    leg_studs: 8.0,
                    ..MovementCalibration::default()
                }),
                ..BssProfile::default()
            },
            "actual".into(),
        );
        profile.field_rotation = vec![field];
        profile.validate().unwrap();
        settings().apply(&mut profile).unwrap();
        assert_eq!(profile.movement.unwrap().leg_studs, 8.0);
        assert_eq!(profile.field_rotation[0].movement.unwrap().leg_studs, 8.0);
        profile.validate().unwrap();
    }

    #[test]
    fn materializing_preset_geometry_respects_the_existing_aggregate_budget() {
        let mut preset = json!({"kind":"bssPreset","id":"preset","name":"Near limit","accountId":"one","updatedAt":0,"profile":{"moveMs":700,"future":""}});
        let baseline = serde_json::to_vec(&vec![preset.clone()]).unwrap().len();
        preset["profile"]["future"] =
            json!("x".repeat(super::super::macro_presets::MAX_PRESET_BYTES - baseline - 10));
        let records = vec![preset];
        super::super::macro_presets::check_budget(&records).unwrap();
        let error = save(&records, "one", settings()).unwrap_err().to_string();
        assert!(error.contains("8 MiB"));
        assert!(records[0]["profile"].get("movement").is_none());
    }
}
