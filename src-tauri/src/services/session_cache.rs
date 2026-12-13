use crate::error::{AppError, Result};
use crate::services::logwatch::LogFacts;
use crate::services::monitor::{LaunchRequest, Session, SessionStatus};
use crate::services::processes::ProcessInfo;
use crate::state::AppState;
use serde::{Deserialize, Serialize};
use serde_json::json;

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SavedSession {
    id: String,
    request: LaunchRequest,
    process: ProcessInfo,
    tracker_id: i64,
    started_at: i64,
    restart_attempts: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    restart_count: Option<u32>,
    #[serde(default)]
    anti_afk_disabled: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    failure: Option<String>,
}

impl SavedSession {
    fn restart_count(&self) -> u32 {
        // Older caches only stored attempts and used them for the display as
        // well. Preserve that value when the original success count is unknown.
        self.restart_count.unwrap_or(self.restart_attempts)
    }
}

pub fn restore(state: &AppState) -> Result<()> {
    let saved = state.with_store(|store| store.session_cache())?;
    let saved: Vec<SavedSession> = serde_json::from_value(saved).map_err(|_| {
        AppError::RecoveryRequired(
            "Saved client tracking is invalid; account data was not changed".into(),
        )
    })?;
    if saved.len() > 200 {
        return Err(AppError::InvalidInput(
            "Too many saved client sessions".into(),
        ));
    }
    let accounts = state.with_store(|store| store.accounts())?;
    let processes = state
        .processes
        .lock()
        .map_err(|_| AppError::Internal("Process state unavailable".into()))?
        .snapshot();
    let mut monitor = state
        .monitor
        .lock()
        .map_err(|_| AppError::Internal("Monitor state unavailable".into()))?;
    for saved in saved {
        let Some(process) = processes.iter().find(|process| {
            process.pid == saved.process.pid
                && process.started_at > 0
                && process.started_at == saved.process.started_at
                && process.executable == saved.process.executable
        }) else {
            continue;
        };
        let Some(account) = accounts
            .iter()
            .find(|account| account["id"] == saved.request.account_id)
        else {
            continue;
        };
        if monitor
            .sessions
            .iter()
            .any(|session| session.id == saved.id || session.process.pid == process.pid)
        {
            continue;
        }
        let place_id = match &saved.request.target {
            crate::models::LaunchTarget::Place { place_id, .. }
            | crate::models::LaunchTarget::Server { place_id, .. }
            | crate::models::LaunchTarget::PrivateLink { place_id, .. }
            | crate::models::LaunchTarget::PrivateAccess { place_id, .. } => *place_id,
            _ => 0,
        };
        let restart_count = saved.restart_count();
        monitor.add(Session {
            id: saved.id,
            account_id: saved.request.account_id.clone(),
            request: saved.request,
            process: process.clone(),
            tracker_id: saved.tracker_id,
            started_at: saved.started_at,
            username: account["username"].as_str().unwrap_or_default().into(),
            user_id: account["userId"].as_str().unwrap_or_default().into(),
            place_id,
            job_id: None,
            log_file: None,
            status: if saved.failure.is_some() {
                SessionStatus::Failed
            } else {
                SessionStatus::Starting
            },
            restart_count,
            restart_attempts: saved.restart_attempts,
            last_error: saved.failure,
            retry_at: None,
            anti_afk_enabled: !saved.anti_afk_disabled,
            last_anti_afk_at: None,
            offset: 0,
            facts: LogFacts::default(),
            history_job: None,
            teleport_started_at: None,
        });
    }
    monitor.emit_events(&state.events);
    state.events.emit("sessions-changed", &monitor.sessions);
    Ok(())
}

pub fn persist(state: &AppState) -> Result<()> {
    // Keep the snapshot and write under one monitor guard so a concurrent save
    // cannot overwrite a newer stop or untrack with an older snapshot.
    let monitor = state
        .monitor
        .lock()
        .map_err(|_| AppError::Internal("Monitor state unavailable".into()))?;
    let saved = monitor
        .sessions
        .iter()
        .filter(|session| {
            matches!(
                session.status,
                SessionStatus::Running
                    | SessionStatus::Starting
                    | SessionStatus::Restarting
                    | SessionStatus::Stopping
                    | SessionStatus::Disconnected
                    | SessionStatus::Failed
            )
        })
        .map(|session| {
            let mut process = session.process.clone();
            process.cpu_percent = 0.0;
            process.memory_bytes = 0;
            SavedSession {
                anti_afk_disabled: !session.anti_afk_enabled,
                id: session.id.clone(),
                request: session.request.clone(),
                process,
                tracker_id: session.tracker_id,
                started_at: session.started_at,
                restart_attempts: session.restart_attempts,
                restart_count: Some(session.restart_count),
                failure: match session.status {
                    SessionStatus::Stopping => Some(
                        "Sentra closed before confirming Roblox had stopped. Try stopping it again."
                            .into(),
                    ),
                    SessionStatus::Failed => Some(
                        session
                            .last_error
                            .clone()
                            .unwrap_or_else(|| "Manual restart required".into()),
                    ),
                    _ => None,
                },
            }
        })
        .collect::<Vec<_>>();
    let saved = json!(saved);
    state.with_store(|store| {
        if store.session_cache()? != saved {
            store.update(|document| {
                document["nativeSessions"] = saved;
                Ok(())
            })?;
        }
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::paths::AppPaths;

    #[test]
    fn a_failed_close_keeps_its_identity_and_error_in_the_cache() {
        let directory = tempfile::tempdir().unwrap();
        let state = AppState::new(AppPaths {
            data: directory.path().into(),
            roblox_logs: directory.path().join("logs"),
            legacy_configs: vec![],
            isolated: true,
        })
        .unwrap();
        state.initialize();
        let mut session = super::super::monitor::tests::session_fixture("failed-close");
        session.status = SessionStatus::Failed;
        session.restart_count = 6;
        session.restart_attempts = 2;
        session.last_error = Some("Could not close Roblox: OS refused termination".into());
        state.monitor.lock().unwrap().sessions.push(session.clone());
        persist(&state).unwrap();
        let value = state.with_store(|store| store.session_cache()).unwrap();
        let saved: Vec<SavedSession> = serde_json::from_value(value.clone()).unwrap();
        assert_eq!(saved.len(), 1);
        assert_eq!(saved[0].process.pid, session.process.pid);
        assert_eq!(saved[0].process.started_at, session.process.started_at);
        assert_eq!(saved[0].failure, session.last_error);
        assert_eq!(saved[0].restart_count(), 6);
        assert_eq!(saved[0].restart_attempts, 2);
        let mut old = value[0].clone();
        old.as_object_mut().unwrap().remove("failure");
        old.as_object_mut().unwrap().remove("restartCount");
        let old = serde_json::from_value::<SavedSession>(old).unwrap();
        assert_eq!(old.failure, None);
        assert_eq!(old.restart_count(), 2);
        state.monitor.lock().unwrap().sessions.clear();
        restore(&state).unwrap();
        assert!(
            state.monitor.lock().unwrap().sessions.is_empty(),
            "a failed-close cache must still reject stale process identities"
        );
    }

    #[test]
    fn stale_processes_are_not_restored_or_terminated() {
        let directory = tempfile::tempdir().unwrap();
        let state = AppState::new(AppPaths {
            data: directory.path().into(),
            roblox_logs: directory.path().join("logs"),
            legacy_configs: vec![],
            isolated: true,
        })
        .unwrap();
        state.initialize();
        persist(&state).unwrap();
        restore(&state).unwrap();
        assert!(state.monitor.lock().unwrap().sessions.is_empty());
    }
}
