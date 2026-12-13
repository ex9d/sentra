use super::blocking;
use crate::error::{AppError, Result};
use crate::services::processes::ProcessInfo;
use crate::state::AppState;
use serde_json::{Value, json};
use std::sync::Arc;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_opener::OpenerExt;

#[tauri::command]
pub async fn processes_get(state: State<'_, Arc<AppState>>) -> Result<Vec<ProcessInfo>> {
    blocking(state.inner().clone(), move |state| {
        Ok(state
            .processes
            .lock()
            .map_err(|_| AppError::Internal("Process state unavailable".into()))?
            .snapshot())
    })
    .await
}

#[tauri::command]
pub async fn system_open_url(app: AppHandle, url: String) -> Result<()> {
    let parsed =
        url::Url::parse(&url).map_err(|_| AppError::InvalidInput("Invalid external URL".into()))?;
    if parsed.scheme() != "https"
        || parsed.host_str().is_none()
        || !parsed.username().is_empty()
        || parsed.password().is_some()
        || url.len() > 8192
    {
        return Err(AppError::PermissionDenied(
            "Only HTTPS web links can be opened externally".into(),
        ));
    }
    app.opener()
        .open_url(parsed.to_string(), None::<&str>)
        .map_err(|error| AppError::Internal(error.to_string()))
}

#[tauri::command]
pub async fn system_focus(app: AppHandle) -> Result<()> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| AppError::Internal("Main window is unavailable".into()))?;
    window
        .show()
        .map_err(|error| AppError::Internal(error.to_string()))?;
    window
        .set_focus()
        .map_err(|error| AppError::Internal(error.to_string()))
}

#[tauri::command]
pub async fn system_info(state: State<'_, Arc<AppState>>, kind: String) -> Result<Value> {
    match kind.as_str() {
        "hasConfig" => state.with_store(|store| {
            Ok(json!(
                store.settings()["onboardingCompleted"]
                    .as_bool()
                    .unwrap_or(store.existed())
            ))
        }),
        "network" => Ok(json!(state.http.entries())),
        "userAgents" => state.with_store(|store| {
            Ok(crate::services::user_agent::snapshot(
                &store.settings(),
                chrono::Utc::now().timestamp_millis(),
            ))
        }),
        "events" => Ok(json!(
            state
                .monitor
                .lock()
                .map_err(|_| AppError::Internal("Monitor state unavailable".into()))?
                .events
        )),
        "clearEvents" => {
            state
                .monitor
                .lock()
                .map_err(|_| AppError::Internal("Monitor state unavailable".into()))?
                .clear_events();
            Ok(Value::Null)
        }
        "updater" => Ok(
            json!({"status":"error","info":null,"progress":null,"error":"Automatic updates are not configured. Install updates from the project's trusted release channel.","configured":false}),
        ),
        _ => Err(AppError::InvalidInput(
            "Unknown system information request".into(),
        )),
    }
}

#[allow(
    clippy::too_many_arguments,
    reason = "Keep the existing flat Tauri window-command argument contract"
)]
#[tauri::command]
pub async fn window_command(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    action: String,
    session_id: Option<String>,
    pattern: Option<String>,
    spacing: Option<u32>,
    columns: Option<u32>,
    width: Option<u32>,
    height: Option<u32>,
) -> Result<Value> {
    state.with_store(|store| store.require_unlocked())?;
    if state.paths.isolated {
        return Err(AppError::PermissionDenied(
            "Client-window control is disabled in isolated test mode".into(),
        ));
    }
    if ["focus", "minimize", "restore", "minimizeAll", "restoreAll"].contains(&action.as_str()) {
        return blocking(state.inner().clone(), move |state| {
            let all = action.ends_with("All");
            let sessions = state
                .monitor
                .lock()
                .map_err(|_| AppError::Internal("Monitor state unavailable".into()))?
                .sessions
                .clone();
            let sessions: Vec<_> = sessions
                .iter()
                .filter(|session| {
                    matches!(
                        session.status,
                        crate::services::monitor::SessionStatus::Running
                            | crate::services::monitor::SessionStatus::Starting
                    ) && (all || Some(&session.id) == session_id.as_ref())
                })
                .collect();
            if sessions.is_empty() {
                return Err(AppError::InvalidInput(
                    "Choose a running tracked client".into(),
                ));
            }
            for session in &sessions {
                state.with_store(|store| store.require_unlocked())?;
                state
                    .processes
                    .lock()
                    .map_err(|_| AppError::Internal("Process state unavailable".into()))?
                    .verify(&session.process)?;
                if action == "focus" {
                    crate::services::windows::apply(session.process.pid, None)?;
                } else {
                    crate::services::windows::set_minimized(
                        session.process.pid,
                        action.starts_with("minimize"),
                    )?;
                }
            }
            Ok(json!({"success":true,"count":sessions.len()}))
        })
        .await;
    }
    if action != "tile" {
        return Err(AppError::InvalidInput(
            "Unknown client-window action".into(),
        ));
    }
    blocking(state.inner().clone(), move |state| {
        use crate::services::{monitor::SessionStatus, windows};

        let sessions = state
            .monitor
            .lock()
            .map_err(|_| AppError::Internal("Monitor state unavailable".into()))?
            .sessions
            .clone();
        let sessions: Vec<_> = sessions
            .iter()
            .filter(|session| {
                matches!(session.status, SessionStatus::Running | SessionStatus::Starting)
            })
            .collect();
        if sessions.is_empty() {
            return Ok(json!({
                "success": true,
                "message": "No tracked Roblox clients yet. Launch a client, then choose Arrange now."
            }));
        }
        let window = app
            .get_webview_window("main")
            .ok_or_else(|| AppError::Internal("Sentra window is unavailable".into()))?;
        let display = match window.current_monitor().map_err(|error| AppError::Internal(error.to_string()))? {
            Some(display) => display,
            None => window
                .primary_monitor()
                .map_err(|error| AppError::Internal(error.to_string()))?
                .ok_or_else(|| AppError::Internal("No display is available".into()))?,
        };
        // AppleScript takes screen points. Windows positioning uses physical pixels.
        let scale = if cfg!(target_os = "macos") {
            display.scale_factor()
        } else {
            1.0
        };
        let area = display.work_area();
        let position = area.position.to_logical::<i32>(scale);
        let size = area.size.to_logical::<i32>(scale);
        let bounds = windows::Frame {
            left: position.x,
            top: position.y,
            width: size.width,
            height: size.height,
        };
        let frames = windows::layout(
            sessions.len(),
            bounds,
            pattern.as_deref().unwrap_or("grid"),
            spacing.unwrap_or(10),
            columns,
            windows::Size {
                width: width.unwrap_or(0),
                height: height.unwrap_or(0),
            },
        )?;
        for (session, frame) in sessions.iter().zip(frames) {
            state.with_store(|store| store.require_unlocked())?;
            state
                .processes
                .lock()
                .map_err(|_| AppError::Internal("Process state unavailable".into()))?
                .verify(&session.process)?;
            windows::apply(session.process.pid, Some(frame))?;
        }
        Ok(json!({"success":true,"message":format!("Arranged {} tracked client windows",sessions.len())}))
    })
    .await
}
