//! Independent, account-local named BSS configurations. Loading produces an
//! editor draft; it never changes the active profile or starts native input.
//! These records are stored in the existing encrypted `macros` collection.
use super::{
    macro_account_settings,
    macro_bss::{self, BssProfile},
    macros::Template,
};
use crate::error::{AppError, Result};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};

pub const MAX_PRESETS_PER_ACCOUNT: usize = 12;
pub const MAX_PRESET_BYTES: usize = 8 * 1024 * 1024;
const MAX_TIMESTAMP: i64 = 8_640_000_000_000_000;

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Selection {
    pub id: Option<String>,
    pub name: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Metadata {
    pub id: String,
    pub name: String,
    /// Milliseconds since the Unix epoch.
    pub updated_at: i64,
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

fn name(value: &str) -> Result<String> {
    let value = value.trim();
    if value.is_empty() || value.chars().count() > 64 || value.chars().any(char::is_control) {
        return Err(AppError::InvalidInput(
            "Give the Macro preset a name of 1 to 64 characters".into(),
        ));
    }
    Ok(value.into())
}

fn selected_id(selection: &Selection) -> Result<&str> {
    selection
        .id
        .as_deref()
        .filter(|id| !id.is_empty() && id.len() <= 128 && !id.chars().any(char::is_control))
        .ok_or_else(|| AppError::InvalidInput("Choose a saved Macro preset".into()))
}

fn owned_index(records: &[Value], account_id: &str, id: &str) -> Result<usize> {
    validate_account(account_id)?;
    let mut matches = records
        .iter()
        .enumerate()
        .filter(|(_, record)| record["kind"] == "bssPreset" && record["id"] == id);
    let (index, record) = matches
        .next()
        .ok_or_else(|| AppError::InvalidInput("The saved Macro preset was not found".into()))?;
    if matches.next().is_some() {
        return Err(AppError::RecoveryRequired(
            "Saved Macro preset IDs conflict. Restore a valid configuration backup.".into(),
        ));
    }
    if record["accountId"] != account_id {
        return Err(AppError::PermissionDenied(
            "This Macro preset belongs to another account".into(),
        ));
    }
    Ok(index)
}

fn metadata(record: &Value) -> Result<Metadata> {
    let value: Metadata = serde_json::from_value(record.clone()).map_err(|_| {
        AppError::RecoveryRequired("A saved Macro preset has invalid metadata".into())
    })?;
    if value.id.is_empty()
        || value.id.len() > 128
        || name(&value.name)? != value.name
        || !(0..=MAX_TIMESTAMP).contains(&value.updated_at)
    {
        return Err(AppError::RecoveryRequired(
            "A saved Macro preset has invalid metadata".into(),
        ));
    }
    Ok(value)
}

fn unique_name(
    records: &[Value],
    account_id: &str,
    id: Option<&str>,
    candidate: &str,
) -> Result<()> {
    if records.iter().any(|record| {
        record["kind"] == "bssPreset"
            && record["accountId"] == account_id
            && id.is_none_or(|id| record["id"] != id)
            && record["name"]
                .as_str()
                .is_some_and(|existing| existing.trim().to_lowercase() == candidate.to_lowercase())
    }) {
        return Err(AppError::InvalidInput(
            "A Macro preset with this name already exists for this account".into(),
        ));
    }
    Ok(())
}

pub(crate) fn check_budget(records: &[Value]) -> Result<()> {
    let presets: Vec<_> = records
        .iter()
        .filter(|record| record["kind"] == "bssPreset")
        .collect();
    if serde_json::to_vec(&presets)?.len() > MAX_PRESET_BYTES {
        return Err(AppError::InvalidInput("Saved Macro presets together must fit within 8 MiB. Delete an unused preset or reduce embedded Lua patterns.".into()));
    }
    Ok(())
}

/// Preflight every stored reference, including dormant field defaults and
/// disabled jobs. Ordinary travel routes keep the existing unassigned-route
/// allowance; planter and collection routines require exact account ownership.
pub fn validate_profile_references(
    profile: &BssProfile,
    account_id: &str,
    records: &[Value],
) -> Result<()> {
    validate_profile_references_inner(profile, account_id, records, false)
}
fn validate_profile_references_inner(
    profile: &BssProfile,
    account_id: &str,
    records: &[Value],
    editing: bool,
) -> Result<()> {
    validate_account(account_id)?;
    if editing {
        profile.validate_for_editing()?;
    } else {
        profile.validate()?;
    }
    let mut routes = HashSet::new();
    let mut images = HashSet::new();
    // With rotation cards, the outer fields are a legacy editor mirror and
    // may be stale. The actual cards below own their travel/image references.
    if profile.field_rotation.is_empty() {
        routes.extend(
            [
                profile.route_program_id.as_deref(),
                profile.return_program_id.as_deref(),
            ]
            .into_iter()
            .flatten(),
        );
        images.extend(profile.backpack_template_id);
    }
    for card in profile.field_rotation.iter().chain(&profile.field_defaults) {
        routes.extend(
            [
                card.route_program_id.as_deref(),
                card.return_program_id.as_deref(),
            ]
            .into_iter()
            .flatten(),
        );
        images.extend(card.backpack_template_id);
    }
    let mut programs = HashMap::new();
    for id in routes
        .into_iter()
        .filter(|id| !id.is_empty() && !profile.automatic_navigation)
    {
        // Reuse the calibrated route checker without making the main profile
        // or a rotation card active and without compiling a playback plan.
        BssProfile {
            route_program_id: Some(id.into()),
            loops: 1,
            ..BssProfile::default()
        }
        .validate_collection_routes(account_id, records)?;
        programs.insert(id, macro_bss::find_program(id, account_id, records)?);
    }
    for job in &profile.planters {
        let id = job.program_id.as_str();
        if let Some(builtin) = &job.builtin {
            for image in [builtin.ready_image_id, builtin.result_image_id]
                .into_iter()
                .flatten()
            {
                macro_bss::planter_image(Some(image), records)?;
            }
            if !id.is_empty() {
                programs.insert(
                    id,
                    macro_bss::find_planter_field_program(id, account_id, records)?,
                );
            }
        } else if !id.is_empty() {
            programs.insert(
                id,
                macro_bss::find_collection_program(id, account_id, records)?,
            );
        }
    }
    for id in profile
        .collections
        .iter()
        .map(|job| job.program_id.as_str())
        .filter(|id| !id.is_empty())
    {
        programs.insert(
            id,
            macro_bss::find_collection_program(id, account_id, records)?,
        );
    }
    for program in programs.values() {
        images.extend(
            program
                .actions
                .iter()
                .filter(|action| matches!(action.kind.as_str(), "waitImage" | "ifImage"))
                .map(|action| action.template_id),
        );
    }
    for id in images.into_iter().filter(|id| *id > 0) {
        let mut matches = records.iter().filter(|record| {
            record["kind"] == "template" && record["template"]["id"].as_u64() == Some(id)
        });
        let record = matches.next().ok_or_else(|| {
            AppError::InvalidInput(format!("Saved image template {id} was not found"))
        })?;
        if matches.next().is_some() {
            return Err(AppError::RecoveryRequired(
                "Saved image template IDs conflict".into(),
            ));
        }
        serde_json::from_value::<Template>(record["template"].clone())?.validate()?;
    }
    Ok(())
}

pub fn list(records: &[Value], account_id: &str) -> Result<Vec<Metadata>> {
    validate_account(account_id)?;
    let mut items = records
        .iter()
        .filter(|record| record["kind"] == "bssPreset" && record["accountId"] == account_id)
        .map(metadata)
        .collect::<Result<Vec<_>>>()?;
    let mut ids = HashSet::new();
    if items.iter().any(|item| !ids.insert(&item.id)) {
        return Err(AppError::RecoveryRequired(
            "Saved Macro preset IDs conflict".into(),
        ));
    }
    items.sort_by_cached_key(|item| (item.name.to_lowercase(), item.id.clone()));
    Ok(items)
}

pub fn save(
    records: &[Value],
    account_id: &str,
    selection: &Selection,
    mut profile: BssProfile,
    updated_at: i64,
) -> Result<(Vec<Value>, Metadata)> {
    macro_account_settings::normalize(records, account_id, &mut profile)?;
    validate_profile_references(&profile, account_id, records)?;
    let existing = selection
        .id
        .as_ref()
        .map(|_| owned_index(records, account_id, selected_id(selection)?))
        .transpose()?;
    if existing.is_none() && list(records, account_id)?.len() >= MAX_PRESETS_PER_ACCOUNT {
        return Err(AppError::InvalidInput(
            "Save at most twelve Macro presets per account".into(),
        ));
    }
    let previous = existing
        .map(|index| metadata(&records[index]))
        .transpose()?;
    let value = Metadata {
        id: previous
            .as_ref()
            .map(|item| item.id.clone())
            .unwrap_or_else(|| uuid::Uuid::new_v4().to_string()),
        name: name(
            selection
                .name
                .as_deref()
                .or_else(|| previous.as_ref().map(|item| item.name.as_str()))
                .ok_or_else(|| AppError::InvalidInput("Give the Macro preset a name".into()))?,
        )?,
        updated_at,
    };
    if !(0..=MAX_TIMESTAMP).contains(&updated_at) {
        return Err(AppError::InvalidInput(
            "Invalid Macro preset update time".into(),
        ));
    }
    unique_name(
        records,
        account_id,
        existing.map(|_| value.id.as_str()),
        &value.name,
    )?;
    let record = json!({"kind":"bssPreset","accountId":account_id,"id":value.id,"name":value.name,"updatedAt":value.updated_at,"profile":profile});
    let mut next = records.to_vec();
    if let Some(index) = existing {
        next[index] = record;
    } else {
        next.push(record);
    }
    check_budget(&next)?;
    Ok((next, value))
}

/// A matching live job owns its cooldown. Restoring configuration cannot
/// rewind completion deadlines stored after the preset was originally saved.
fn preserve_deadlines(profile: &mut BssProfile, live: &Value) -> Result<()> {
    let mut draft = serde_json::to_value(&*profile)?;
    for (jobs, identity) in [
        (
            "planters",
            &[
                "id",
                "programId",
                "field",
                "builtin",
                "rotation",
                "intervalMinutes",
                "enabled",
            ][..],
        ),
        (
            "collections",
            &[
                "id",
                "programId",
                "builtin",
                "category",
                "intervalMinutes",
                "enabled",
            ][..],
        ),
    ] {
        let Some(current) = live[jobs].as_array() else {
            continue;
        };
        for job in draft[jobs].as_array_mut().into_iter().flatten() {
            let mut matching = current
                .iter()
                .filter(|saved| identity.iter().all(|key| saved[*key] == job[*key]));
            if let Some(saved) = matching.next()
                && matching.next().is_none()
                && let Some(deadline) = saved["nextDueAt"].as_i64().filter(|deadline| {
                    (0..=MAX_TIMESTAMP).contains(deadline)
                        && (jobs != "planters"
                            || job["rotation"].is_null()
                            || macro_bss::PlanterRotation::deserialize(&job["rotation"])
                                .is_ok_and(|block| block.contains_deadline(*deadline)))
                })
            {
                job["nextDueAt"] = json!(deadline);
            }
        }
    }
    *profile = serde_json::from_value(draft)?;
    Ok(())
}

pub fn load(records: &[Value], account_id: &str, selection: &Selection) -> Result<BssProfile> {
    let index = owned_index(records, account_id, selected_id(selection)?)?;
    let mut profile: BssProfile = serde_json::from_value(records[index]["profile"].clone())?;
    macro_account_settings::normalize(records, account_id, &mut profile)?;
    validate_profile_references_inner(&profile, account_id, records, true)?;
    if let Some(live) = records
        .iter()
        .find(|record| record["kind"] == "bssProfile" && record["accountId"] == account_id)
    {
        preserve_deadlines(&mut profile, &live["profile"])?;
    }
    Ok(profile)
}

/// Export the saved configuration itself. Unlike loading an editor draft, this
/// never merges live cooldowns or requires local route/image references to
/// remain available, so a saved configuration can still be rescued to a file.
pub fn export(records: &[Value], account_id: &str, selection: &Selection) -> Result<BssProfile> {
    let index = owned_index(records, account_id, selected_id(selection)?)?;
    let profile: BssProfile = serde_json::from_value(records[index]["profile"].clone())?;
    profile.validate()?;
    Ok(profile)
}

/// Duplicate only the selected saved source. The new item follows the normal
/// save validation, quota and reference rules and leaves the source untouched.
pub fn duplicate(
    records: &[Value],
    account_id: &str,
    selection: &Selection,
    updated_at: i64,
) -> Result<(Vec<Value>, Metadata)> {
    let profile = export(records, account_id, selection)?;
    save(
        records,
        account_id,
        &Selection {
            id: None,
            name: selection.name.clone(),
        },
        profile,
        updated_at,
    )
}

pub fn rename(
    records: &[Value],
    account_id: &str,
    selection: &Selection,
    updated_at: i64,
) -> Result<(Vec<Value>, Metadata)> {
    let index = owned_index(records, account_id, selected_id(selection)?)?;
    let mut value = metadata(&records[index])?;
    value.name = name(
        selection
            .name
            .as_deref()
            .ok_or_else(|| AppError::InvalidInput("Give the Macro preset a name".into()))?,
    )?;
    if !(0..=MAX_TIMESTAMP).contains(&updated_at) {
        return Err(AppError::InvalidInput(
            "Invalid Macro preset update time".into(),
        ));
    }
    value.updated_at = updated_at;
    unique_name(records, account_id, Some(&value.id), &value.name)?;
    let mut next = records.to_vec();
    next[index]["name"] = json!(value.name);
    next[index]["updatedAt"] = json!(updated_at);
    check_budget(&next)?;
    Ok((next, value))
}

pub fn delete(records: &[Value], account_id: &str, selection: &Selection) -> Result<Vec<Value>> {
    let index = owned_index(records, account_id, selected_id(selection)?)?;
    let mut next = records.to_vec();
    next.remove(index);
    Ok(next)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::macro_bss::{Collection, GatherField, Planter};

    #[test]
    fn rotation_preset_export_keeps_blocks_and_load_only_preserves_matching_visit_times() {
        use crate::services::macro_bss::{PlanterRotation, profile_record};
        const DAY: i64 = 86_400_000;
        let first = PlanterRotation {
            lane: 1,
            start_minute: 0,
            duration_minutes: 120,
        };
        let second = PlanterRotation {
            start_minute: 120,
            ..first
        };
        let profile = BssProfile {
            planters: [first, second]
                .map(|block| Planter {
                    field: "Clover".into(),
                    rotation: Some(block),
                    next_due_at: block.next_visit(0).unwrap(),
                    ..Planter::default()
                })
                .to_vec(),
            ..BssProfile::default()
        };
        let (mut records, item) = save(
            &[],
            "account",
            &selection(None, Some("Daily")),
            profile.clone(),
            100,
        )
        .unwrap();
        let pick = selection(Some(&item.id), None);
        let mut live = profile.clone();
        live.planters
            .iter_mut()
            .for_each(|job| job.next_due_at += DAY);
        live.planters[1].rotation = Some(PlanterRotation {
            start_minute: 135,
            duration_minutes: 105,
            ..second
        });
        records.push(profile_record("account", &live));
        let draft = load(&records, "account", &pick).unwrap();
        assert_eq!(draft.planters[0].next_due_at, live.planters[0].next_due_at);
        assert_eq!(
            draft.planters[1].next_due_at,
            profile.planters[1].next_due_at
        );
        assert_eq!(draft.planters[1].rotation, Some(second));
        let exported = export(&records, "account", &pick).unwrap();
        assert_eq!(json!(exported.planters), json!(profile.planters));
        records.last_mut().unwrap()["profile"]["planters"][0]["nextDueAt"] = json!(0);
        assert_eq!(
            load(&records, "account", &pick).unwrap().planters[0].next_due_at,
            profile.planters[0].next_due_at
        );
    }

    #[test]
    fn builtin_target_is_part_of_a_preserved_attempt_deadline() {
        let mut draft = BssProfile {
            automatic_navigation: true,
            collections: vec![Collection {
                id: "routine".into(),
                builtin: Some("clock".into()),
                next_due_at: 10,
                enabled: true,
                ..Collection::default()
            }],
            ..BssProfile::default()
        };
        let mut live = json!(draft);
        live["collections"][0]["nextDueAt"] = json!(900);
        live["collections"][0]["builtin"] = json!("honeydis");
        preserve_deadlines(&mut draft, &live).unwrap();
        assert_eq!(draft.collections[0].next_due_at, 10);
        live["collections"][0]["builtin"] = json!("clock");
        preserve_deadlines(&mut draft, &live).unwrap();
        assert_eq!(draft.collections[0].next_due_at, 900);
    }

    #[test]
    fn loading_keeps_mode_incompatible_routines_for_repair_without_allowing_save() {
        for builtin in [None, Some("clock")] {
            let profile = BssProfile {
                automatic_navigation: builtin.is_none(),
                collections: vec![Collection {
                    builtin: builtin.map(str::to_owned),
                    program_id: if builtin.is_none() {
                        "recorded".into()
                    } else {
                        String::new()
                    },
                    enabled: true,
                    next_due_at: 12_345,
                    ..Collection::default()
                }],
                ..BssProfile::default()
            };
            let records = vec![
                json!({"kind":"bssPreset", "id":"saved", "accountId":"account", "name":"Saved", "updatedAt":1, "profile":profile}),
                route("recorded", Some("account")),
            ];
            let original = records.clone();
            let draft = load(&records, "account", &selection(Some("saved"), None)).unwrap();
            assert_eq!(records, original);
            assert!(draft.collections[0].enabled);
            assert_eq!(draft.collections[0].builtin_key(), builtin);
            assert_eq!(draft.collections[0].next_due_at, 12_345);
            assert!(draft.validate().is_err());
            assert!(
                save(
                    &records,
                    "account",
                    &selection(None, Some("New")),
                    draft,
                    100
                )
                .is_err()
            );
        }
    }

    fn selection(id: Option<&str>, name: Option<&str>) -> Selection {
        Selection {
            id: id.map(str::to_owned),
            name: name.map(str::to_owned),
        }
    }

    fn route(id: &str, account: Option<&str>) -> Value {
        json!({"version":2,"id":id,"name":id,"accountId":account,"loops":1,"speed":1,"actions":[{"kind":"wait","durationMs":10}]})
    }

    #[test]
    fn loading_a_saved_preset_keeps_the_targets_account_setup() {
        use crate::services::{
            macro_account_settings::{self, AccountSettings},
            macro_motion::MovementCalibration,
        };
        let profile = BssProfile {
            movement: Some(MovementCalibration {
                speed_studs_per_second: 80.0,
                key_delay_ms: 1,
                leg_studs: 9.0,
            }),
            sprinkler_slot: Some(8),
            ..BssProfile::default()
        };
        let (records, preset) =
            save(&[], "one", &selection(None, Some("Imported")), profile, 100).unwrap();
        let settings = AccountSettings {
            move_speed: 24.0,
            key_delay_ms: 70,
            sprinkler_slot: Some(2),
            navigation: None,
        };
        let records = macro_account_settings::save(&records, "one", settings).unwrap();
        let records = macro_account_settings::save(
            &records,
            "two",
            AccountSettings {
                move_speed: 99.0,
                ..settings
            },
        )
        .unwrap();
        let original = records.clone();
        let loaded = load(&records, "one", &selection(Some(&preset.id), None)).unwrap();
        assert_eq!(loaded.movement.unwrap().speed_studs_per_second, 24.0);
        assert_eq!(loaded.movement.unwrap().key_delay_ms, 70);
        assert_eq!(loaded.movement.unwrap().leg_studs, 9.0);
        assert_eq!(loaded.sprinkler_slot, Some(2));
        assert_eq!(records, original);
        let exported = export(&records, "one", &selection(Some(&preset.id), None)).unwrap();
        assert_eq!(exported.movement.unwrap().speed_studs_per_second, 80.0);
        assert_eq!(exported.sprinkler_slot, Some(8));
        let (saved, new_preset) = save(
            &records,
            "one",
            &selection(None, Some("Current")),
            exported,
            200,
        )
        .unwrap();
        let normalized = export(&saved, "one", &selection(Some(&new_preset.id), None)).unwrap();
        assert_eq!(normalized.movement.unwrap().speed_studs_per_second, 24.0);
        assert_eq!(
            macro_account_settings::get(&saved, "one").unwrap(),
            Some(settings)
        );
    }

    #[test]
    fn named_library_crud_returns_metadata_and_loads_only_a_separate_draft() {
        let profile = BssProfile {
            field: "Clover".into(),
            ..BssProfile::default()
        };
        let records = vec![
            json!({"kind":"bssProfile","accountId":"one","profile":BssProfile::default()}),
            route("route", Some("one")),
        ];
        let original = records.clone();
        let (saved, preset) = save(
            &records,
            "one",
            &selection(None, Some("  Clover afternoon  ")),
            profile.clone(),
            100,
        )
        .unwrap();
        assert_eq!(records, original);
        assert_eq!(preset.name, "Clover afternoon");
        assert_eq!(list(&saved, "one").unwrap(), vec![preset.clone()]);
        assert!(list(&saved, "two").unwrap().is_empty());
        assert_eq!(saved[0], records[0]);
        assert!(
            serde_json::to_value(&preset)
                .unwrap()
                .get("profile")
                .is_none()
        );
        let before_load = saved.clone();
        let mut loaded = load(&saved, "one", &selection(Some(&preset.id), None)).unwrap();
        assert_eq!(
            serde_json::to_value(&loaded).unwrap(),
            serde_json::to_value(profile).unwrap()
        );
        loaded.field = "Pepper".into();
        assert_eq!(saved, before_load);
        let (renamed, metadata) = rename(
            &saved,
            "one",
            &selection(Some(&preset.id), Some("Morning")),
            200,
        )
        .unwrap();
        assert_eq!(metadata.id, preset.id);
        assert_eq!(metadata.updated_at, 200);
        assert_eq!(renamed[0], original[0]);
        let deleted = delete(&renamed, "one", &selection(Some(&preset.id), None)).unwrap();
        assert_eq!(deleted, original);
    }

    #[test]
    fn names_are_trimmed_bounded_and_case_insensitively_unique_per_account() {
        let (records, first) = save(
            &[],
            "one",
            &selection(None, Some("Pine TREE")),
            BssProfile::default(),
            1,
        )
        .unwrap();
        assert!(
            save(
                &records,
                "one",
                &selection(None, Some("  pine tree ")),
                BssProfile::default(),
                2
            )
            .is_err()
        );
        let (records, _) = save(
            &records,
            "two",
            &selection(None, Some("pine tree")),
            BssProfile::default(),
            2,
        )
        .unwrap();
        let (records, second) = save(
            &records,
            "one",
            &selection(None, Some("Other")),
            BssProfile::default(),
            3,
        )
        .unwrap();
        assert!(
            rename(
                &records,
                "one",
                &selection(Some(&second.id), Some("PINE tree")),
                4
            )
            .is_err()
        );
        let (records, renamed) = rename(
            &records,
            "one",
            &selection(Some(&first.id), Some(" pine tree ")),
            4,
        )
        .unwrap();
        assert_eq!(renamed.name, "pine tree");
        for invalid in [
            String::new(),
            "  ".into(),
            "name\ninside".into(),
            "x".repeat(65),
        ] {
            assert!(
                save(
                    &records,
                    "one",
                    &selection(None, Some(&invalid)),
                    BssProfile::default(),
                    5
                )
                .is_err()
            );
        }
        let unicode = "ą".repeat(64);
        let (_, saved) = save(
            &records,
            "one",
            &selection(None, Some(&unicode)),
            BssProfile::default(),
            5,
        )
        .unwrap();
        assert_eq!(saved.name.chars().count(), 64);
    }

    #[test]
    fn every_item_operation_rejects_foreign_missing_or_ambiguous_ids() {
        let (records, preset) = save(
            &[],
            "one",
            &selection(None, Some("One")),
            BssProfile::default(),
            1,
        )
        .unwrap();
        let picked = selection(Some(&preset.id), Some("Changed"));
        assert!(matches!(
            load(&records, "two", &picked),
            Err(AppError::PermissionDenied(_))
        ));
        assert!(matches!(
            save(&records, "two", &picked, BssProfile::default(), 2),
            Err(AppError::PermissionDenied(_))
        ));
        assert!(matches!(
            rename(&records, "two", &picked, 2),
            Err(AppError::PermissionDenied(_))
        ));
        assert!(matches!(
            delete(&records, "two", &picked),
            Err(AppError::PermissionDenied(_))
        ));
        let missing = selection(Some("not-saved"), None);
        assert!(load(&records, "one", &missing).is_err());
        assert!(save(&records, "one", &missing, BssProfile::default(), 2).is_err());
        assert!(list(&records, " ").is_err());
        let ambiguous = vec![records[0].clone(), records[0].clone()];
        assert!(matches!(
            load(&ambiguous, "one", &picked),
            Err(AppError::RecoveryRequired(_))
        ));
        assert!(matches!(
            delete(&ambiguous, "one", &picked),
            Err(AppError::RecoveryRequired(_))
        ));
        assert!(
            serde_json::from_value::<Selection>(json!({"id":preset.id,"accountId":"two"})).is_err()
        );
    }

    #[test]
    fn the_twelve_item_limit_is_per_account_and_allows_updates_at_capacity() {
        let mut records = Vec::new();
        let mut first = None;
        for index in 0..MAX_PRESETS_PER_ACCOUNT {
            let (next, item) = save(
                &records,
                "one",
                &selection(None, Some(&format!("Preset {index}"))),
                BssProfile::default(),
                index as i64,
            )
            .unwrap();
            first.get_or_insert(item);
            records = next;
        }
        assert!(
            save(
                &records,
                "one",
                &selection(None, Some("Overflow")),
                BssProfile::default(),
                20
            )
            .is_err()
        );
        let first = first.unwrap();
        let (next, updated) = save(
            &records,
            "one",
            &selection(Some(&first.id), None),
            BssProfile {
                field: "Pepper".into(),
                ..BssProfile::default()
            },
            21,
        )
        .unwrap();
        assert_eq!(updated.name, first.name);
        assert_eq!(list(&next, "one").unwrap().len(), MAX_PRESETS_PER_ACCOUNT);
        assert!(
            save(
                &next,
                "two",
                &selection(None, Some("Independent")),
                BssProfile::default(),
                22
            )
            .is_ok()
        );
    }

    #[test]
    fn all_travel_cards_defaults_and_disabled_jobs_are_preflighted() {
        let base = BssProfile {
            loops: 1,
            ..BssProfile::default()
        };
        let mut profiles = vec![BssProfile {
            route_program_id: Some("missing".into()),
            ..base.clone()
        }];
        let mut card = GatherField::from_profile(&base, "card".into());
        card.return_program_id = Some("missing".into());
        profiles.push(BssProfile {
            field_rotation: vec![card.clone()],
            ..base.clone()
        });
        profiles.push(BssProfile {
            field_defaults: vec![card],
            ..base.clone()
        });
        profiles.push(BssProfile {
            planters: vec![Planter {
                id: "planter".into(),
                program_id: "missing".into(),
                ..Planter::default()
            }],
            ..base.clone()
        });
        profiles.push(BssProfile {
            collections: vec![Collection {
                id: "collection".into(),
                program_id: "missing".into(),
                ..Collection::default()
            }],
            ..base.clone()
        });
        for profile in profiles {
            assert!(validate_profile_references(&profile, "one", &[]).is_err());
        }
        let travel = BssProfile {
            route_program_id: Some("travel".into()),
            ..base.clone()
        };
        validate_profile_references(&travel, "one", &[route("travel", None)]).unwrap();
        assert!(
            validate_profile_references(&travel, "one", &[route("travel", Some("two"))]).is_err()
        );
        let job = BssProfile {
            collections: vec![Collection {
                program_id: "travel".into(),
                ..Collection::default()
            }],
            ..base
        };
        assert!(validate_profile_references(&job, "one", &[route("travel", None)]).is_err());
        validate_profile_references(&job, "one", &[route("travel", Some("one"))]).unwrap();
        for (field, value) in [("loops", json!(2)), ("speed", json!(2))] {
            let mut invalid = route("travel", Some("one"));
            invalid[field] = value;
            assert!(validate_profile_references(&travel, "one", &[invalid]).is_err());
        }
    }

    #[test]
    fn referenced_images_and_balanced_route_inputs_are_validated_on_save_and_load() {
        let profile = BssProfile {
            loops: 1,
            route_program_id: Some("travel".into()),
            ..BssProfile::default()
        };
        let mut unbalanced = route("travel", Some("one"));
        unbalanced["actions"] = json!([{"kind":"keyDown","key":4}]);
        assert!(validate_profile_references(&profile, "one", &[unbalanced]).is_err());
        let mut image_route = route("travel", Some("one"));
        image_route["actions"] = json!([{"kind":"waitImage","templateId":7,"durationMs":10}]);
        assert!(validate_profile_references(&profile, "one", &[image_route.clone()]).is_err());
        let template = json!({"kind":"template","template":{"id":7,"name":"Pixel","width":1,"height":1,"bgra":"AAAAAA=="}});
        let (records, preset) = save(
            &[image_route, template],
            "one",
            &selection(None, Some("Image")),
            profile,
            1,
        )
        .unwrap();
        let without_image: Vec<_> = records
            .into_iter()
            .filter(|record| record["kind"] != "template")
            .collect();
        assert!(load(&without_image, "one", &selection(Some(&preset.id), None)).is_err());
        let missing_backpack = BssProfile {
            backpack_template_id: Some(8),
            ..BssProfile::default()
        };
        assert!(validate_profile_references(&missing_backpack, "one", &[]).is_err());
        let invalid_profile = BssProfile {
            rows: 0,
            ..BssProfile::default()
        };
        assert!(
            save(
                &[],
                "one",
                &selection(None, Some("Invalid")),
                invalid_profile,
                1
            )
            .is_err()
        );
    }

    #[test]
    fn rotation_uses_card_references_and_zero_backpack_ids_are_disabled() {
        let disabled = BssProfile {
            backpack_template_id: Some(0),
            ..BssProfile::default()
        };
        validate_profile_references(&disabled, "one", &[]).unwrap();
        let card = GatherField::from_profile(&disabled, "card".into());
        let mut profile = BssProfile {
            route_program_id: Some("stale-outer-route".into()),
            backpack_template_id: Some(999),
            field_rotation: vec![card.clone()],
            field_defaults: vec![card],
            ..BssProfile::default()
        };
        validate_profile_references(&profile, "one", &[]).unwrap();
        profile.field_rotation[0].backpack_template_id = Some(7);
        assert!(validate_profile_references(&profile, "one", &[]).is_err());
        profile.field_rotation[0].backpack_template_id = Some(0);
        profile.field_defaults[0].backpack_template_id = Some(8);
        assert!(validate_profile_references(&profile, "one", &[]).is_err());
    }

    #[test]
    fn aggregate_budget_covers_every_accounts_presets_and_failed_saves_are_atomic() {
        let mut profile = BssProfile::default();
        let source = " ".repeat(256 * 1024);
        for field in macro_bss::FIELDS {
            let mut card = GatherField::from_profile(&BssProfile::default(), (*field).into());
            card.field = (*field).into();
            card.script_pattern = Some(macro_bss::ScriptPattern {
                name: "Stored pattern".into(),
                source: source.clone(),
            });
            profile.field_defaults.push(card);
        }
        let (records, _) = save(
            &[],
            "one",
            &selection(None, Some("Large")),
            profile.clone(),
            1,
        )
        .unwrap();
        let before = records.clone();
        assert!(
            matches!(save(&records, "two", &selection(None, Some("Large")), profile, 2), Err(AppError::InvalidInput(message)) if message.contains("8 MiB"))
        );
        assert_eq!(records, before);
        assert!(list(&records, "two").unwrap().is_empty());
    }

    #[test]
    fn draft_load_preserves_live_cooldowns_only_for_the_same_job_configuration() {
        let profile = BssProfile {
            planters: vec![Planter {
                id: "planter".into(),
                name: "Paper".into(),
                field: "Clover".into(),
                program_id: "job".into(),
                next_due_at: 100,
                ..Planter::default()
            }],
            collections: vec![Collection {
                id: "collection".into(),
                program_id: "job".into(),
                next_due_at: 200,
                ..Collection::default()
            }],
            ..BssProfile::default()
        };
        let (mut records, preset) = save(
            &[route("job", Some("one"))],
            "one",
            &selection(None, Some("Scheduled")),
            profile.clone(),
            1,
        )
        .unwrap();
        let mut live = serde_json::to_value(&profile).unwrap();
        live["planters"][0]["nextDueAt"] = json!(900);
        live["collections"][0]["nextDueAt"] = json!(800);
        records.push(json!({"kind":"bssProfile","accountId":"two","profile":live.clone()}));
        let untouched = load(&records, "one", &selection(Some(&preset.id), None)).unwrap();
        assert_eq!(untouched.planters[0].next_due_at, 100);
        records.push(json!({"kind":"bssProfile","accountId":"one","profile":live.clone()}));
        let before = records.clone();
        let draft = load(&records, "one", &selection(Some(&preset.id), None)).unwrap();
        assert_eq!(draft.planters[0].next_due_at, 900);
        assert_eq!(draft.collections[0].next_due_at, 800);
        assert_eq!(records, before);
        records.last_mut().unwrap()["profile"]["collections"][0]["intervalMinutes"] = json!(120);
        records.last_mut().unwrap()["profile"]["planters"][0]["field"] = json!("Pepper");
        let changed = load(&records, "one", &selection(Some(&preset.id), None)).unwrap();
        assert_eq!(changed.planters[0].next_due_at, 100);
        assert_eq!(changed.collections[0].next_due_at, 200);
    }

    #[test]
    fn duplication_copies_saved_source_without_draft_or_live_cooldown_changes() {
        let source = BssProfile {
            field: "Clover".into(),
            collections: vec![Collection {
                id: "collection".into(),
                program_id: "job".into(),
                next_due_at: 100,
                ..Collection::default()
            }],
            ..BssProfile::default()
        };
        let (mut records, original) = save(
            &[route("job", Some("one"))],
            "one",
            &selection(None, Some("Source")),
            source.clone(),
            1,
        )
        .unwrap();
        let mut active = source.clone();
        active.field = "Pepper".into();
        active.collections[0].next_due_at = 900;
        records.push(macro_bss::profile_record("one", &active));
        let before = records.clone();
        let mut draft = load(&records, "one", &selection(Some(&original.id), None)).unwrap();
        draft.field = "Rose".into();
        assert_eq!(draft.collections[0].next_due_at, 900);
        let (duplicated, copied) = duplicate(
            &records,
            "one",
            &selection(Some(&original.id), Some("  Copy  ")),
            2,
        )
        .unwrap();
        assert_ne!(copied.id, original.id);
        assert_eq!(copied.name, "Copy");
        assert_eq!(copied.updated_at, 2);
        assert_eq!(records, before);
        assert_eq!(&duplicated[..before.len()], before.as_slice());
        let saved_copy = export(&duplicated, "one", &selection(Some(&copied.id), None)).unwrap();
        assert_eq!(
            serde_json::to_value(saved_copy).unwrap(),
            serde_json::to_value(source).unwrap()
        );
        assert_ne!(
            draft.field,
            duplicated.last().unwrap()["profile"]["field"]
                .as_str()
                .unwrap()
        );
    }

    #[test]
    fn duplication_enforces_source_ownership_unique_names_and_account_capacity() {
        let (mut records, source) = save(
            &[],
            "one",
            &selection(None, Some("Source")),
            BssProfile::default(),
            1,
        )
        .unwrap();
        assert!(matches!(
            duplicate(
                &records,
                "two",
                &selection(Some(&source.id), Some("Copy")),
                2
            ),
            Err(AppError::PermissionDenied(_))
        ));
        assert!(
            duplicate(
                &records,
                "one",
                &selection(Some(&source.id), Some(" source ")),
                2
            )
            .is_err()
        );
        assert!(duplicate(&records, "one", &selection(Some(&source.id), None), 2).is_err());
        assert!(
            duplicate(
                &records,
                "one",
                &selection(Some("missing"), Some("Copy")),
                2
            )
            .is_err()
        );
        for index in 1..MAX_PRESETS_PER_ACCOUNT {
            records = save(
                &records,
                "one",
                &selection(None, Some(&format!("Preset {index}"))),
                BssProfile::default(),
                2,
            )
            .unwrap()
            .0;
        }
        let before = records.clone();
        assert!(
            matches!(duplicate(&records, "one", &selection(Some(&source.id), Some("Copy")), 3), Err(AppError::InvalidInput(message)) if message.contains("twelve"))
        );
        assert_eq!(records, before);
    }

    #[test]
    fn duplication_retains_reference_and_aggregate_storage_guards() {
        let profile = BssProfile {
            loops: 1,
            route_program_id: Some("travel".into()),
            ..BssProfile::default()
        };
        let (records, source) = save(
            &[route("travel", None)],
            "one",
            &selection(None, Some("Route")),
            profile,
            1,
        )
        .unwrap();
        let missing_route: Vec<_> = records
            .into_iter()
            .filter(|record| record["kind"] == "bssPreset")
            .collect();
        assert!(
            duplicate(
                &missing_route,
                "one",
                &selection(Some(&source.id), Some("Copy")),
                2
            )
            .is_err()
        );

        let mut large = BssProfile::default();
        let source_code = " ".repeat(256 * 1024);
        for field in macro_bss::FIELDS {
            let mut card = GatherField::from_profile(&BssProfile::default(), (*field).into());
            card.field = (*field).into();
            card.script_pattern = Some(macro_bss::ScriptPattern {
                name: "Stored pattern".into(),
                source: source_code.clone(),
            });
            large.field_defaults.push(card);
        }
        let (records, source) =
            save(&[], "one", &selection(None, Some("Large")), large, 1).unwrap();
        let before = records.clone();
        assert!(
            matches!(duplicate(&records, "one", &selection(Some(&source.id), Some("Large copy")), 2), Err(AppError::InvalidInput(message)) if message.contains("8 MiB"))
        );
        assert_eq!(records, before);
    }

    #[test]
    fn export_is_saved_read_only_and_can_rescue_missing_local_references() {
        let source = BssProfile {
            loops: 1,
            route_program_id: Some("travel".into()),
            backpack_template_id: Some(7),
            collections: vec![Collection {
                id: "collection".into(),
                program_id: "job".into(),
                next_due_at: 100,
                ..Collection::default()
            }],
            ..BssProfile::default()
        };
        let mut records = vec![
            json!({"kind":"bssPreset","accountId":"one","id":"saved-source","name":"Rescue","updatedAt":1,"profile":source}),
        ];
        let mut live = source.clone();
        live.field = "Pepper".into();
        live.collections[0].next_due_at = 900;
        records.push(macro_bss::profile_record("one", &live));
        let before = records.clone();
        let picked = selection(Some("saved-source"), None);
        assert!(load(&records, "one", &picked).is_err());
        let exported = export(&records, "one", &picked).unwrap();
        assert_eq!(exported.collections[0].next_due_at, 100);
        assert_eq!(exported.field, "Pine Tree");
        assert_eq!(
            serde_json::to_value(exported).unwrap(),
            serde_json::to_value(source).unwrap()
        );
        assert_eq!(records, before);
        assert!(matches!(
            export(&records, "two", &picked),
            Err(AppError::PermissionDenied(_))
        ));
        assert!(export(&records, "one", &selection(Some("missing"), None)).is_err());
        records[0]["profile"]["rows"] = json!(0);
        assert!(export(&records, "one", &picked).is_err());
    }
}
