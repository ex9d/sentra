use super::blocking;
use crate::error::{AppError, Result};
use crate::services::config::{ConfigStore, StorageStatus};
use crate::services::performance::{self, PerformanceProfile, ProfilePreview};
use crate::state::AppState;
use serde_json::{Value, json};
use std::sync::Arc;
use tauri::State;
use zeroize::Zeroizing;

fn private_macro_record(record: &Value) -> bool {
    matches!(record["kind"].as_str(), Some("reporting" | "preferences"))
}

fn public_macro_records(value: Value) -> Result<Value> {
    match value {
        Value::Array(records) => Ok(Value::Array(
            records
                .into_iter()
                .filter(|record| !private_macro_record(record))
                .collect(),
        )),
        _ => Err(AppError::RecoveryRequired(
            "Saved Macro records need repair".into(),
        )),
    }
}

fn write_config_section(store: &mut ConfigStore, key: &str, value: Value) -> Result<()> {
    // Macro commands validate edits and release any affected playback before saving.
    if key == "macros" {
        return Err(AppError::InvalidInput(
            "Use Macro to edit saved recordings, images, and routines".into(),
        ));
    }
    store.write(key, value)
}

#[tauri::command]
pub async fn bootstrap(state: State<'_, Arc<AppState>>) -> Result<Value> {
    state.wait_ready().await;
    tracing::debug!(storage = %state.storage_status().state, "Renderer connected to native services");
    Ok(
        json!({"version":env!("CARGO_PKG_VERSION"),"platform":std::env::consts::OS,"architecture":std::env::consts::ARCH,"storage":state.storage_status(),"isolated":state.paths.isolated,
        "features":{"nativeBrowser":true,"multiInstance":true,"windowManagement":true,"smartLaunch":true,"serverHistory":true,"performanceProfiles":true,"diagnostics":true,"accountCreation":true,"usernameAvailability":true,"macros":cfg!(any(target_os="macos",windows)),"automaticUpdates":false}}),
    )
}

#[tauri::command]
pub async fn config_read(state: State<'_, Arc<AppState>>, key: String) -> Result<Value> {
    blocking(state.inner().clone(), move |state| {
        state.with_store(|store| {
            let value = store.read(&key)?;
            // Webhook credentials are write-only across renderer boundaries.
            // The dedicated Macro settings commands return safe public state.
            if key == "macros" {
                public_macro_records(value)
            } else {
                Ok(value)
            }
        })
    })
    .await
}

#[tauri::command]
pub async fn config_write(
    state: State<'_, Arc<AppState>>,
    key: String,
    value: Value,
) -> Result<()> {
    blocking(state.inner().clone(), move |state| {
        state.with_store(|store| write_config_section(store, &key, value))?;
        if key == "settings" {
            let settings = state.with_store(|store| Ok(store.settings()))?;
            state.http.configure_user_agent(settings)?;
        }
        state.events.emit("config-changed", json!({"key":key}));
        if ["settings", "robloxSettings", "watcherConfig"].contains(&key.as_str()) {
            crate::services::client_controls::refresh(&state, true)?;
        }
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn config_list_edit(
    state: State<'_, Arc<AppState>>,
    key: String,
    action: String,
    value: Value,
) -> Result<()> {
    blocking(state.inner().clone(), move |state| {
        state.with_store(|store| store.edit_list(&key, &action, value))?;
        state.events.emit("config-changed", json!({"key":key}));
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn config_recover(
    state: State<'_, Arc<AppState>>,
    action: String,
    path: Option<String>,
) -> Result<StorageStatus> {
    let _launch = if action == "reset" || action == "fresh" {
        Some(state.launch_gate.lock().await)
    } else {
        None
    };
    blocking(state.inner().clone(), move |state| {
        state.recover(&action, path.as_deref().map(std::path::Path::new))
    })
    .await
}

#[tauri::command]
pub async fn accounts_get(state: State<'_, Arc<AppState>>) -> Result<Vec<Value>> {
    blocking(state.inner().clone(), move |state| {
        state.with_store(|store| store.accounts())
    })
    .await
}

#[tauri::command]
pub async fn accounts_save(
    state: State<'_, Arc<AppState>>,
    accounts: Vec<Value>,
    expected_accounts: Vec<Value>,
    generated_account_id: Option<String>,
) -> Result<()> {
    blocking(state.inner().clone(), move |state| {
        state.with_store(|store| match generated_account_id.as_deref() {
            Some(identifier) => {
                store.merge_generated_account(expected_accounts, accounts, identifier)
            }
            None => store.merge_accounts(expected_accounts, accounts),
        })?;
        state.events.emit("accounts-changed", ());
        if generated_account_id.is_some() {
            state
                .events
                .emit("config-changed", json!({"key":"generatorConfig"}));
        }
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn vault_unlock(
    state: State<'_, Arc<AppState>>,
    password: String,
) -> Result<StorageStatus> {
    let password = Zeroizing::new(password);
    blocking(state.inner().clone(), move |state| {
        state.unlock_vault(&password)
    })
    .await
}

#[tauri::command]
pub async fn vault_lock(state: State<'_, Arc<AppState>>) -> Result<()> {
    crate::services::macros::signal_emergency();
    blocking(state.inner().clone(), move |state| {
        let mut engine = state
            .macros
            .lock()
            .map_err(|_| AppError::Internal("Macro state unavailable".into()))?;
        engine.suspend_reporting();
        engine.emergency_stop();
        state.with_store(|store| {
            store.lock();
            Ok(())
        })?;
        drop(engine);
        state.events.emit("storage-changed", state.storage_status());
        crate::services::client_controls::release(&state)?;
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn vault_set_password(
    state: State<'_, Arc<AppState>>,
    password: Option<String>,
    current: Option<String>,
) -> Result<()> {
    let password = password.map(Zeroizing::new);
    let current = current.map(Zeroizing::new);
    blocking(state.inner().clone(), move |state| {
        state.with_store(|store| {
            store.change_password(
                password.as_ref().map(|value| value.as_str()),
                current.as_ref().map(|value| value.as_str()),
            )
        })?;
        state.events.emit("storage-changed", state.storage_status());
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn vault_activity(state: State<'_, Arc<AppState>>) -> Result<()> {
    state.with_store(|store| {
        store.touch();
        Ok(())
    })
}

#[tauri::command]
pub async fn vault_status(state: State<'_, Arc<AppState>>) -> Result<StorageStatus> {
    Ok(state.storage_status())
}

#[tauri::command]
pub async fn account_reveal(
    state: State<'_, Arc<AppState>>,
    account_id: String,
    password: Option<String>,
) -> Result<String> {
    let password = password.map(Zeroizing::new);
    blocking(state.inner().clone(), move |state| {
        state.with_store(|store| {
            if store.status().protected {
                store.unlock(
                    password
                        .as_ref()
                        .map(|value| value.as_str())
                        .unwrap_or_default(),
                )?;
            }
            Ok(store
                .credential(&format!("sentra-account:{account_id}"))?
                .to_string())
        })
    })
    .await
}

#[tauri::command]
pub async fn account_secret(
    state: State<'_, Arc<AppState>>,
    account_id: String,
    field: String,
    password: Option<String>,
) -> Result<String> {
    let password = password.map(Zeroizing::new);
    blocking(state.inner().clone(), move |state| {
        state.with_store(|store| {
            if store.status().protected {
                store.unlock(
                    password
                        .as_ref()
                        .map(|value| value.as_str())
                        .unwrap_or_default(),
                )?;
            }
            store.account_secret(&account_id, &field)
        })
    })
    .await
}

#[tauri::command]
pub async fn accounts_export_cookies(
    state: State<'_, Arc<AppState>>,
    account_ids: Vec<String>,
    password: Option<String>,
) -> Result<String> {
    let password = password.map(Zeroizing::new);
    if account_ids.is_empty() || account_ids.len() > 100 {
        return Err(AppError::InvalidInput(
            "Export between one and one hundred accounts at a time".into(),
        ));
    }
    blocking(state.inner().clone(), move |state| {
        state.with_store(|store| {
            if store.status().protected {
                store.unlock(
                    password
                        .as_ref()
                        .map(|value| value.as_str())
                        .unwrap_or_default(),
                )?;
            }
            account_ids
                .iter()
                .map(|account_id| store.account_secret(account_id, "cookie"))
                .collect::<Result<Vec<_>>>()
                .map(|cookies| cookies.join("\n"))
        })
    })
    .await
}

#[tauri::command]
pub async fn performance_parse(text: String) -> Result<ProfilePreview> {
    performance::parse(&text)
}

#[tauri::command]
pub async fn performance_apply(
    state: State<'_, Arc<AppState>>,
    profile: PerformanceProfile,
) -> Result<()> {
    blocking(state.inner().clone(), move |state| {
        state.with_store(|store| performance::apply(store, profile))?;
        state
            .events
            .emit("config-changed", json!({"key":"robloxSettings"}));
        crate::services::client_controls::refresh(&state, true)?;
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn performance_export(state: State<'_, Arc<AppState>>) -> Result<String> {
    blocking(state.inner().clone(), move |state| {
        state.with_store(|store| performance::export(store))
    })
    .await
}

#[tauri::command]
pub async fn catalog_query(
    state: State<'_, Arc<AppState>>,
    operation: String,
    query: Option<String>,
    limit: Option<u32>,
    offset: Option<u32>,
    ids: Option<Vec<i64>>,
) -> Result<Value> {
    blocking(state.inner().clone(), move |state| state.with_catalog(|catalog| match operation.as_str() {
        "status" => Ok(json!({"exists":true,"downloading":false,"error":null,"itemCount":catalog.count()?})),
        "count" => Ok(json!(catalog.count()?)),
        "search" => Ok(json!(catalog.search(query.as_deref().unwrap_or_default(), limit.unwrap_or(50), offset.unwrap_or(0))?)),
        "all" => Ok(json!(catalog.search("", 50_000, 0)?)),
        "item" => Ok(catalog.item(ids.as_ref().and_then(|ids| ids.first()).copied().ok_or_else(|| AppError::InvalidInput("An asset ID is required".into()))?)?.unwrap_or(Value::Null)),
        "sales" => catalog.sales(&ids.unwrap_or_default()),
        _ => Err(AppError::InvalidInput("Unknown catalog operation".into())),
    })).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::paths::AppPaths;

    #[test]
    fn generic_config_edits_cannot_replace_or_remove_macro_records() {
        let directory = tempfile::tempdir().unwrap();
        let mut store = ConfigStore::open(AppPaths {
            data: directory.path().join("data"),
            roblox_logs: directory.path().join("logs"),
            legacy_configs: vec![],
            isolated: true,
        })
        .unwrap();
        let recording = json!({"id":"saved","actions":[{"kind":"wait","durationMs":100}]});
        let saved = json!([recording, {"kind":"reporting"}, {"kind":"preferences"}]);
        store.write("macros", saved.clone()).unwrap();

        assert!(matches!(
            write_config_section(&mut store, "macros", json!([])),
            Err(AppError::InvalidInput(_))
        ));
        assert!(
            store
                .edit_list("macros", "remove", recording.clone())
                .is_err()
        );
        assert_eq!(store.read("macros").unwrap(), saved);
        assert_eq!(public_macro_records(saved).unwrap(), json!([recording]));

        write_config_section(&mut store, "sidebarCollapsed", json!(true)).unwrap();
        assert_eq!(store.read("sidebarCollapsed").unwrap(), json!(true));
    }
}
