use super::blocking;
use crate::error::{AppError, Result};
use crate::services::{backup, filesystem, logs};
use crate::state::AppState;
use serde_json::{Value, json};
use std::path::Path;
use std::sync::Arc;
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;
use zeroize::Zeroizing;

#[tauri::command]
pub async fn file_pick(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    purpose: String,
    suggested_name: Option<String>,
) -> Result<Option<String>> {
    blocking(state.inner().clone(), move |state| {
        let mut dialog = app.dialog().file();
        if let Some(name) = suggested_name {
            let name = Path::new(&name)
                .file_name()
                .and_then(|name| name.to_str())
                .unwrap_or("sentra-export");
            dialog = dialog.set_file_name(name);
        }
        let selected = match purpose.as_str() {
            "installation" => dialog
                .set_title("Select a Roblox installation folder")
                .blocking_pick_folder(),
            "backupImport" | "configImport" => dialog
                .add_filter("Sentra configuration or backup", &["json", "bak", "sentra"])
                .blocking_pick_file(),
            "backupExport" => dialog
                .add_filter("Encrypted Sentra backup", &["bak"])
                .blocking_save_file(),
            "diagnostics" => dialog
                .add_filter("Text report", &["txt"])
                .blocking_save_file(),
            "font" => dialog
                .add_filter("Font", &["ttf", "otf"])
                .blocking_pick_file(),
            "cursor" => dialog
                .add_filter("Cursor image", &["png"])
                .blocking_pick_file(),
            "macroModel" => dialog
                .add_filter("ONNX model", &["onnx"])
                .blocking_pick_file(),
            "assetSave" => dialog.blocking_save_file(),
            _ => {
                return Err(AppError::InvalidInput(
                    "Unknown file selection purpose".into(),
                ));
            }
        };
        let Some(selected) = selected else {
            return Ok(None);
        };
        let path = selected
            .into_path()
            .map_err(|_| AppError::InvalidInput("The selected item is not a local file".into()))?;
        let path = state.grant(&path)?;
        if purpose == "installation" {
            state
                .installations
                .lock()
                .map_err(|_| AppError::Internal("Installation state unavailable".into()))?
                .register_selected(&path)?;
        }
        Ok(Some(path.to_string_lossy().into()))
    })
    .await
}

#[tauri::command]
pub async fn logs_command(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    action: String,
    filename: Option<String>,
) -> Result<Value> {
    blocking(state.inner().clone(), move |state| {
        state.with_store(|store| store.require_unlocked())?;
        let directory = &state.paths.roblox_logs;
        match action.as_str() {
            "list" => Ok(json!(logs::list(directory)?)),
            "read" => Ok(json!(logs::read(
                directory,
                filename
                    .as_deref()
                    .ok_or_else(|| AppError::InvalidInput("Choose a log file".into()))?
            )?)),
            "delete" => {
                let filename =
                    filename.ok_or_else(|| AppError::InvalidInput("Choose a log file".into()))?;
                reject_active_log(&state, &filename)?;
                logs::remove(directory, &filename)?;
                Ok(json!(true))
            }
            "deleteAll" => {
                for log in logs::list(directory)? {
                    if reject_active_log(&state, &log.filename).is_ok() {
                        logs::remove(directory, &log.filename)?;
                    }
                }
                Ok(json!(true))
            }
            "open" => {
                let path = filesystem::contained_file(
                    directory,
                    filename
                        .as_deref()
                        .ok_or_else(|| AppError::InvalidInput("Choose a log file".into()))?,
                )?;
                app.opener()
                    .open_path(path.to_string_lossy(), None::<&str>)
                    .map_err(|error| AppError::Internal(error.to_string()))?;
                Ok(json!(true))
            }
            _ => Err(AppError::InvalidInput("Unknown log operation".into())),
        }
    })
    .await
}

fn reject_active_log(state: &AppState, filename: &str) -> Result<()> {
    let monitor = state
        .monitor
        .lock()
        .map_err(|_| AppError::Internal("Monitor state unavailable".into()))?;
    if monitor.sessions.iter().any(|session| {
        session.log_file.as_ref().is_some_and(|path| {
            Path::new(path)
                .file_name()
                .is_some_and(|name| name == filename)
        }) && matches!(
            session.status,
            crate::services::monitor::SessionStatus::Running
                | crate::services::monitor::SessionStatus::Starting
                | crate::services::monitor::SessionStatus::Restarting
                | crate::services::monitor::SessionStatus::Stopping
        )
    }) {
        return Err(AppError::PermissionDenied(
            "This log belongs to an active tracked client".into(),
        ));
    }
    Ok(())
}

#[tauri::command]
pub async fn backup_export(
    state: State<'_, Arc<AppState>>,
    account_ids: Vec<String>,
    password: String,
    path: Option<String>,
) -> Result<String> {
    let password = Zeroizing::new(password);
    blocking(state.inner().clone(), move |state| {
        let mut document = state.with_store(|store| store.backup_document())?;
        if !account_ids.is_empty() {
            document["accounts"]
                .as_array_mut()
                .ok_or_else(|| AppError::InvalidInput("Accounts are unavailable".into()))?
                .retain(|account| {
                    account["id"].as_str().is_some_and(|identifier| {
                        account_ids.iter().any(|candidate| candidate == identifier)
                    })
                });
        }
        let destination = if let Some(path) = path {
            state.require_grant(Path::new(&path))?
        } else {
            state
                .paths
                .data
                .join("Backups")
                .join(format!("sentra-{}.bak", uuid::Uuid::new_v4()))
        };
        filesystem::atomic_write(&destination, &backup::encode(&document, &password)?)?;
        Ok(destination.to_string_lossy().into())
    })
    .await
}

#[tauri::command]
pub async fn backup_import(
    state: State<'_, Arc<AppState>>,
    path: String,
    password: String,
    format: Option<String>,
) -> Result<Vec<Value>> {
    let password = Zeroizing::new(password);
    blocking(state.inner().clone(), move |state| {
        let path = state.require_grant(Path::new(&path))?;
        let bytes = filesystem::read_bounded(&path, 32 * 1024 * 1024)?;
        let document = match format.as_deref().unwrap_or("backup") {
            "backup" => backup::decode(&bytes, &password)?,
            "generated" => crate::services::legacy_generator::decode(&bytes)?,
            _ => {
                return Err(AppError::InvalidInput(
                    "Unknown account import format".into(),
                ));
            }
        };
        let mut accounts = document["accounts"].as_array().cloned().ok_or_else(|| {
            AppError::InvalidInput("Backup contains no account collection".into())
        })?;
        state.with_store(|store| {
            let existing = store.accounts()?;
            for account in &mut accounts {
                if format.as_deref() == Some("generated")
                    && let Some(saved) = existing.iter().find(|saved| {
                        saved["username"]
                            .as_str()
                            .zip(account["username"].as_str())
                            .is_some_and(|(left, right)| left.eq_ignore_ascii_case(right))
                    })
                {
                    let mut merged = saved.clone();
                    if let Some(password) = account.get("password") {
                        merged["password"] = password.clone();
                    }
                    if let Some(cookie) = account.get("cookie") {
                        merged["cookie"] = cookie.clone();
                    }
                    *account = merged;
                }
                if let Some(cookie) = account["cookie"]
                    .as_str()
                    .filter(|cookie| !cookie.starts_with("sentra-account:"))
                    .map(str::to_owned)
                {
                    let reference = store.remember_cookie(&cookie)?;
                    account["cookie"] = json!(reference);
                }
                if !account["id"].is_string() {
                    account["id"] = json!(uuid::Uuid::new_v4().to_string());
                }
                for field in ["username", "displayName", "userId", "notes", "avatarUrl"] {
                    if !account[field].is_string() {
                        account[field] = json!("");
                    }
                }
                if let Some(password) = account["password"].as_str() {
                    account["password"] = json!(store.remember_import_password(password)?);
                }
            }
            Ok(accounts)
        })
    })
    .await
}

#[tauri::command]
pub async fn diagnostics_get(state: State<'_, Arc<AppState>>) -> Result<String> {
    blocking(state.inner().clone(), move |state| {
        logs::diagnostics(&state.paths.roblox_logs)
    })
    .await
}

#[tauri::command]
pub async fn recent_places(state: State<'_, Arc<AppState>>) -> Result<Vec<String>> {
    blocking(state.inner().clone(), move |state| {
        let history = state.with_store(|store| store.read("serverHistory"))?;
        let mut identifiers = Vec::new();
        for visit in history.as_array().into_iter().flatten() {
            if let Some(identifier) = visit["placeId"]
                .as_i64()
                .filter(|identifier| *identifier > 0)
            {
                let identifier = identifier.to_string();
                if !identifiers.contains(&identifier) {
                    identifiers.push(identifier);
                }
            }
        }
        for log in logs::list(&state.paths.roblox_logs)?.into_iter().take(30) {
            let mut facts = crate::services::logwatch::LogFacts::default();
            let path = filesystem::contained_file(&state.paths.roblox_logs, &log.filename)?;
            if crate::services::logwatch::read_new(&path, 0, &mut facts, |_, _| {}).is_ok()
                && let Some(identifier) = facts.place_id.filter(|identifier| *identifier > 0)
            {
                let identifier = identifier.to_string();
                if !identifiers.contains(&identifier) {
                    identifiers.push(identifier);
                }
            }
        }
        identifiers.truncate(40);
        Ok(identifiers)
    })
    .await
}

#[tauri::command]
pub async fn network_log(state: State<'_, Arc<AppState>>, action: String) -> Result<Value> {
    blocking(state.inner().clone(), move |state| {
        state.with_store(|store| store.require_unlocked())?;
        state
            .http
            .capture
            .lock()
            .map_err(|_| AppError::Internal("Network capture state unavailable".into()))?
            .command(&state.paths.data, &action)
    })
    .await
}

#[tauri::command]
pub async fn file_save_text(
    state: State<'_, Arc<AppState>>,
    path: String,
    text: String,
) -> Result<()> {
    if text.len() > 1024 * 1024 {
        return Err(AppError::InvalidInput("Text export is too large".into()));
    }
    blocking(state.inner().clone(), move |state| {
        filesystem::atomic_write(&state.require_grant(Path::new(&path))?, text.as_bytes())
    })
    .await
}

#[tauri::command]
pub async fn file_download(
    state: State<'_, Arc<AppState>>,
    url: String,
    path: String,
) -> Result<()> {
    use base64::Engine;
    let destination = state.require_grant(Path::new(&path))?;
    let mut request = crate::services::http::HttpRequest::get(url);
    request.binary = true;
    let response = state.http.execute(request, None, false).await?;
    if !(200..300).contains(&response.status) {
        return Err(AppError::Network(format!(
            "Download failed with HTTP {}",
            response.status
        )));
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(response.body)
        .map_err(|_| AppError::Internal("Invalid download encoding".into()))?;
    blocking(state.inner().clone(), move |_| {
        filesystem::atomic_write(&destination, &bytes)
    })
    .await
}

#[tauri::command]
pub async fn installation_command(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    action: String,
    path: Option<String>,
    flags: Option<Value>,
    source: Option<String>,
) -> Result<Value> {
    blocking(state.inner().clone(), move |state| {
        state.with_store(|store| store.require_unlocked())?;
        let mut installations = state
            .installations
            .lock()
            .map_err(|_| AppError::Internal("Installation state unavailable".into()))?;
        if action == "list" {
            return Ok(json!(installations.discover(&state.paths.data)));
        }
        let path =
            path.ok_or_else(|| AppError::InvalidInput("Choose a Roblox installation".into()))?;
        if matches!(
            action.as_str(),
            "setFlags" | "restoreFlags" | "customizeFont" | "customizeCursor"
        ) {
            installations.ensure_mutation_allowed(
                &path,
                state.paths.isolated.then_some(state.paths.data.as_path()),
                matches!(action.as_str(), "setFlags" | "restoreFlags"),
            )?;
        }
        match action.as_str() {
            "getFlags" => installations.flags(&path),
            "setFlags" => {
                installations.set_flags(
                    &path,
                    &flags
                        .ok_or_else(|| AppError::InvalidInput("Fast Flags are required".into()))?,
                )?;
                Ok(Value::Null)
            }
            "launch" => {
                if state.paths.isolated {
                    return Err(AppError::PermissionDenied(
                        "Roblox launches are disabled in isolated test mode".into(),
                    ));
                }
                let installation = installations.resolve(&path)?;
                let target = if cfg!(target_os = "macos") {
                    installation.path
                } else {
                    installation.exe_path
                };
                app.opener()
                    .open_path(target, None::<&str>)
                    .map_err(|error| AppError::Internal(error.to_string()))?;
                Ok(Value::Null)
            }
            "open" => {
                let installation = installations.resolve(&path)?;
                app.opener()
                    .reveal_item_in_dir(installation.path)
                    .map_err(|error| AppError::Internal(error.to_string()))?;
                Ok(Value::Null)
            }
            "restoreFlags" => {
                installations.restore_flags(&path)?;
                Ok(Value::Null)
            }
            "customizeFont" | "customizeCursor" => {
                let source =
                    state.require_grant(Path::new(source.as_deref().ok_or_else(|| {
                        AppError::InvalidInput("Choose a customization file".into())
                    })?))?;
                installations.customize(
                    &path,
                    &source,
                    if action == "customizeFont" {
                        "font"
                    } else {
                        "cursor"
                    },
                )?;
                Ok(Value::Null)
            }
            _ => Err(AppError::Unsupported(
                "This installation operation has not been enabled in the native build".into(),
            )),
        }
    })
    .await
}

#[tauri::command]
pub async fn installation_versions(state: State<'_, Arc<AppState>>) -> Result<Vec<Value>> {
    state.with_store(|store| store.require_unlocked())?;
    let types = if cfg!(target_os = "macos") {
        ["MacPlayer", "MacStudio"]
    } else {
        ["WindowsPlayer", "WindowsStudio64"]
    };
    let mut versions = Vec::new();
    for binary_type in types {
        let response = state
            .http
            .execute(
                crate::services::http::HttpRequest::get(format!(
                    "https://clientsettings.roblox.com/v2/client-version/{binary_type}/channel/LIVE"
                )),
                None,
                false,
            )
            .await?
            .json()?;
        let version = response["version"]
            .as_str()
            .ok_or_else(|| AppError::Network("Roblox did not return a release version".into()))?;
        let upload = response["clientVersionUpload"].as_str().ok_or_else(|| {
            AppError::Network("Roblox did not return a release identifier".into())
        })?;
        versions.push(json!({"binaryType":binary_type,"version":version,"upload":upload}));
    }
    Ok(versions)
}
