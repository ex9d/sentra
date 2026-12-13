use super::blocking;
use crate::error::{AppError, Result};
use crate::services::installer::{Installer, managed_directory};
use crate::state::AppState;
use serde_json::{Value, json};
use std::path::Path;
use std::sync::Arc;
use tauri::State;

#[tauri::command]
pub async fn installation_manage(
    state: State<'_, Arc<AppState>>,
    action: String,
    version: Option<String>,
    id: Option<String>,
    path: Option<String>,
) -> Result<Value> {
    state.with_store(|store| store.require_unlocked())?;
    match action.as_str() {
        "status" => Ok(json!(state.installer.status()?)),
        "install" => Ok(json!(Installer::start(
            state.inner().clone(),
            version.ok_or_else(|| AppError::InvalidInput("Choose a version to install".into()))?
        )?)),
        "cancel" => {
            state.installer.cancel(id.as_deref().ok_or_else(|| {
                AppError::InvalidInput("Choose the active installation".into())
            })?)?;
            Ok(Value::Null)
        }
        "remove" => {
            let _launch = state.launch_gate.lock().await;
            blocking(state.inner().clone(), move |state| {
                if state.installer.status()?.is_some_and(|progress| {
                    ["preparing", "downloading", "extracting", "verifying"]
                        .contains(&progress.stage.as_str())
                }) {
                    return Err(AppError::InvalidInput(
                        "Wait for the active installation before removing another version".into(),
                    ));
                }
                let path = path.ok_or_else(|| {
                    AppError::InvalidInput("Choose a managed installation".into())
                })?;
                let installation = state
                    .installations
                    .lock()
                    .map_err(|_| AppError::Internal("Installation state unavailable".into()))?
                    .resolve(&path)?;
                let directory =
                    managed_directory(&state.paths.data, Path::new(&installation.path))?;
                if state
                    .processes
                    .lock()
                    .map_err(|_| AppError::Internal("Process state unavailable".into()))?
                    .snapshot()
                    .iter()
                    .any(|process| Path::new(&process.executable).starts_with(&directory))
                {
                    return Err(AppError::InvalidInput(
                        "Close this Roblox version before removing it".into(),
                    ));
                }
                let retired =
                    directory.with_file_name(format!(".sentra-removed-{}", uuid::Uuid::new_v4()));
                std::fs::rename(&directory, &retired)?;
                let saved = state.with_store(|store| {
                    if store.read("settings")?["defaultInstallationPath"] == installation.path {
                        store.write("settings", json!({"defaultInstallationPath":null}))?;
                    }
                    Ok(())
                });
                if let Err(error) = saved {
                    std::fs::rename(&retired, &directory)?;
                    return Err(error);
                }
                std::fs::remove_dir_all(retired)?;
                state
                    .events
                    .emit("config-changed", json!({"key":"settings"}));
                Ok(Value::Null)
            })
            .await
        }
        _ => Err(AppError::InvalidInput(
            "Unknown managed-installation action".into(),
        )),
    }
}
