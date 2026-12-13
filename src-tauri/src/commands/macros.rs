use super::blocking;
use crate::{
    error::{AppError, Result},
    services::{
        macro_account_settings::{self, AccountSettings},
        macro_bss::{self, BssProfile},
        macro_navigation::CANNON_MOTION_INTERVAL_MS,
        macro_preferences, macro_presets, macro_reporting,
        macros::{MacroService, Template, migrate},
        monitor::{Session, SessionStatus},
    },
    state::AppState,
};
use serde_json::{Value, json};
use std::sync::Arc;
use tauri::State;

fn read_records(state: &AppState) -> Result<Vec<Value>> {
    state.with_store(|store| {
        store.require_unlocked()?;
        let value = store.read("macros")?;
        value
            .as_array()
            .cloned()
            .ok_or_else(|| AppError::RecoveryRequired("Saved Macro records need repair".into()))
    })
}
fn save_records(state: &AppState, items: Vec<Value>, expected: &[Value]) -> Result<()> {
    save_records_for_account(state, items, expected, None)
}
fn save_records_for_account(
    state: &AppState,
    items: Vec<Value>,
    expected: &[Value],
    account_id: Option<&str>,
) -> Result<()> {
    save_records_inner(state, items, expected, account_id, None)
}

fn save_records_inner(
    state: &AppState,
    items: Vec<Value>,
    expected: &[Value],
    account_id: Option<&str>,
    engine: Option<&mut MacroService>,
) -> Result<()> {
    state.with_store(|store| {
        if let Some(id) = account_id
            && !store.accounts()?.iter().any(|account| account["id"] == id)
        {
            return Err(AppError::InvalidInput(
                "The selected account no longer exists. Choose an account in Accounts first."
                    .into(),
            ));
        }
        if store
            .read("macros")?
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default()
            != expected
        {
            return Err(AppError::Conflict(
                "Macro settings changed while saving. Refresh and try again.".into(),
            ));
        }
        if let Some(engine) = engine {
            engine.save_with_schedule_guard(&items, || store.write("macros", json!(items)))
        } else {
            store.write("macros", json!(items))
        }
    })?;
    state.events.emit("config-changed", json!({"key":"macros"}));
    Ok(())
}
fn merge_profile_schedule(
    records: &[Value],
    account_id: &str,
    profile: &mut BssProfile,
    baseline: Option<Value>,
) -> Result<()> {
    let baseline: Option<macro_bss::ScheduleBaseline> =
        baseline.map(serde_json::from_value).transpose()?;
    if let Some(record) = records
        .iter()
        .find(|record| record["kind"] == "bssProfile" && record["accountId"] == account_id)
    {
        let live: BssProfile = match serde_json::from_value(record["profile"].clone()) {
            Ok(live) => live,
            // A deliberate file/clipboard import has no editor baseline and
            // supplies the full replacement. Ordinary Save must not replace a
            // malformed original with the editor's fallback defaults.
            Err(_) if baseline.is_none() => return Ok(()),
            Err(_) => {
                return Err(AppError::RecoveryRequired(
                    "Saved profile needs repair. Import a corrected profile in Macro Settings."
                        .into(),
                ));
            }
        };
        macro_bss::merge_draft_schedule(profile, &live, baseline.as_ref())?;
    }
    Ok(())
}
fn tracked(state: &AppState, id: Option<&str>, account_id: Option<&str>) -> Result<Session> {
    let candidates: Vec<_> = state
        .monitor
        .lock()
        .map_err(|_| AppError::Internal("Client tracking unavailable".into()))?
        .sessions
        .iter()
        .filter(|session| {
            session.status == SessionStatus::Running
                && id.is_none_or(|id| session.id == id)
                && account_id.is_none_or(|id| session.account_id == id)
        })
        .cloned()
        .collect();
    if candidates.len() != 1 {
        return Err(AppError::InvalidInput(
            "Choose exactly one running Roblox client".into(),
        ));
    }
    let session = candidates.into_iter().next().unwrap();
    state
        .processes
        .lock()
        .map_err(|_| AppError::Internal("Process tracking unavailable".into()))?
        .verify(&session.process)?;
    Ok(session)
}

#[expect(
    clippy::too_many_arguments,
    reason = "Tauri exposes the existing typed, named IPC arguments directly"
)]
#[tauri::command]
pub async fn macro_command(
    state: State<'_, Arc<AppState>>,
    action: String,
    session_id: Option<String>,
    account_id: Option<String>,
    program_id: Option<String>,
    context_id: Option<u64>,
    program: Option<Value>,
    profile: Option<Value>,
    profile_base: Option<Value>,
    template: Option<Value>,
    model: Option<Value>,
    policy: Option<Value>,
    all: Option<bool>,
) -> Result<Value> {
    let requested_generation = crate::services::macros::emergency_generation();
    if action == "emergencyStop" {
        crate::services::macros::signal_emergency();
    }
    if action == "cancelPreparation" {
        let id = account_id.ok_or_else(|| {
            AppError::InvalidInput("Choose the account whose start should be cancelled".into())
        })?;
        crate::services::macro_clients::cancel_preparation(Some(&id))?;
        return Ok(Value::Null);
    }
    if action == "prepareClient" {
        let id = account_id
            .ok_or_else(|| AppError::InvalidInput("Choose an account in Accounts first".into()))?;
        return crate::services::macro_clients::prepare(
            state.inner().clone(),
            id,
            session_id,
            program,
            requested_generation,
        )
        .await
        .map(|session| json!(session));
    }
    if action == "testReporting" {
        let value = program
            .and_then(|value| value.get("config").cloned())
            .ok_or_else(|| {
                AppError::InvalidInput("Enter webhook settings before sending a test.".into())
            })?;
        let (reporter, config, label) = blocking(state.inner().clone(), move |state| {
            let records = read_records(&state)?;
            let config = macro_reporting::draft(&records, value)?;
            let label = if config.includes_account() {
                account_id
                    .map(|id| {
                        state.with_store(|store| {
                            store
                                .accounts()?
                                .iter()
                                .find(|account| account["id"] == id)
                                .map(|account| {
                                    account["username"].as_str().unwrap_or(&id).to_owned()
                                })
                                .ok_or_else(|| {
                                    AppError::InvalidInput(
                                        "The selected account no longer exists.".into(),
                                    )
                                })
                        })
                    })
                    .transpose()?
            } else {
                None
            };
            let engine = state
                .macros
                .lock()
                .map_err(|_| AppError::Internal("Macro state unavailable".into()))?;
            engine.configure_reporting(&records);
            Ok((engine.reporting(), config, label))
        })
        .await?;
        return reporter.test(config, label).await;
    }
    blocking(state.inner().clone(), move |state| {
        if action == "copyProfile" || action == "pasteProfile" {
            state.with_store(|store| store.require_unlocked())?;
            return if action == "copyProfile" {
                crate::services::macros::clipboard::copy_profile(profile.ok_or_else(|| AppError::InvalidInput("Choose a Gather profile to copy".into()))?)?;
                Ok(Value::Null)
            } else {
                crate::services::macros::clipboard::paste_profile()
            };
        }
        if action == "copyField" || action == "pasteField" {
            state.with_store(|store| store.require_unlocked())?;
            return if action == "copyField" {
                crate::services::macros::clipboard::copy(program.ok_or_else(|| AppError::InvalidInput("Choose a field to copy".into()))?)?;
                Ok(Value::Null)
            } else {
                crate::services::macros::clipboard::paste()
            };
        }
        if action == "routePreview" {
            state.with_store(|store| store.require_unlocked())?;
            let value = program
                .ok_or_else(|| AppError::InvalidInput("Missing route preview parameters".into()))?;
            let kind: crate::services::macro_routes::RouteKind =
                serde_json::from_value(value["kind"].clone())?;
            let name = value["name"]
                .as_str()
                .ok_or_else(|| AppError::InvalidInput("Choose a route target".into()))?;
            let hive_slot = u8::try_from(value["hiveSlot"].as_u64().unwrap_or(1))
                .map_err(|_| AppError::InvalidInput("Invalid hive slot".into()))?;
            let hive_bees = u8::try_from(value["hiveBees"].as_u64().unwrap_or(25))
                .map_err(|_| AppError::InvalidInput("Invalid bee count".into()))?;
            let move_method = match value["moveMethod"].as_str().unwrap_or("walk") {
                "cannon" => crate::services::macro_routes::MoveMethod::Cannon,
                _ => crate::services::macro_routes::MoveMethod::Walk,
            };
            let move_speed = value["moveSpeed"].as_f64().unwrap_or(32.0);
            let key_delay_ms = u32::try_from(value["keyDelayMs"].as_u64().unwrap_or(50))
                .map_err(|_| AppError::InvalidInput("Invalid key delay".into()))?;
            let context = crate::services::macro_routes::RouteContext {
                hive_slot,
                hive_bees,
                move_method,
            };
            return crate::services::macro_routes::preview_route(
                kind,
                name,
                context,
                move_speed,
                key_delay_ms,
            )
            .map(|preview| json!(preview));
        }
        if action == "patternSources" {
            state.with_store(|store| store.require_unlocked())?;
            if state.paths.isolated { return Ok(json!({"patterns":[],"issues":[],"packedRoutesAvailable":false})); }
            return crate::services::macro_pattern_catalog::installed();
        }
        if action == "previewPattern" {
            state.with_store(|store| store.require_unlocked())?;
            let value = program.ok_or_else(|| AppError::InvalidInput("Choose a Lua pattern to preview".into()))?;
            let source = value["source"].as_str().ok_or_else(|| AppError::InvalidInput("Choose a Lua source file".into()))?;
            let settings: crate::services::macro_patterns::CompileSettings = serde_json::from_value(value["settings"].clone())?;
            return serde_json::to_value(crate::services::macro_patterns::compile(source, &settings)?).map_err(Into::into);
        }
        if action == "emergencyStop" {
            state
                .macros
                .lock()
                .map_err(|_| AppError::Internal("Macro state unavailable".into()))?
                .emergency_stop();
            return Ok(Value::Null);
        }
        let mut records = read_records(&state)?;
        let original = records.clone();
        match action.as_str() {
            "getReporting" => {
                let engine = state.macros.lock().map_err(|_| AppError::Internal("Macro state unavailable".into()))?;
                engine.configure_reporting(&records);
                return Ok(engine.reporting_snapshot());
            }
            "saveReporting" => {
                let value = program.and_then(|value| value.get("config").cloned())
                    .ok_or_else(|| AppError::InvalidInput("Enter webhook settings.".into()))?;
                let engine = state.macros.lock().map_err(|_| AppError::Internal("Macro state unavailable".into()))?;
                let current = read_records(&state)?;
                let config = macro_reporting::draft(&current, value)?;
                let next = macro_reporting::save(&current, &config);
                save_records(&state, next.clone(), &current)?;
                engine.configure_reporting(&next);
                return Ok(engine.reporting_snapshot());
            }
            "getPreferences" => return Ok(json!(macro_preferences::get(&records)?)),
            "savePreferences" => {
                let value = program.and_then(|value| value.get("config").cloned())
                    .ok_or_else(|| AppError::InvalidInput("Enter Macro preferences.".into()))?;
                let preferences = macro_preferences::MacroPreferences::parse(value)?;
                let _engine = state.macros.lock().map_err(|_| AppError::Internal("Macro state unavailable".into()))?;
                let current = read_records(&state)?;
                let next = macro_preferences::save(&current, preferences)?;
                save_records(&state, next, &current)?;
                return Ok(json!(preferences));
            }
            "saveAccountSettings" => {
                let id = account_id.as_deref().ok_or_else(|| AppError::InvalidInput("Choose an account in Accounts first".into()))?;
                let settings = AccountSettings::parse(program.ok_or_else(|| AppError::InvalidInput("Enter Bee Swarm account setup settings".into()))?)?;
                let engine = state.macros.lock().map_err(|_| AppError::Internal("Macro state unavailable".into()))?;
                if engine.has_activity() {
                    return Err(AppError::Conflict("Stop the active Macro or recording before changing Bee Swarm setup".into()));
                }
                let current = read_records(&state)?;
                let next = macro_account_settings::save(&current, id, settings)?;
                save_records_for_account(&state, next, &current, Some(id))?;
                return Ok(json!(settings));
            }
            "inspectPolicy"=>{
                let batch=serde_json::from_value(policy.ok_or_else(||AppError::InvalidInput("Provide captured policy observations".into()))?)?;
                let decisions=crate::services::macro_policy::inspect_batch(batch).map_err(|error|AppError::InvalidInput(error.to_string()))?;
                return Ok(json!({"decisions":decisions,"dispatchesInput":false,"formula":"sentra-configurable-v1"}));
            },
            "importModel" => {
                let manifest = crate::services::macros::models::import(
                    &state,
                    model
                        .ok_or_else(|| AppError::InvalidInput("Choose a model manifest".into()))?,
                )?;
                records.retain(|record| {
                    !(record["kind"] == "model" && record["model"]["sha256"] == manifest["sha256"])
                });
                records.push(json!({"kind":"model","model":manifest}));
                save_records(&state, records, &original)?;
                return Ok(manifest);
            }
            "save" => {
                let program = migrate(
                    program
                        .ok_or_else(|| AppError::InvalidInput("Choose a macro to save".into()))?,
                )?;
                let value = json!(program);
                let id = &value["id"];
                if let Some(existing) = records
                    .iter_mut()
                    .find(|record| record.get("kind").is_none() && record["id"] == *id)
                {
                    *existing = value;
                } else {
                    records.push(value);
                }
                let mut engine = state.macros.lock().map_err(|_| AppError::Internal("Macro state unavailable".into()))?;
                save_records_inner(&state, records, &original, None, Some(&mut engine))?;
                return Ok(json!(program));
            }
            "delete" => {
                let id = program_id
                    .ok_or_else(|| AppError::InvalidInput("Choose a macro to delete".into()))?;
                records.retain(|record| record.get("kind").is_some() || record["id"] != id);
                let mut engine = state.macros.lock().map_err(|_| AppError::Internal("Macro state unavailable".into()))?;
                save_records_inner(&state, records, &original, None, Some(&mut engine))?;
                return Ok(Value::Null);
            }
            "saveProfile" => {
                let id = match account_id {
                    Some(id) => id,
                    None => tracked(&state, session_id.as_deref(), None)?.account_id,
                };
                let mut profile: BssProfile = serde_json::from_value(
                    profile.ok_or_else(|| AppError::InvalidInput("Choose a BSS profile".into()))?,
                )?;
                // Serialize against playback completions, then read the live
                // timers rather than the stale snapshot received by the editor.
                let mut engine = state.macros.lock().map_err(|_| AppError::Internal("Macro state unavailable".into()))?;
                let mut current = read_records(&state)?;
                let expected = current.clone();
                engine.apply_pending_completions(&mut current);
                merge_profile_schedule(&current, &id, &mut profile, profile_base)?;
                macro_account_settings::normalize(&current, &id, &mut profile)?;
                profile.validate()?;
                profile.validate_collection_routes(&id, &current)?;
                current.retain(|record| {
                    !(record["kind"] == "bssProfile" && record["accountId"] == id)
                });
                current.push(macro_bss::profile_record(&id, &profile));
                save_records_inner(&state, current, &expected, Some(&id), Some(&mut engine))?;
                return Ok(json!(profile));
            }
            "listPresets" | "savePreset" | "loadPreset" | "renamePreset" | "deletePreset" | "duplicatePreset" | "exportPreset" => {
                let id = account_id.as_deref().ok_or_else(|| {
                    AppError::InvalidInput("Choose an account in Accounts first".into())
                })?;
                state.with_store(|store| {
                    if !store.accounts()?.iter().any(|account| account["id"] == id) {
                        return Err(AppError::InvalidInput("The selected account no longer exists. Choose an account in Accounts first.".into()));
                    }
                    Ok(())
                })?;
                if action == "listPresets" {
                    return Ok(json!(macro_presets::list(&records, id)?));
                }
                let selection: macro_presets::Selection = serde_json::from_value(
                    program.ok_or_else(|| AppError::InvalidInput("Choose a saved Macro preset or enter its name".into()))?,
                )?;
                if action == "loadPreset" {
                    let engine = state.macros.lock().map_err(|_| AppError::Internal("Macro state unavailable".into()))?;
                    if engine.has_activity() {
                        return Err(AppError::Conflict("Stop the active Macro before loading a preset".into()));
                    }
                    // Return only an editor draft. Loading neither persists
                    // bssProfile nor starts, focuses or resumes native input.
                    // Refresh after the activity gate so a completed runtime's
                    // newly saved cooldowns are included in the draft merge.
                    let mut current = read_records(&state)?;
                    engine.apply_pending_completions(&mut current);
                    return Ok(json!(macro_presets::load(&current, id, &selection)?));
                }
                let updated_at = chrono::Utc::now().timestamp_millis();
                if action == "exportPreset" {
                    return Ok(json!(macro_presets::export(&records, id, &selection)?));
                }
                if action == "duplicatePreset" {
                    let (next, metadata) = macro_presets::duplicate(&records, id, &selection, updated_at)?;
                    save_records_for_account(&state, next, &original, Some(id))?;
                    return Ok(json!(metadata));
                }
                if action == "savePreset" {
                    let profile: BssProfile = serde_json::from_value(profile.ok_or_else(|| AppError::InvalidInput("Choose a BSS profile to save as a preset".into()))?)?;
                    let (next, metadata) = macro_presets::save(&records, id, &selection, profile, updated_at)?;
                    save_records_for_account(&state, next, &original, Some(id))?;
                    return Ok(json!(metadata));
                }
                if action == "renamePreset" {
                    let (next, metadata) = macro_presets::rename(&records, id, &selection, updated_at)?;
                    save_records_for_account(&state, next, &original, Some(id))?;
                    return Ok(json!(metadata));
                }
                let next = macro_presets::delete(&records, id, &selection)?;
                save_records_for_account(&state, next, &original, Some(id))?;
                return Ok(Value::Null);
            }
            "saveTemplate" | "deleteTemplate" => {
                let value = template
                    .ok_or_else(|| AppError::InvalidInput("Choose an image template".into()))?;
                let id = value["id"]
                    .as_u64()
                    .filter(|id| *id > 0)
                    .ok_or_else(|| AppError::InvalidInput("Invalid template ID".into()))?;
                records.retain(|record| {
                    !(record["kind"] == "template" && record["template"]["id"].as_u64() == Some(id))
                });
                if action == "saveTemplate" {
                    let parsed: Template = serde_json::from_value(value.clone())?;
                    parsed.validate()?;
                    records.push(json!({"kind":"template","template":parsed}));
                }
                let mut engine = state
                    .macros
                    .lock()
                    .map_err(|_| AppError::Internal("Macro state unavailable".into()))?;
                save_records_inner(&state, records, &original, None, Some(&mut engine))?;
                engine.invalidate_template(id);
                return Ok(Value::Null);
            }
            _ => {}
        }
        let sessions = state
            .monitor
            .lock()
            .map_err(|_| AppError::Internal("Client tracking unavailable".into()))?
            .sessions
            .clone();
        if action == "resume" && all.unwrap_or(false) {
            return Err(AppError::InvalidInput(
                "Resume one macro at a time so its Roblox window can keep foreground focus".into(),
            ));
        }
        let context_bound_start = ["start", "startBss", "recordStart"].contains(&action.as_str())
            && context_id.is_some();
        let selected = if action == "focusClient"
            || (action == "resume" && !all.unwrap_or(false))
            || context_bound_start
        {
            if state.paths.isolated {
                return Err(AppError::PermissionDenied(
                    "Client focus and real input are disabled in isolated app mode".into(),
                ));
            }
            let expected = context_id
                .map(|id| {
                    state
                        .macros
                        .lock()
                        .map_err(|_| AppError::Internal("Macro state unavailable".into()))?
                        .context_session(id)
                })
                .transpose()?;
            let session = crate::services::macro_clients::selected_running(
                &sessions,
                session_id.as_deref(),
                account_id.as_deref(),
                expected.as_ref(),
            )?;
            if action == "focusClient" {
                crate::services::macro_clients::validate_client_pin(
                    &session,
                    program.as_ref().and_then(|value| value.get("client")),
                )?;
            }
            state.with_store(|store| {
                if !store
                    .accounts()?
                    .iter()
                    .any(|account| account["id"] == session.account_id)
                {
                    return Err(AppError::InvalidInput(
                        "The selected client no longer belongs to a stored account. Choose an account in Accounts first.".into(),
                    ));
                }
                Ok(())
            })?;
            state
                .processes
                .lock()
                .map_err(|_| AppError::Internal("Process tracking unavailable".into()))?
                .verify(&session.process)?;
            Some(session)
        } else if ["start", "startBss", "recordStart", "capture", "detect"]
            .contains(&action.as_str())
        {
            if state.paths.isolated {
                return Err(AppError::PermissionDenied(
                    "Real input and capture are disabled in isolated app mode".into(),
                ));
            }
            Some(tracked(
                &state,
                session_id.as_deref(),
                account_id.as_deref(),
            )?)
        } else {
            None
        };
        let mut engine = state
            .macros
            .lock()
            .map_err(|_| AppError::Internal("Macro state unavailable".into()))?;
        engine.synchronize_emergency();
        if ["start", "startBss", "recordStart", "resume", "focusClient"].contains(&action.as_str())
            && requested_generation != crate::services::macros::emergency_generation()
        {
            return Err(AppError::Cancelled);
        }
        if ["start", "startBss", "recordStart", "resume"].contains(&action.as_str())
            && let Some(session) = selected.as_ref()
        {
            state
                .processes
                .lock()
                .map_err(|_| AppError::Internal("Process tracking unavailable".into()))?
                .verify(&session.process)?;
        }
        // A queued snapshot/start must not use a configuration read before
        // another engine operation finished saving or completing a routine.
        let records = read_records(&state)?;
        engine.configure_reporting(&records);
        match action.as_str() {
            "focusClient" => {
                let session = selected.unwrap();
                // The engine lock may have waited for capture or inference.
                // Recheck identity immediately before foreground activation.
                state.with_store(|store| store.require_unlocked())?;
                state
                    .processes
                    .lock()
                    .map_err(|_| AppError::Internal("Process tracking unavailable".into()))?
                    .verify(&session.process)?;
                engine.focus_client(&session)
            }
            "snapshot" => engine.snapshot(&sessions, &records),
            "closeContext" => engine.close_context(context_id.ok_or_else(|| {
                AppError::InvalidInput("Choose a macro in Status".into())
            })?),
            "modelsStatus" => crate::services::macros::models::status(&mut engine, &records),
            "loadModel" => crate::services::macros::models::load(
                &mut engine,
                &state,
                &model.ok_or_else(|| AppError::InvalidInput("Choose a model".into()))?,
            )
            .map(|id| json!({"id":id})),
            "detect" => crate::services::macros::models::detect(
                &mut engine,
                &selected.unwrap(),
                &model.ok_or_else(|| AppError::InvalidInput("Choose a model".into()))?,
                &state,
            ),
            "requestPermissions" => {
                if state.paths.isolated {
                    return Err(AppError::PermissionDenied(
                        "Permission prompts are disabled in isolated app mode".into(),
                    ));
                }
                engine.request_permissions()
            }
            "start" => {
                let id = program_id
                    .ok_or_else(|| AppError::InvalidInput("Choose a macro to play".into()))?;
                let session = selected.unwrap();
                let program = macro_bss::find_program(&id, &session.account_id, &records)?;
                engine.start(&session, &program, &records)
            }
            "startBss" => {
                let mut profile: BssProfile = serde_json::from_value(
                    profile.ok_or_else(|| AppError::InvalidInput("Choose a BSS profile".into()))?,
                )?;
                let session = selected.unwrap();
                if engine.has_bss_run(&session.id) {
                    return Err(AppError::Conflict("Stop the current BSS run before starting another for this client".into()));
                }
                // Client preparation can outlive several cooldown updates.
                // Refresh under the engine lock before persisting this start.
                let mut current = read_records(&state)?;
                let expected = current.clone();
                engine.apply_pending_completions(&mut current);
                merge_profile_schedule(&current, &session.account_id, &mut profile, profile_base)?;
                if !macro_account_settings::normalize(&current, &session.account_id, &mut profile)? {
                    return Err(AppError::InvalidInput("Complete Bee Swarm setup for this account before starting".into()));
                }
                profile.validate()?;
                profile.validate_collection_routes(&session.account_id, &current)?;
                // A scheduled job needs a durable profile to receive its
                // completion update, including starts made directly over IPC.
                current.retain(|record| !(record["kind"] == "bssProfile" && record["accountId"] == session.account_id));
                current.push(macro_bss::profile_record(&session.account_id, &profile));
                save_records_inner(&state, current.clone(), &expected, Some(&session.account_id), Some(&mut engine))?;
                engine.start_bss(&session, profile, &current)
            }
            "recordStart" => engine.record_start(&selected.unwrap()),
            "recordStop" => {
                let program = engine.record_stop()?;
                let mut latest = read_records(&state)?;
                let expected = latest.clone();
                latest.retain(|entry| entry.get("kind").is_some() || entry["id"] != program.id);
                latest.push(json!(program));
                save_records_inner(&state, latest, &expected, None, Some(&mut engine))?;
                engine.recording_saved();
                Ok(json!(program))
            }
            "capture" => engine.capture(&selected.unwrap()),
            "pause" | "resume" | "stop" | "release" => {
                let command = match action.as_str() {
                    "pause" => 1,
                    "resume" => 2,
                    "stop" => 3,
                    _ => 4,
                };
                if all.unwrap_or(false) {
                    engine.control_all(command, &records)
                } else {
                    engine.control(
                        context_id.ok_or_else(|| {
                            AppError::InvalidInput("Choose a macro runtime".into())
                        })?,
                        command,
                        &records,
                    )
                }
            }
            _ => Err(AppError::InvalidInput("Unknown macro action".into())),
        }
    })
    .await
}

pub fn spawn(state: Arc<AppState>) {
    tokio::spawn(async move {
        let mut cadence_ms = 250;
        let mut interval = tokio::time::interval(std::time::Duration::from_millis(cadence_ms));
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            tokio::select! {_ = state.cancellation.cancelled()=>break,_ = interval.tick()=>{}}
            let state = state.clone();
            let watching_cannon = tokio::task::spawn_blocking(move || {
                let poll_clients = state
                    .macros
                    .lock()
                    .map(|mut engine| engine.client_poll_due())
                    .unwrap_or(false);
                if poll_clients {
                    let _ = crate::services::macro_clients::refresh(&state);
                }
                let sessions = match state.monitor.lock() {
                    Ok(monitor) => monitor.sessions.clone(),
                    Err(_) => return false,
                };
                let (updates, watching_cannon) = match state.macros.lock() {
                    Ok(mut engine) => {
                        if !engine.needs_tick() {
                            return false;
                        }
                        let records = match read_records(&state) {
                            Ok(records) => records,
                            Err(_) => {
                                engine.suspend_reporting();
                                if engine.has_activity() {
                                    engine.emergency_stop();
                                }
                                return false;
                            }
                        };
                        (
                            engine.tick(&sessions, &records),
                            engine.watching_cannon_motion(),
                        )
                    }
                    Err(_) => return false,
                };
                if !updates.is_empty() {
                    let saved = state.with_store(|store| {
                        let mut current = store
                            .read("macros")?
                            .as_array()
                            .cloned()
                            .unwrap_or_default();
                        let applied_deadlines: Vec<_> = updates
                            .iter()
                            .map(|update| {
                                macro_bss::merge_schedule_completion(&mut current, update);
                                macro_bss::schedule_completion_due_at(&current, update)
                            })
                            .collect();
                        store.write("macros", json!(current))?;
                        Ok(applied_deadlines)
                    });
                    if let Ok(mut engine) = state.macros.lock() {
                        match saved {
                            Ok(deadlines) => {
                                engine.ack_schedule_updates_with_deadlines(&updates, &deadlines)
                            }
                            Err(error) => {
                                engine.report_schedule_persistence_error(&error.to_string())
                            }
                        }
                    }
                }
                watching_cannon
            })
            .await
            .unwrap_or(false);
            let desired_ms = if watching_cannon {
                CANNON_MOTION_INTERVAL_MS
            } else {
                250
            };
            if desired_ms != cadence_ms {
                // Only the finite watched approach uses the fast poll. Do not
                // queue overlapping captures or change the configured idle FPS.
                cadence_ms = desired_ms;
                let period = std::time::Duration::from_millis(cadence_ms);
                interval = tokio::time::interval_at(tokio::time::Instant::now() + period, period);
                interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            }
        }
    });
}
