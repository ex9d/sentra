use super::logwatch::{self, LogFacts};
use super::processes::ProcessInfo;
pub use super::session_cache::persist;
use crate::error::{AppError, Result};
use crate::models::LaunchTarget;
use crate::state::AppState;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::VecDeque;
use std::path::Path;
use std::sync::Arc;
use std::time::{Duration, UNIX_EPOCH};

const CLIENT_STARTUP_TIMEOUT_MS: i64 = 120_000;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LaunchRequest {
    pub account_id: String,
    pub target: LaunchTarget,
    pub install_path: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum SessionStatus {
    Starting,
    Running,
    Disconnected,
    Left,
    Crashed,
    Restarting,
    Stopping,
    Stopped,
    Failed,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    pub id: String,
    pub account_id: String,
    pub username: String,
    pub user_id: String,
    pub place_id: i64,
    pub job_id: Option<String>,
    pub process: ProcessInfo,
    pub tracker_id: i64,
    pub log_file: Option<String>,
    pub started_at: i64,
    pub status: SessionStatus,
    pub restart_count: u32,
    pub restart_attempts: u32,
    pub last_error: Option<String>,
    pub retry_at: Option<i64>,
    pub anti_afk_enabled: bool,
    pub last_anti_afk_at: Option<i64>,
    #[serde(skip)]
    pub request: LaunchRequest,
    #[serde(skip)]
    pub offset: u64,
    #[serde(skip)]
    pub facts: LogFacts,
    #[serde(skip)]
    pub history_job: Option<String>,
    #[serde(skip)]
    pub teleport_started_at: Option<i64>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct MonitorConfig {
    pub enabled: bool,
    pub auto_restart: bool,
    pub restart_delay_seconds: u64,
    pub max_restart_attempts: u32,
}

impl Default for MonitorConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            auto_restart: false,
            restart_delay_seconds: 10,
            max_restart_attempts: 3,
        }
    }
}

#[derive(Default)]
pub struct Monitor {
    pub sessions: Vec<Session>,
    pub events: VecDeque<serde_json::Value>,
    pending_events: VecDeque<serde_json::Value>,
    cache_error: Option<String>,
    pub anti_afk: super::anti_afk::Scheduler,
}

impl Monitor {
    pub fn timeout_restarts(&mut self, settings: &serde_json::Value, now: i64) -> Vec<String> {
        if settings["timeoutRelaunchEnabled"].as_bool() != Some(true) {
            return vec![];
        }
        let interval = settings["timeoutRelaunchSeconds"]
            .as_u64()
            .unwrap_or(3600)
            .clamp(60, 86400) as i64
            * 1000;
        let mut due = Vec::new();
        for session in &mut self.sessions {
            if session.status == SessionStatus::Running
                && session.facts.in_game
                && !session.facts.teleporting
                && now.saturating_sub(session.started_at) >= interval
            {
                session.status = SessionStatus::Restarting;
                session.retry_at = None;
                due.push((session.id.clone(), session.username.clone()));
            }
        }
        for (id, username) in &due {
            self.record(
                "session-restarting",
                id,
                username,
                "Scheduled client relaunch",
            );
        }
        due.into_iter().map(|(id, _)| id).collect()
    }

    pub fn add(&mut self, session: Session) {
        self.record(
            "session-started",
            &session.id,
            &session.username,
            "Roblox client started",
        );
        self.sessions.push(session);
        if self.sessions.len() > 200
            && let Some(index) = self.sessions.iter().position(|session| {
                matches!(
                    session.status,
                    SessionStatus::Stopped | SessionStatus::Left | SessionStatus::Failed
                )
            })
        {
            self.sessions.remove(index);
        }
    }

    pub fn record(&mut self, kind: &str, identifier: &str, username: &str, message: &str) {
        if self.events.len() >= 1000 {
            self.events.pop_front();
        }
        let event = json!({"timestamp":chrono::Utc::now().timestamp_millis(),"type":kind,"sessionId":identifier,"username":username,"message":message});
        self.events.push_back(event.clone());
        if self.pending_events.len() >= 1000 {
            self.pending_events.pop_front();
        }
        self.pending_events.push_back(event);
    }

    pub fn emit_events(&mut self, hub: &crate::events::EventHub) {
        for event in self.pending_events.drain(..) {
            hub.emit("watcher-event", event);
        }
    }

    pub fn clear_events(&mut self) {
        self.events.clear();
        self.pending_events.clear();
    }

    pub fn tick(
        &mut self,
        directory: &Path,
        processes: &[ProcessInfo],
        config: &MonitorConfig,
        now: i64,
    ) -> Vec<String> {
        let mut restarts = Vec::new();
        let mut changes = Vec::new();
        for session in &mut self.sessions {
            if matches!(
                session.status,
                SessionStatus::Stopped
                    | SessionStatus::Stopping
                    | SessionStatus::Left
                    | SessionStatus::Failed
                    | SessionStatus::Restarting
            ) {
                continue;
            }
            let process = processes.iter().find(|process| {
                session.process.started_at > 0
                    && !session.process.executable.is_empty()
                    && process.pid == session.process.pid
                    && process.started_at == session.process.started_at
                    && process.executable == session.process.executable
            });
            if let Some(process) = process {
                session.process = process.clone();
            }
            if session.log_file.is_none() {
                let since = UNIX_EPOCH + Duration::from_millis(session.started_at.max(0) as u64);
                session.log_file = logwatch::find_log(directory, session.tracker_id, since)
                    .map(|path| path.to_string_lossy().into());
            }
            if let Some(path) = &session.log_file
                && let Ok(offset) = logwatch::read_new(
                    Path::new(path),
                    session.offset,
                    &mut session.facts,
                    |_, _| {},
                )
            {
                session.offset = offset;
            }
            if let Some(place_id) = session.facts.place_id {
                session.place_id = place_id;
            }
            session.job_id = session.facts.job_id.clone();
            let previous = session.status.clone();
            // Joining clears the log's teleport flag before replication starts.
            // Keep that connection attempt's deadline across separate reads,
            // including a teleport and Joining arriving in the same read.
            let subsequent_join = !session.facts.in_game
                && !session.facts.disconnected
                && matches!(
                    previous,
                    SessionStatus::Running | SessionStatus::Disconnected
                );
            if subsequent_join && previous == SessionStatus::Disconnected {
                session.teleport_started_at = Some(now);
            }
            if session.facts.teleporting
                || subsequent_join
                || (session.teleport_started_at.is_some() && !session.facts.in_game)
            {
                let started_at = *session.teleport_started_at.get_or_insert(now);
                if now.saturating_sub(started_at) >= 60_000 {
                    session.facts.teleporting = false;
                    session.facts.disconnected = true;
                    session.facts.reason =
                        Some("The teleport did not reach another server within 60 seconds".into());
                }
            } else {
                session.teleport_started_at = None;
            }
            session.status = classify(process.is_some(), &session.facts);
            let startup_timed_out = session.status == SessionStatus::Starting
                && !session.facts.in_game
                && session.teleport_started_at.is_none()
                && now.saturating_sub(session.started_at) >= CLIENT_STARTUP_TIMEOUT_MS;
            if startup_timed_out {
                session.status = SessionStatus::Failed;
                session.last_error = Some(if session.log_file.is_none() {
                    "Roblox opened, but its launch log could not be found within 120 seconds. Complete any Roblox prompts and try again.".into()
                } else {
                    "Roblox did not finish joining the game within 120 seconds. Complete any Roblox prompts and try again.".into()
                });
            }
            let wrong_account = session
                .user_id
                .parse::<i64>()
                .ok()
                .filter(|expected| *expected > 0)
                .zip(session.facts.user_id)
                .is_some_and(|(expected, actual)| expected != actual);
            let wrong_launch = session
                .facts
                .browser_tracker_id
                .is_some_and(|actual| actual != session.tracker_id);
            if wrong_launch {
                session.status = SessionStatus::Failed;
                session.last_error = Some(
                    "The Roblox log belongs to a different launch. Close this client and start this account again.".into(),
                );
            }
            if wrong_account {
                session.status = SessionStatus::Failed;
                session.last_error = Some(
                    "Roblox signed in as another account. Close this client and sign in again."
                        .into(),
                );
            }
            if session.status == SessionStatus::Running {
                session.retry_at = None;
                session.last_error = None;
            }
            if !wrong_account
                && !wrong_launch
                && !startup_timed_out
                && session.status != previous
                && matches!(
                    session.status,
                    SessionStatus::Crashed | SessionStatus::Disconnected | SessionStatus::Failed
                )
            {
                session.last_error = Some(session.facts.reason.clone().unwrap_or_else(|| {
                    if session.facts.auth_failed {
                        "Roblox refused sign-in. Sign in again or complete Roblox's security prompt.".into()
                    } else if session.facts.challenged {
                        "Roblox requires a security check. Complete its prompt before starting again.".into()
                    } else if process.is_none() {
                        "Roblox process exited".into()
                    } else {
                        "Roblox connection ended".into()
                    }
                }));
            }
            if config.enabled
                && config.auto_restart
                && matches!(
                    session.status,
                    SessionStatus::Crashed | SessionStatus::Disconnected
                )
            {
                if session.restart_attempts >= config.max_restart_attempts.min(10) {
                    session.status = SessionStatus::Failed;
                    session.last_error = Some(
                        "Automatic restart limit reached. Restart manually when ready.".into(),
                    );
                    session.retry_at = None;
                } else {
                    let retry_at = *session.retry_at.get_or_insert_with(|| {
                        now + retry_delay(config.restart_delay_seconds, session.restart_attempts)
                            as i64
                            * 1000
                    });
                    if now >= retry_at {
                        session.restart_attempts += 1;
                        session.status = SessionStatus::Restarting;
                        restarts.push(session.id.clone());
                    }
                }
            } else {
                session.retry_at = None;
            }
            if session.status != previous {
                let kind = match session.status {
                    SessionStatus::Crashed
                    | SessionStatus::Disconnected
                    | SessionStatus::Restarting => "session-crashed",
                    SessionStatus::Failed => "error",
                    SessionStatus::Stopped | SessionStatus::Left => "session-stopped",
                    _ => "session-started",
                };
                changes.push((
                    kind,
                    session.id.clone(),
                    session.username.clone(),
                    session
                        .last_error
                        .clone()
                        .unwrap_or_else(|| "Client status changed".into()),
                ));
            }
        }
        for (kind, identifier, username, message) in changes {
            self.record(kind, &identifier, &username, &message);
        }
        restarts
    }
}

pub fn classify(alive: bool, facts: &LogFacts) -> SessionStatus {
    if facts.left || facts.replaced {
        return SessionStatus::Left;
    }
    if facts.auth_failed || facts.challenged {
        return SessionStatus::Failed;
    }
    if !alive {
        return SessionStatus::Crashed;
    }
    if facts.teleporting {
        return SessionStatus::Starting;
    }
    if facts.disconnected {
        return SessionStatus::Disconnected;
    }
    if facts.in_game {
        SessionStatus::Running
    } else {
        SessionStatus::Starting
    }
}

pub fn retry_delay(base: u64, attempt: u32) -> u64 {
    base.clamp(1, 300)
        .saturating_mul(1u64 << attempt.min(8))
        .min(300)
}

pub fn persist_or_report(state: &AppState) {
    let result = persist(state);
    let Ok(mut monitor) = state.monitor.lock() else {
        return;
    };
    match result {
        Ok(()) => monitor.cache_error = None,
        Err(error) => {
            let message = format!("Client tracking could not be saved: {error}");
            if monitor.cache_error.as_deref() != Some(&message) {
                tracing::warn!("{message}");
                monitor.record("error", "", "", &message);
                monitor.emit_events(&state.events);
                monitor.cache_error = Some(message);
            }
        }
    }
}

pub fn spawn(state: Arc<AppState>) {
    tokio::spawn(async move {
        let (changes, mut receiver) = tokio::sync::mpsc::channel(1);
        let mut watcher =
            notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
                if event.is_ok() {
                    let _ = changes.try_send(());
                }
            })
            .ok();
        if let Some(watcher) = watcher.as_mut() {
            use notify::Watcher;
            let _ = watcher.watch(
                &state.paths.roblox_logs,
                notify::RecursiveMode::NonRecursive,
            );
        }
        loop {
            let active = state
                .monitor
                .lock()
                .map(|monitor| {
                    monitor.sessions.iter().any(|session| {
                        !matches!(
                            session.status,
                            SessionStatus::Stopped | SessionStatus::Left | SessionStatus::Failed
                        )
                    })
                })
                .unwrap_or(false);
            tokio::select! {
                _ = state.cancellation.cancelled() => break,
                _ = tokio::time::sleep(Duration::from_secs(if active { 3 } else { 30 })) => {},
                Some(()) = receiver.recv() => { tokio::time::sleep(Duration::from_millis(150)).await; },
            }
            let task_state = state.clone();
            let result = tokio::task::spawn_blocking(move || update(&task_state)).await;
            if let Ok(Ok(restarts)) = result {
                for (identifier, reason) in restarts {
                    if state.cancellation.is_cancelled() {
                        break;
                    }
                    let state = state.clone();
                    tokio::spawn(async move {
                        super::launcher::restart(state, identifier, reason).await;
                    });
                }
            }
        }
    });
}

fn update(state: &AppState) -> Result<Vec<(String, super::launcher::RestartReason)>> {
    let locked = state
        .with_store(|store| Ok(store.idle_lock()))
        .unwrap_or(false);
    if locked {
        state.events.emit("storage-changed", state.storage_status());
    }
    let mut config: MonitorConfig = state
        .with_store(|store| Ok(serde_json::from_value(store.read("watcherConfig")?)?))
        .unwrap_or_default();
    if state.storage_status().state != "ready" {
        config.auto_restart = false;
    }
    if !config.enabled {
        let _ = super::client_controls::release(state);
        if let Ok(mut monitor) = state.monitor.lock() {
            monitor.anti_afk.clear();
            for session in &mut monitor.sessions {
                session.retry_at = None;
            }
            state.events.emit("sessions-changed", &monitor.sessions);
        }
        return Ok(Vec::new());
    }
    let mut monitor = state
        .monitor
        .lock()
        .map_err(|_| AppError::Internal("Monitor state is unavailable".into()))?;
    if monitor.sessions.is_empty() {
        drop(monitor);
        let _ = super::client_controls::release(state);
        return Ok(Vec::new());
    }
    let processes = state
        .processes
        .lock()
        .map_err(|_| AppError::Internal("Process state is unavailable".into()))?
        .snapshot();
    let mut restarts: Vec<_> = monitor
        .tick(
            &state.paths.roblox_logs,
            &processes,
            &config,
            chrono::Utc::now().timestamp_millis(),
        )
        .into_iter()
        .map(|id| (id, super::launcher::RestartReason::Recovery))
        .collect();
    if !state.paths.isolated
        && !state.cancellation.is_cancelled()
        && let Ok(settings) = state.with_store(|store| {
            store.require_unlocked()?;
            Ok(store.settings())
        })
    {
        restarts.extend(
            monitor
                .timeout_restarts(&settings, chrono::Utc::now().timestamp_millis())
                .into_iter()
                .map(|id| (id, super::launcher::RestartReason::Timed)),
        );
    }
    for session in &mut monitor.sessions {
        if session.status == SessionStatus::Running
            && session.facts.in_game
            && session.job_id.is_some()
            && session.history_job != session.job_id
        {
            let visit = json!({"id":uuid::Uuid::new_v4().to_string(),"accountId":session.account_id,"placeId":session.place_id,"jobId":session.job_id,"visitedAt":chrono::Utc::now().timestamp_millis()});
            if state
                .with_store(|store| {
                    store.update(|document| {
                        let mut history = document
                            .get("serverHistory")
                            .and_then(serde_json::Value::as_array)
                            .cloned()
                            .unwrap_or_default();
                        history.retain(|entry| {
                            entry["accountId"] != visit["accountId"]
                                || entry["jobId"] != visit["jobId"]
                        });
                        history.insert(0, visit);
                        history.truncate(200);
                        document["serverHistory"] = json!(history);
                        Ok(())
                    })
                })
                .is_ok()
            {
                session.history_job = session.job_id.clone();
            }
        }
    }
    monitor.emit_events(&state.events);
    state.events.emit("sessions-changed", &monitor.sessions);
    drop(monitor);
    let _ = super::client_controls::refresh(state, false);
    if state.storage_status().state == "ready" {
        // The transitions above are already committed in memory. A disk error must
        // not discard their restart work or leave a session stuck in Restarting.
        persist_or_report(state);
    }
    super::anti_afk::tick(state);
    Ok(restarts)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    pub(crate) fn session_fixture(identifier: &str) -> Session {
        Session {
            id: identifier.into(),
            account_id: "account".into(),
            username: "Fixture".into(),
            user_id: "123".into(),
            place_id: 1,
            job_id: None,
            process: ProcessInfo {
                pid: 42,
                started_at: 100,
                name: "RobloxPlayer".into(),
                executable: "/fixture/RobloxPlayer".into(),
                cpu_percent: 0.0,
                memory_bytes: 0,
            },
            tracker_id: 1000,
            log_file: None,
            started_at: 100_000,
            status: SessionStatus::Starting,
            restart_count: 0,
            restart_attempts: 0,
            last_error: None,
            retry_at: None,
            anti_afk_enabled: true,
            last_anti_afk_at: None,
            request: LaunchRequest {
                account_id: "account".into(),
                target: LaunchTarget::Place {
                    place_id: 1,
                    launch_data: None,
                },
                install_path: None,
            },
            offset: 0,
            facts: LogFacts::default(),
            history_job: None,
            teleport_started_at: None,
        }
    }

    #[test]
    fn timeout_relaunches_only_running_clients_once_and_does_not_spend_crash_retries() {
        let mut monitor = Monitor::default();
        for (index, status) in [
            SessionStatus::Running,
            SessionStatus::Starting,
            SessionStatus::Disconnected,
            SessionStatus::Stopped,
            SessionStatus::Failed,
        ]
        .into_iter()
        .enumerate()
        {
            let mut session = session_fixture(&index.to_string());
            session.status = status;
            session.facts.in_game = true;
            monitor.sessions.push(session);
        }
        let settings = json!({"timeoutRelaunchEnabled":true,"timeoutRelaunchSeconds":60});
        assert!(monitor.timeout_restarts(&settings, 159_999).is_empty());
        assert_eq!(monitor.timeout_restarts(&settings, 160_000), ["0"]);
        assert!(monitor.timeout_restarts(&settings, 260_000).is_empty());
        assert_eq!(monitor.sessions[0].restart_attempts, 0);
        assert_eq!(monitor.sessions[1].status, SessionStatus::Starting);
        monitor.sessions[0].status = SessionStatus::Running;
        monitor.sessions[0].facts.teleporting = true;
        assert!(monitor.timeout_restarts(&settings, 260_000).is_empty());
        monitor.sessions[0].facts.teleporting = false;
        assert!(
            monitor
                .timeout_restarts(&json!({"timeoutRelaunchEnabled":false}), i64::MAX)
                .is_empty()
        );
        assert!(
            monitor
                .timeout_restarts(
                    &json!({"timeoutRelaunchEnabled":true,"timeoutRelaunchSeconds":u64::MAX}),
                    200_000
                )
                .is_empty()
        );
    }

    #[test]
    fn client_cache_write_errors_are_reported_once_without_failing_the_live_operation() {
        let directory = tempfile::tempdir().unwrap();
        let state = AppState::new(super::super::paths::AppPaths {
            data: directory.path().into(),
            roblox_logs: directory.path().join("logs"),
            legacy_configs: vec![],
            isolated: true,
        })
        .unwrap();
        let mut receiver = state.events.subscribe();
        persist_or_report(&state);
        persist_or_report(&state);
        let event = receiver.try_recv().unwrap();
        assert_eq!(event.name, "watcher-event");
        assert!(
            event.payload["message"]
                .as_str()
                .unwrap()
                .contains("could not be saved")
        );
        assert!(receiver.try_recv().is_err());
        state.initialize();
        persist_or_report(&state);
        assert!(state.monitor.lock().unwrap().cache_error.is_none());
    }

    #[test]
    fn a_starting_client_fails_with_a_useful_reason_at_the_startup_deadline() {
        let directory = tempfile::tempdir().unwrap();
        for has_log in [false, true] {
            let mut session = session_fixture("fixture");
            if has_log {
                session.log_file = Some(
                    directory
                        .path()
                        .join("fixture.log")
                        .to_string_lossy()
                        .into(),
                );
            }
            let processes = vec![session.process.clone()];
            let mut monitor = Monitor::default();
            monitor.sessions.push(session);
            let config = MonitorConfig {
                auto_restart: true,
                ..MonitorConfig::default()
            };
            monitor.tick(directory.path(), &processes, &config, 219_999);
            assert_eq!(monitor.sessions[0].status, SessionStatus::Starting);
            assert!(
                monitor
                    .tick(directory.path(), &processes, &config, 220_000)
                    .is_empty()
            );
            assert_eq!(monitor.sessions[0].status, SessionStatus::Failed);
            let error = monitor.sessions[0].last_error.as_deref().unwrap();
            assert!(error.contains(if has_log { "joining" } else { "launch log" }));
            assert_eq!(monitor.sessions[0].retry_at, None);
            assert!(
                monitor
                    .tick(directory.path(), &processes, &config, 999_999)
                    .is_empty()
            );
        }
    }

    #[test]
    fn a_log_replaced_by_another_launch_is_never_ready_or_restarted() {
        let directory = tempfile::tempdir().unwrap();
        let mut session = session_fixture("fixture");
        session.facts.in_game = true;
        session.facts.browser_tracker_id = Some(session.tracker_id + 1);
        let processes = vec![session.process.clone()];
        let mut monitor = Monitor::default();
        monitor.sessions.push(session);
        let config = MonitorConfig {
            auto_restart: true,
            ..MonitorConfig::default()
        };
        assert!(
            monitor
                .tick(directory.path(), &processes, &config, 100_000)
                .is_empty()
        );
        assert_eq!(monitor.sessions[0].status, SessionStatus::Failed);
        assert!(
            monitor.sessions[0]
                .last_error
                .as_deref()
                .unwrap()
                .contains("different launch")
        );
    }

    #[test]
    fn failed_teleport_is_rejoinable_but_a_normal_teleport_has_time_to_finish() {
        let directory = tempfile::tempdir().unwrap();
        let mut session = session_fixture("fixture");
        session.facts.in_game = true;
        session.facts.teleporting = true;
        session.facts.disconnected = true;
        let processes = vec![session.process.clone()];
        let mut monitor = Monitor::default();
        monitor.sessions.push(session);
        let config = MonitorConfig {
            auto_restart: true,
            ..MonitorConfig::default()
        };
        assert!(
            monitor
                .tick(directory.path(), &processes, &config, 100_000)
                .is_empty()
        );
        assert_eq!(monitor.sessions[0].status, SessionStatus::Starting);
        monitor.tick(directory.path(), &processes, &config, 159_999);
        assert_eq!(monitor.sessions[0].status, SessionStatus::Starting);
        monitor.tick(directory.path(), &processes, &config, 160_000);
        assert_eq!(monitor.sessions[0].status, SessionStatus::Disconnected);
        assert_eq!(monitor.sessions[0].retry_at, Some(170_000));
        assert!(
            monitor.sessions[0]
                .last_error
                .as_deref()
                .unwrap()
                .contains("teleport")
        );
        assert_eq!(
            monitor.tick(directory.path(), &processes, &config, 170_000),
            ["fixture"]
        );
    }

    #[test]
    fn a_late_teleport_keeps_its_deadline_across_joining_until_replication() {
        use std::io::Write;

        for same_read in [false, true] {
            for succeeds in [false, true] {
                let directory = tempfile::tempdir().unwrap();
                let path = directory.path().join("fixture.log");
                let mut log = std::fs::File::create(&path).unwrap();
                let mut session = session_fixture("fixture");
                session.status = SessionStatus::Running;
                session.facts.in_game = true;
                session.log_file = Some(path.to_string_lossy().into());
                let processes = vec![session.process.clone()];
                let mut monitor = Monitor::default();
                monitor.sessions.push(session);
                let config = MonitorConfig::default();
                let started = 400_000;
                let joining = "x [FLog::Output] ! Joining game 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' place 1 at fixture";

                writeln!(
                    log,
                    "x [FLog::UgcExperienceController] UgcExperienceController: doTeleport"
                )
                .unwrap();
                if same_read {
                    writeln!(log, "{joining}").unwrap();
                }
                monitor.tick(directory.path(), &processes, &config, started);
                assert_eq!(monitor.sessions[0].status, SessionStatus::Starting);
                assert_eq!(monitor.sessions[0].teleport_started_at, Some(started));
                if !same_read {
                    writeln!(log, "{joining}").unwrap();
                    monitor.tick(directory.path(), &processes, &config, started + 10_000);
                }
                assert!(!monitor.sessions[0].facts.teleporting);
                assert!(!monitor.sessions[0].facts.in_game);
                assert_eq!(monitor.sessions[0].status, SessionStatus::Starting);
                assert_eq!(monitor.sessions[0].teleport_started_at, Some(started));
                monitor.tick(directory.path(), &processes, &config, started + 59_999);
                assert_eq!(monitor.sessions[0].status, SessionStatus::Starting);

                if succeeds {
                    writeln!(log, "x [FLog::Network] Replicator created: fixture").unwrap();
                }
                monitor.tick(directory.path(), &processes, &config, started + 60_000);
                if succeeds {
                    assert_eq!(monitor.sessions[0].status, SessionStatus::Running);
                    assert_eq!(monitor.sessions[0].teleport_started_at, None);
                    assert_eq!(monitor.sessions[0].last_error, None);
                } else {
                    assert_eq!(monitor.sessions[0].status, SessionStatus::Disconnected);
                    assert!(
                        monitor.sessions[0]
                            .last_error
                            .as_deref()
                            .unwrap()
                            .contains("teleport")
                    );
                }
            }
        }
    }

    #[test]
    fn a_successful_teleport_clears_the_deadline_and_old_connection_error() {
        let directory = tempfile::tempdir().unwrap();
        let mut session = session_fixture("fixture");
        session.status = SessionStatus::Disconnected;
        session.facts.in_game = true;
        session.teleport_started_at = Some(1);
        session.last_error = Some("Old disconnect".into());
        session.retry_at = Some(10);
        let processes = vec![session.process.clone()];
        let mut monitor = Monitor::default();
        monitor.sessions.push(session);
        assert!(
            monitor
                .tick(
                    directory.path(),
                    &processes,
                    &MonitorConfig::default(),
                    100_000
                )
                .is_empty()
        );
        assert_eq!(monitor.sessions[0].status, SessionStatus::Running);
        assert_eq!(monitor.sessions[0].retry_at, None);
        assert_eq!(monitor.sessions[0].last_error, None);
        assert_eq!(monitor.sessions[0].teleport_started_at, None);
    }

    #[test]
    fn disabling_auto_restart_discards_the_old_retry_deadline() {
        let directory = tempfile::tempdir().unwrap();
        let mut session = session_fixture("fixture");
        session.status = SessionStatus::Crashed;
        session.retry_at = Some(1);
        let mut monitor = Monitor::default();
        monitor.sessions.push(session);
        monitor.tick(directory.path(), &[], &MonitorConfig::default(), 100_000);
        assert_eq!(monitor.sessions[0].retry_at, None);
        let config = MonitorConfig {
            auto_restart: true,
            ..MonitorConfig::default()
        };
        assert!(
            monitor
                .tick(directory.path(), &[], &config, 100_001)
                .is_empty()
        );
        assert_eq!(monitor.sessions[0].retry_at, Some(110_001));
        assert_eq!(monitor.sessions[0].restart_attempts, 0);
    }

    #[test]
    fn a_client_signed_in_as_another_user_is_not_recorded_as_running_or_restarted() {
        let directory = tempfile::tempdir().unwrap();
        let mut session = session_fixture("fixture");
        session.facts.in_game = true;
        session.facts.user_id = Some(456);
        let processes = vec![session.process.clone()];
        let mut monitor = Monitor::default();
        monitor.sessions.push(session);
        let config = MonitorConfig {
            auto_restart: true,
            ..MonitorConfig::default()
        };
        assert!(
            monitor
                .tick(directory.path(), &processes, &config, 100_000)
                .is_empty()
        );
        assert_eq!(monitor.sessions[0].status, SessionStatus::Failed);
        assert!(
            monitor.sessions[0]
                .last_error
                .as_deref()
                .unwrap()
                .contains("another account")
        );
        assert_eq!(monitor.sessions[0].retry_at, None);
    }

    #[test]
    fn recorded_events_are_forwarded_once_and_cleared_together() {
        let mut monitor = Monitor::default();
        let events = crate::events::EventHub::default();
        let mut receiver = events.subscribe();
        monitor.record("session-started", "fixture", "Fixture", "Started");
        monitor.emit_events(&events);
        let event = receiver.try_recv().unwrap();
        assert_eq!(event.name, "watcher-event");
        assert_eq!(event.payload["message"], "Started");
        monitor.emit_events(&events);
        assert!(receiver.try_recv().is_err());
        monitor.record("session-stopped", "fixture", "Fixture", "Stopped");
        monitor.clear_events();
        monitor.emit_events(&events);
        assert!(monitor.events.is_empty());
        assert!(receiver.try_recv().is_err());
    }

    #[test]
    fn deliberate_exits_auth_failures_and_teleports_are_not_crash_retries() {
        let mut facts = LogFacts::default();
        facts.left = true;
        assert_eq!(classify(false, &facts), SessionStatus::Left);
        facts.left = false;
        facts.auth_failed = true;
        assert_eq!(classify(true, &facts), SessionStatus::Failed);
        facts.auth_failed = false;
        facts.teleporting = true;
        facts.disconnected = true;
        assert_eq!(classify(true, &facts), SessionStatus::Starting);
    }

    #[test]
    fn retry_backoff_is_bounded_even_for_untrusted_settings() {
        assert_eq!(
            [0, 1, 2, 20].map(|attempt| retry_delay(10, attempt)),
            [10, 20, 40, 300]
        );
        assert_eq!(retry_delay(u64::MAX, u32::MAX), 300);
    }
}
