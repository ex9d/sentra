//! Account-bound client preparation and health polling for Macro. Watcher's
//! settings never gate this path, and an unrelated PID is never adopted.
use super::{
    launcher, macro_bss, macro_preferences, macros,
    monitor::{LaunchRequest, Monitor, MonitorConfig, Session, SessionStatus},
    processes::ProcessInfo,
};
use crate::{
    error::{AppError, Result},
    models::LaunchTarget,
    state::AppState,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::{HashMap, HashSet},
    sync::{
        Arc, Mutex, OnceLock,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
    time::Duration,
};
use tokio_util::sync::CancellationToken;

const PREPARATION_TIMEOUT: Duration = Duration::from_secs(120);

#[derive(Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
enum PreparationPhase {
    Resolving,
    CheckingClient,
    Launching,
    WaitingForLog,
    WaitingForJoin,
    VerifyingAccount,
    Ready,
    Failed,
    Cancelled,
}
impl PreparationPhase {
    fn message(self) -> &'static str {
        match self {
            Self::Resolving => "Checking the account and game destination…",
            Self::CheckingClient => "Checking this account's Roblox client…",
            Self::Launching => "Opening Roblox for this account…",
            Self::WaitingForLog => "Waiting for this Roblox client's launch log…",
            Self::WaitingForJoin => "Waiting for Roblox to finish joining the game…",
            Self::VerifyingAccount => "Confirming the signed-in Roblox account…",
            Self::Ready => "Roblox is connected and ready.",
            Self::Failed => "Roblox could not be prepared.",
            Self::Cancelled => "Client preparation cancelled.",
        }
    }

    fn timeout_message(self, seconds: u64) -> String {
        let (failure, hint) = match self {
            Self::Resolving => (
                "Roblox account or destination checks did not finish",
                "Check your connection and try again.",
            ),
            Self::CheckingClient => (
                "Checking this account's client did not finish",
                "Check your Roblox windows and try again.",
            ),
            Self::Launching => (
                "Roblox launch did not finish",
                "Check your connection and any Roblox prompts before trying again.",
            ),
            Self::WaitingForLog => (
                "Roblox opened, but Sentra could not find this launch's log",
                "Complete any Roblox prompts and try again.",
            ),
            Self::VerifyingAccount => (
                "Roblox joined, but its signed-in account could not be confirmed",
                "Complete any Roblox prompts and try again.",
            ),
            _ => (
                "Roblox did not finish joining the selected game",
                "Complete any Roblox prompts and try again.",
            ),
        };
        format!("{failure} within {seconds} seconds. {hint}")
    }
}

struct PreparationProgress {
    events: crate::events::EventHub,
    id: u64,
    account_id: String,
    started: tokio::time::Instant,
    timeout: Duration,
    current: Mutex<(PreparationPhase, Option<String>)>,
    finished: AtomicBool,
}
impl PreparationProgress {
    fn new(events: crate::events::EventHub, guard: &PreparationGuard, timeout: Duration) -> Self {
        Self {
            events,
            id: guard.id,
            account_id: guard.account_id.clone(),
            started: tokio::time::Instant::now(),
            timeout,
            current: Mutex::new((PreparationPhase::Resolving, None)),
            finished: AtomicBool::new(false),
        }
    }

    fn emit(&self, phase: PreparationPhase, session_id: Option<&str>, message: &str) {
        let Ok(mut current) = self.current.lock() else {
            return;
        };
        if self.finished.load(Ordering::Acquire) {
            return;
        }
        let terminal = matches!(
            phase,
            PreparationPhase::Ready | PreparationPhase::Failed | PreparationPhase::Cancelled
        );
        if terminal {
            self.finished.store(true, Ordering::Release);
        }
        current.0 = phase;
        if let Some(id) = session_id {
            current.1 = Some(id.into());
        }
        self.events.emit(
            "macro-preparation-progress",
            serde_json::json!({
                "accountId": self.account_id,
                "preparationId": self.id,
                "phase": phase,
                "message": message,
                "elapsedMs": self.started.elapsed().as_millis() as u64,
                "timeoutMs": self.timeout.as_millis() as u64,
                "sessionId": current.1,
            }),
        );
    }

    fn phase(&self, phase: PreparationPhase, session_id: Option<&str>) {
        let changed = self.current.lock().is_ok_and(|current| {
            current.0 != phase || session_id.is_some_and(|id| current.1.as_deref() != Some(id))
        });
        if changed || phase == PreparationPhase::Resolving {
            self.emit(phase, session_id, phase.message());
        }
    }

    fn launch_stage(&self, stage: launcher::LaunchStage) {
        let message = match stage {
            launcher::LaunchStage::Queued => "Waiting for the Roblox launcher…",
            launcher::LaunchStage::CheckingInstallation => "Checking the Roblox installation…",
            launcher::LaunchStage::ResolvingDestination => "Resolving the launch destination…",
            launcher::LaunchStage::RequestingTicket => "Requesting a Roblox launch ticket…",
            launcher::LaunchStage::OpeningClient => "Opening Roblox for this account…",
            launcher::LaunchStage::ConfirmingProcess => "Confirming the new Roblox process…",
        };
        self.emit(PreparationPhase::Launching, None, message);
    }

    fn timeout_error(&self) -> AppError {
        let phase = self
            .current
            .lock()
            .map(|current| current.0)
            .unwrap_or(PreparationPhase::WaitingForJoin);
        AppError::Network(phase.timeout_message(self.timeout.as_secs()))
    }
}

struct PreparationTask<T>(tokio::task::JoinHandle<Result<T>>);
impl<T> Drop for PreparationTask<T> {
    fn drop(&mut self) {
        self.0.abort();
    }
}

/// The deadline surrounds every stage, including link resolution and queued
/// launches. Abort on drop prevents a cancelled IPC call continuing silently.
async fn bounded_preparation<T: Send + 'static>(
    timeout: Duration,
    cancellation: &CancellationToken,
    cancel: impl std::future::Future<Output = ()>,
    timeout_error: impl FnOnce() -> AppError,
    operation: impl std::future::Future<Output = Result<T>> + Send + 'static,
) -> Result<T> {
    let mut task = PreparationTask(tokio::spawn(operation));
    tokio::select! {
        biased;
        _ = cancel => { cancellation.cancel(); Err(AppError::Cancelled) },
        _ = tokio::time::sleep(timeout) => { cancellation.cancel(); Err(timeout_error()) },
        result = &mut task.0 => result.map_err(|_| AppError::Internal("Client preparation could not complete".into()))?,
    }
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Preparation {
    pub input: Option<String>,
    #[serde(default)]
    pub bss: bool,
    client: Option<ClientPin>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ClientPin {
    session_id: String,
    account_id: String,
    pid: u32,
    started_at: u64,
    executable: String,
    tracker_id: i64,
    user_id: String,
    place_id: i64,
    job_id: Option<String>,
}
impl ClientPin {
    fn validate(&self, session: &Session) -> Result<()> {
        if self.session_id != session.id
            || self.account_id != session.account_id
            || self.pid != session.process.pid
            || self.started_at == 0
            || self.started_at != session.process.started_at
            || self.executable.is_empty()
            || self.executable != session.process.executable
            || self.tracker_id != session.tracker_id
            || self.user_id != session.user_id
            || self.place_id != session.place_id
            || self.job_id != session.job_id
        {
            return Err(AppError::PermissionDenied(
                "The selected Roblox client or destination changed. Choose the client again before starting.".into(),
            ));
        }
        Ok(())
    }
}

pub fn validate_client_pin(session: &Session, value: Option<&Value>) -> Result<()> {
    if let Some(value) = value {
        let pin: ClientPin = serde_json::from_value(value.clone()).map_err(|_| {
            AppError::InvalidInput(
                "The selected Roblox client details are invalid. Choose it again.".into(),
            )
        })?;
        pin.validate(session)?;
    }
    Ok(())
}

static PREPARING: OnceLock<Mutex<HashMap<String, (u64, CancellationToken)>>> = OnceLock::new();
static PREPARATION_ID: AtomicU64 = AtomicU64::new(1);
struct PreparationGuard {
    account_id: String,
    id: u64,
    cancellation: CancellationToken,
}
impl PreparationGuard {
    fn acquire(account_id: &str, parent: &CancellationToken) -> Result<Self> {
        let mut active = PREPARING
            .get_or_init(Mutex::default)
            .lock()
            .map_err(|_| AppError::Internal("Client preparation state unavailable".into()))?;
        if active.contains_key(account_id) {
            return Err(AppError::Conflict("This account is already opening. Wait for that preparation to finish or cancel it first.".into()));
        }
        let id = PREPARATION_ID.fetch_add(1, Ordering::Relaxed);
        let cancellation = parent.child_token();
        active.insert(account_id.into(), (id, cancellation.clone()));
        Ok(Self {
            account_id: account_id.into(),
            id,
            cancellation,
        })
    }
}
impl Drop for PreparationGuard {
    fn drop(&mut self) {
        self.cancellation.cancel();
        if let Some(registry) = PREPARING.get()
            && let Ok(mut active) = registry.lock()
            && active
                .get(&self.account_id)
                .is_some_and(|(id, _)| *id == self.id)
        {
            active.remove(&self.account_id);
        }
    }
}
pub fn cancel_preparation(account_id: Option<&str>) -> Result<()> {
    let account_id = account_id.filter(|id| !id.is_empty()).ok_or_else(|| {
        AppError::InvalidInput("Choose the account whose start should be cancelled".into())
    })?;
    let active = PREPARING
        .get_or_init(Mutex::default)
        .lock()
        .map_err(|_| AppError::Internal("Client preparation state unavailable".into()))?;
    if let Some((_, token)) = active.get(account_id) {
        token.cancel();
    }
    Ok(())
}

fn same_process(expected: &ProcessInfo, current: &ProcessInfo) -> bool {
    expected.started_at > 0
        && !expected.executable.is_empty()
        && expected.pid == current.pid
        && expected.started_at == current.started_at
        && expected.executable == current.executable
}

/// Resolve an explicit account/client selection, or the original client of a
/// paused context. Never substitute a replacement process for an old runtime.
pub fn selected_running(
    sessions: &[Session],
    session_id: Option<&str>,
    account_id: Option<&str>,
    context_session: Option<&Session>,
) -> Result<Session> {
    if session_id.is_none() && account_id.is_none() && context_session.is_none() {
        return Err(AppError::InvalidInput(
            "Choose the account or macro runtime to focus".into(),
        ));
    }
    let mut candidates = sessions.iter().filter(|session| {
        session.status == SessionStatus::Running
            && session_id.is_none_or(|id| session.id == id)
            && account_id.is_none_or(|id| session.account_id == id)
            && context_session.is_none_or(|expected| {
                session.id == expected.id
                    && session.account_id == expected.account_id
                    && session.tracker_id == expected.tracker_id
                    && session.user_id == expected.user_id
                    && session.place_id == expected.place_id
                    && same_destination(session, &expected.request.target)
                    && same_process(&expected.process, &session.process)
            })
    });
    let selected = candidates.next().ok_or_else(|| {
        AppError::InvalidInput(
            "The selected account's Roblox client is no longer running. Start it again before continuing.".into(),
        )
    })?;
    if candidates.next().is_some() {
        return Err(AppError::InvalidInput(
            "Choose exactly one running Roblox client".into(),
        ));
    }
    if selected.process.started_at == 0 || selected.process.executable.is_empty() {
        return Err(AppError::PermissionDenied(
            "The selected Roblox process identity is unconfirmed. Close that client and open it again from Sentra.".into(),
        ));
    }
    Ok(selected.clone())
}

fn same_destination(session: &Session, target: &LaunchTarget) -> bool {
    match target {
        LaunchTarget::Place {
            place_id,
            launch_data: None,
        } => session.place_id == *place_id,
        LaunchTarget::Server { place_id, job_id } => {
            session.place_id == *place_id
                && (session.job_id.as_ref() == Some(job_id)
                    || (session.job_id.is_none() && session.request.target == *target))
        }
        LaunchTarget::Place { place_id, .. }
        | LaunchTarget::PrivateLink { place_id, .. }
        | LaunchTarget::PrivateAccess { place_id, .. } => {
            session.place_id == *place_id && session.request.target == *target
        }
        _ => session.request.target == *target,
    }
}

fn reusable(
    sessions: &[Session],
    processes: &[ProcessInfo],
    request: &LaunchRequest,
) -> Result<Option<Session>> {
    let mut candidates = sessions.iter().filter(|session| {
        session.account_id == request.account_id
            && processes
                .iter()
                .any(|process| same_process(&session.process, process))
    });
    let Some(session) = candidates.next() else {
        return Ok(None);
    };
    if candidates.next().is_some() {
        return Err(AppError::Conflict("This account has more than one known client. Close the extra client before starting a macro.".into()));
    }
    if !matches!(
        session.status,
        SessionStatus::Starting | SessionStatus::Running
    ) {
        return Err(AppError::InvalidInput("This account's client is open but disconnected or stopped. Close it before starting again.".into()));
    }
    if !same_destination(session, &request.target) {
        return Err(AppError::InvalidInput("This account is already open in another experience or server. Close it or use its current destination.".into()));
    }
    Ok(Some(session.clone()))
}

fn pinned_client(
    sessions: &[Session],
    processes: &[ProcessInfo],
    session_id: &str,
    account_id: &str,
) -> Result<Session> {
    let session = sessions
        .iter()
        .find(|session| session.id == session_id)
        .ok_or_else(|| {
            AppError::InvalidInput(
                "The selected Roblox client is no longer available. Choose another client before starting.".into(),
            )
        })?;
    if session.account_id != account_id {
        return Err(AppError::PermissionDenied(
            "The selected Roblox client belongs to another account. Choose this account's client before starting.".into(),
        ));
    }
    if !matches!(
        session.status,
        SessionStatus::Starting | SessionStatus::Running
    ) || !processes
        .iter()
        .any(|process| same_process(&session.process, process))
    {
        return Err(AppError::InvalidInput(
            "The selected Roblox client stopped or its process changed. Choose a running client before starting.".into(),
        ));
    }
    Ok(session.clone())
}

/// Update only clients owned by Macro. This deliberately does not schedule
/// Watcher restarts, timed relaunches, anti-AFK, or change Watcher configuration.
pub fn refresh(state: &AppState) -> Result<()> {
    let identifiers = state
        .macros
        .lock()
        .map_err(|_| AppError::Internal("Macro state unavailable".into()))?
        .client_ids();
    if identifiers.is_empty() || state.paths.isolated {
        return Ok(());
    }
    let mut monitor = state
        .monitor
        .lock()
        .map_err(|_| AppError::Internal("Client tracking unavailable".into()))?;
    let processes = state
        .processes
        .lock()
        .map_err(|_| AppError::Internal("Process tracking unavailable".into()))?
        .snapshot();
    let previous: HashMap<_, _> = monitor
        .sessions
        .iter()
        .map(|session| (session.id.clone(), session.status.clone()))
        .collect();
    let changed = refresh_sessions(
        &mut monitor.sessions,
        &identifiers,
        &state.paths.roblox_logs,
        &processes,
        chrono::Utc::now().timestamp_millis(),
    );
    if changed {
        let transitions: Vec<_> = monitor
            .sessions
            .iter()
            .filter(|session| previous.get(&session.id) != Some(&session.status))
            .map(|session| {
                let kind = match session.status {
                    SessionStatus::Crashed | SessionStatus::Disconnected => "session-crashed",
                    SessionStatus::Failed => "error",
                    SessionStatus::Stopped | SessionStatus::Left => "session-stopped",
                    _ => "session-started",
                };
                (
                    kind,
                    session.id.clone(),
                    session.username.clone(),
                    session
                        .last_error
                        .clone()
                        .unwrap_or_else(|| "Client status changed".into()),
                )
            })
            .collect();
        for (kind, id, username, message) in transitions {
            monitor.record(kind, &id, &username, &message);
        }
        monitor.emit_events(&state.events);
        state.events.emit("sessions-changed", &monitor.sessions);
    }
    let live: HashSet<_> = monitor
        .sessions
        .iter()
        .filter(|session| {
            matches!(
                session.status,
                SessionStatus::Starting | SessionStatus::Running | SessionStatus::Restarting
            )
        })
        .map(|session| session.id.clone())
        .collect();
    drop(monitor);
    state
        .macros
        .lock()
        .map_err(|_| AppError::Internal("Macro state unavailable".into()))?
        .retain_clients(&live);
    Ok(())
}

fn refresh_sessions(
    sessions: &mut [Session],
    identifiers: &HashSet<String>,
    directory: &std::path::Path,
    processes: &[ProcessInfo],
    now: i64,
) -> bool {
    let mut changed = false;
    for session in sessions
        .iter_mut()
        .filter(|session| identifiers.contains(&session.id))
    {
        let old_status = session.status.clone();
        let old_error = session.last_error.clone();
        let retry_at = session.retry_at;
        let mut health = Monitor::default();
        health.sessions.push(session.clone());
        health.tick(
            directory,
            processes,
            &MonitorConfig {
                enabled: false,
                auto_restart: false,
                ..MonitorConfig::default()
            },
            now,
        );
        let mut updated = health.sessions.pop().unwrap();
        // A separately enabled Watcher may already have a recovery scheduled.
        // Health polling must not keep resetting its countdown.
        if updated.status != SessionStatus::Running {
            updated.retry_at = retry_at;
        }
        changed |= old_status != updated.status || old_error != updated.last_error;
        *session = updated;
    }
    changed
}

async fn blocking<T: Send + 'static>(
    operation: impl FnOnce() -> Result<T> + Send + 'static,
) -> Result<T> {
    tokio::task::spawn_blocking(operation)
        .await
        .map_err(|_| AppError::Internal("Client preparation could not complete".into()))?
}

fn current(state: &AppState, id: &str) -> Result<Session> {
    state
        .monitor
        .lock()
        .map_err(|_| AppError::Internal("Client tracking unavailable".into()))?
        .sessions
        .iter()
        .find(|session| session.id == id)
        .cloned()
        .ok_or(AppError::Cancelled)
}

async fn cancelled(state: &AppState, generation: u64, cancellation: &CancellationToken) {
    loop {
        if cancellation.is_cancelled()
            || state.cancellation.is_cancelled()
            || generation != macros::emergency_generation()
        {
            return;
        }
        tokio::select! {
            _ = state.cancellation.cancelled() => return,
            _ = cancellation.cancelled() => return,
            _ = tokio::time::sleep(Duration::from_millis(100)) => {},
        }
    }
}

fn preparation_phase(expected: &Session, latest: &Session) -> Result<PreparationPhase> {
    if latest.id != expected.id
        || latest.account_id != expected.account_id
        || latest.tracker_id != expected.tracker_id
        || !same_process(&expected.process, &latest.process)
    {
        return Err(AppError::PermissionDenied(
            "The selected Roblox client identity changed. Start this account again before continuing.".into(),
        ));
    }
    if !matches!(
        latest.status,
        SessionStatus::Starting | SessionStatus::Running
    ) {
        return Err(AppError::InvalidInput(
            latest.last_error.clone().unwrap_or_else(|| {
                "The Roblox client stopped before the macro could start. Try again when ready."
                    .into()
            }),
        ));
    }
    if latest.log_file.is_none() || latest.facts.browser_tracker_id.is_none() {
        return Ok(PreparationPhase::WaitingForLog);
    }
    if latest.facts.browser_tracker_id != Some(expected.tracker_id) {
        return Err(AppError::PermissionDenied(
            "The Roblox launch log belongs to another client. Close this client and start this account again.".into(),
        ));
    }
    if latest.status == SessionStatus::Starting || latest.facts.place_id.is_none() {
        return Ok(PreparationPhase::WaitingForJoin);
    }
    if latest.place_id != expected.place_id || !same_destination(latest, &expected.request.target) {
        return Err(AppError::InvalidInput(
            "Roblox joined another experience or server. Choose the intended destination before starting.".into(),
        ));
    }
    let expected_user = expected.user_id.parse::<i64>().ok().filter(|id| *id > 0)
        .ok_or_else(|| AppError::InvalidInput(
            "This stored account has no confirmed Roblox user ID. Refresh the account in Accounts before starting.".into(),
        ))?;
    match latest.facts.user_id {
        None => Ok(PreparationPhase::VerifyingAccount),
        Some(actual) if actual == expected_user => Ok(PreparationPhase::Ready),
        Some(_) => Err(AppError::PermissionDenied(
            "Roblox signed in as another account. Close this client and sign in again.".into(),
        )),
    }
}

pub async fn prepare(
    state: Arc<AppState>,
    account_id: String,
    session_id: Option<String>,
    value: Option<Value>,
    generation: u64,
) -> Result<Session> {
    if state.paths.isolated {
        return Err(AppError::PermissionDenied(
            "Live Roblox launches are disabled in isolated app mode".into(),
        ));
    }
    let preparation: Preparation = value
        .map(serde_json::from_value)
        .transpose()?
        .unwrap_or_default();
    if session_id.as_ref().is_some_and(|id| id.trim().is_empty()) {
        return Err(AppError::InvalidInput(
            "Choose a valid Roblox client".into(),
        ));
    }
    if preparation.client.as_ref().is_some_and(|pin| {
        session_id.as_deref() != Some(pin.session_id.as_str()) || account_id != pin.account_id
    }) {
        return Err(AppError::InvalidInput(
            "The account and selected Roblox client do not match.".into(),
        ));
    }
    let input = preparation
        .input
        .filter(|input| !input.trim().is_empty())
        .unwrap_or_else(|| macro_bss::PLACE_ID.to_string());
    if input.len() > 8192 {
        return Err(AppError::InvalidInput(
            "Use a game ID or Roblox experience link shorter than 8192 characters".into(),
        ));
    }
    let preferences = state.with_store(|store| {
        store.require_unlocked()?;
        let records = store
            .read("macros")?
            .as_array()
            .cloned()
            .unwrap_or_default();
        macro_preferences::get(&records)
    })?;
    let timeout =
        Duration::from_secs(u64::from(preferences.load_timeout_seconds)).min(PREPARATION_TIMEOUT);
    let guard = PreparationGuard::acquire(&account_id, &state.cancellation)?;
    let progress = Arc::new(PreparationProgress::new(
        state.events.clone(),
        &guard,
        timeout,
    ));
    progress.phase(PreparationPhase::Resolving, None);
    let operation = prepare_inner(
        state.clone(),
        account_id,
        session_id,
        Preparation {
            input: Some(input),
            bss: preparation.bss,
            client: preparation.client,
        },
        generation,
        guard.cancellation.clone(),
        progress.clone(),
    );
    let result = bounded_preparation(
        timeout,
        &guard.cancellation,
        cancelled(&state, generation, &guard.cancellation),
        || progress.timeout_error(),
        operation,
    )
    .await;
    match &result {
        Ok(session) => progress.emit(
            PreparationPhase::Ready,
            Some(&session.id),
            PreparationPhase::Ready.message(),
        ),
        Err(AppError::Cancelled) => progress.emit(
            PreparationPhase::Cancelled,
            None,
            PreparationPhase::Cancelled.message(),
        ),
        Err(error) => progress.emit(PreparationPhase::Failed, None, &error.to_string()),
    }
    result
}

async fn prepare_inner(
    state: Arc<AppState>,
    account_id: String,
    session_id: Option<String>,
    preparation: Preparation,
    generation: u64,
    cancellation: CancellationToken,
    progress: Arc<PreparationProgress>,
) -> Result<Session> {
    let input = preparation
        .input
        .unwrap_or_else(|| macro_bss::PLACE_ID.to_string());
    let check = state.clone();
    let selected_account = account_id.clone();
    let expected_user_id = blocking(move || {
        check.with_store(|store| {
            store.require_unlocked()?;
            let accounts = store.accounts()?;
            let account = accounts.iter().find(|account| account["id"] == selected_account)
                .ok_or_else(|| AppError::InvalidInput(
                    "Choose a stored account in Accounts first".into(),
                ))?;
            account["userId"].as_str().and_then(|id| id.parse::<i64>().ok())
                .filter(|id| *id > 0)
                .ok_or_else(|| AppError::InvalidInput(
                    "Refresh this account in Accounts before starting; its Roblox user ID is unconfirmed.".into(),
                ))
        })
    })
    .await?;
    // Pin before destination resolution can wait on a network request. A
    // vanished or replaced selection must never trigger a replacement launch.
    let pinned = if let Some(id) = session_id {
        let lookup = state.clone();
        let selected_account = account_id.clone();
        Some(
            blocking(move || {
                let monitor = lookup
                    .monitor
                    .lock()
                    .map_err(|_| AppError::Internal("Client tracking unavailable".into()))?;
                let processes = lookup
                    .processes
                    .lock()
                    .map_err(|_| AppError::Internal("Process tracking unavailable".into()))?
                    .snapshot();
                let session = pinned_client(&monitor.sessions, &processes, &id, &selected_account)?;
                if let Some(pin) = preparation.client {
                    pin.validate(&session)?;
                }
                Ok(session)
            })
            .await?,
        )
    } else {
        None
    };
    let request = launcher::from_input(&state, &input, &account_id, None).await?;
    let resolved_join = if preparation.bss {
        let join = launcher::resolve(&state, &request).await?;
        if join.place_id() != macro_bss::PLACE_ID {
            return Err(AppError::InvalidInput(
                "Use a Bee Swarm Simulator game or private-server link for this macro.".into(),
            ));
        }
        // Launch the same destination we just validated. Share links do not
        // need another network resolution during the launch step.
        Some(join)
    } else {
        None
    };
    progress.phase(PreparationPhase::CheckingClient, None);
    let lookup = state.clone();
    let lookup_request = request.clone();
    let existing = blocking(move || {
        let monitor = lookup
            .monitor
            .lock()
            .map_err(|_| AppError::Internal("Client tracking unavailable".into()))?;
        let processes = lookup
            .processes
            .lock()
            .map_err(|_| AppError::Internal("Process tracking unavailable".into()))?
            .snapshot();
        let selected = if let Some(expected) = pinned {
            let session = pinned_client(&monitor.sessions, &processes, &expected.id, &lookup_request.account_id)?;
            if !same_process(&expected.process, &session.process)
                || session.tracker_id != expected.tracker_id
                || session.user_id != expected.user_id
            {
                return Err(AppError::PermissionDenied("The selected Roblox client identity changed. Choose the client again before starting.".into()));
            }
            if !same_destination(&session, &lookup_request.target) {
                return Err(AppError::InvalidInput("The selected client is in another experience or server. Choose its current destination or another client.".into()));
            }
            Some(session)
        } else {
            reusable(&monitor.sessions, &processes, &lookup_request)?
        };
        if selected.as_ref().is_some_and(|session| session.user_id.parse::<i64>().ok() != Some(expected_user_id)) {
            return Err(AppError::PermissionDenied("The selected Roblox client does not match the stored account. Close it and sign in again.".into()));
        }
        Ok(selected)
    })
    .await?;
    if cancellation.is_cancelled()
        || state.cancellation.is_cancelled()
        || generation != macros::emergency_generation()
    {
        return Err(AppError::Cancelled);
    }
    let session = if let Some(session) = existing {
        session
    } else {
        launcher::launch_with_progress(
            state.clone(),
            request,
            cancellation.clone(),
            resolved_join,
            |stage| progress.launch_stage(stage),
        )
        .await?
    };
    state
        .macros
        .lock()
        .map_err(|_| AppError::Internal("Macro state unavailable".into()))?
        .remember_client(&session);
    loop {
        if cancellation.is_cancelled()
            || state.cancellation.is_cancelled()
            || generation != macros::emergency_generation()
        {
            return Err(AppError::Cancelled);
        }
        let poll = state.clone();
        blocking(move || {
            poll.with_store(|store| store.require_unlocked())?;
            refresh(&poll)
        })
        .await?;
        let latest = current(&state, &session.id)?;
        let phase = preparation_phase(&session, &latest)?;
        if phase == PreparationPhase::Ready {
            return Ok(latest);
        }
        progress.phase(phase, Some(&session.id));
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
}

#[cfg(test)]
mod tests {
    use super::super::monitor::tests::session_fixture;
    use super::*;

    struct Dropped(Arc<AtomicBool>);
    impl Drop for Dropped {
        fn drop(&mut self) {
            self.0.store(true, Ordering::Release);
        }
    }

    #[tokio::test(start_paused = true)]
    async fn deadline_bounds_resolution_before_a_client_is_launched() {
        let token = CancellationToken::new();
        let cancelled = token.clone();
        let dropped = Arc::new(AtomicBool::new(false));
        let was_dropped = dropped.clone();
        let (entered, running) = tokio::sync::oneshot::channel();
        let task = tokio::spawn(async move {
            bounded_preparation(
                Duration::from_secs(120),
                &token,
                token.cancelled(),
                || AppError::Network("resolution timed out".into()),
                async move {
                    let _drop = Dropped(dropped);
                    let _ = entered.send(());
                    std::future::pending::<Result<()>>().await
                },
            )
            .await
        });
        running.await.unwrap();
        tokio::time::advance(Duration::from_secs(120)).await;
        assert!(
            matches!(task.await.unwrap(), Err(AppError::Network(message)) if message == "resolution timed out")
        );
        tokio::task::yield_now().await;
        assert!(cancelled.is_cancelled());
        assert!(was_dropped.load(Ordering::Acquire));
    }

    #[tokio::test(start_paused = true)]
    async fn cancellation_interrupts_any_preparation_stage_and_drops_its_work() {
        let token = CancellationToken::new();
        let cancelled = token.clone();
        let dropped = Arc::new(AtomicBool::new(false));
        let was_dropped = dropped.clone();
        let (entered, running) = tokio::sync::oneshot::channel();
        let task = tokio::spawn(async move {
            bounded_preparation(
                PREPARATION_TIMEOUT,
                &token,
                token.cancelled(),
                || AppError::Network("timeout".into()),
                async move {
                    let _drop = Dropped(dropped);
                    let _ = entered.send(());
                    std::future::pending::<Result<()>>().await
                },
            )
            .await
        });
        running.await.unwrap();
        cancelled.cancel();
        assert!(matches!(task.await.unwrap(), Err(AppError::Cancelled)));
        tokio::task::yield_now().await;
        assert!(was_dropped.load(Ordering::Acquire));
    }

    #[test]
    fn readiness_requires_the_owned_log_destination_and_signed_in_account() {
        let mut expected = session_fixture("chosen");
        expected.status = SessionStatus::Running;
        let mut latest = expected.clone();
        assert!(matches!(
            preparation_phase(&expected, &latest),
            Ok(PreparationPhase::WaitingForLog)
        ));
        latest.log_file = Some("fixture.log".into());
        latest.facts.browser_tracker_id = Some(expected.tracker_id);
        assert!(matches!(
            preparation_phase(&expected, &latest),
            Ok(PreparationPhase::WaitingForJoin)
        ));
        latest.facts.place_id = Some(expected.place_id);
        assert!(matches!(
            preparation_phase(&expected, &latest),
            Ok(PreparationPhase::VerifyingAccount)
        ));
        latest.facts.user_id = Some(123);
        assert!(matches!(
            preparation_phase(&expected, &latest),
            Ok(PreparationPhase::Ready)
        ));
        for change in 0..8 {
            let mut changed = latest.clone();
            match change {
                0 => changed.account_id.push_str("-other"),
                1 => changed.process.pid += 1,
                2 => changed.process.started_at += 1,
                3 => changed.process.executable.push_str("-other"),
                4 => changed.tracker_id += 1,
                5 => changed.facts.browser_tracker_id = Some(expected.tracker_id + 1),
                6 => {
                    changed.place_id += 1;
                    changed.facts.place_id = Some(changed.place_id);
                }
                _ => changed.facts.user_id = Some(456),
            }
            assert!(preparation_phase(&expected, &changed).is_err());
        }
    }

    #[test]
    fn macos_launch_log_advances_macro_health_to_confirmed_ready_without_watcher() {
        let dir = tempfile::tempdir().unwrap();
        let expected = session_fixture("chosen");
        let log = format!(
            "x [FLog::MacLuaApp] nativeLaunch browserTrackerId%3D{}%26fixture\nx [FLog::Output] ! Joining game 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' place 1 at 127.0.0.1\nx [FLog::Network] Replicator created: fixture\nx [FLog::GameJoinLoadTime] Report game_join_loadtime: userid:123\n",
            expected.tracker_id,
        );
        std::fs::write(dir.path().join("fixture_Player_native_last.log"), log).unwrap();
        let mut sessions = vec![expected.clone()];
        assert!(refresh_sessions(
            &mut sessions,
            &HashSet::from([expected.id.clone()]),
            dir.path(),
            std::slice::from_ref(&expected.process),
            100_001
        ));
        assert_eq!(sessions[0].status, SessionStatus::Running);
        assert!(matches!(
            preparation_phase(&expected, &sessions[0]),
            Ok(PreparationPhase::Ready)
        ));
    }

    #[tokio::test]
    async fn progress_reports_account_scoped_stages_and_one_terminal_result() {
        let events = crate::events::EventHub::default();
        let mut receiver = events.subscribe();
        let id = uuid::Uuid::new_v4().to_string();
        let guard = PreparationGuard::acquire(&id, &CancellationToken::new()).unwrap();
        let progress = PreparationProgress::new(events, &guard, PREPARATION_TIMEOUT);
        for (stage, message) in [
            (
                launcher::LaunchStage::RequestingTicket,
                "Requesting a Roblox launch ticket…",
            ),
            (
                launcher::LaunchStage::OpeningClient,
                "Opening Roblox for this account…",
            ),
        ] {
            progress.launch_stage(stage);
            let event = receiver.recv().await.unwrap();
            assert_eq!(event.payload["phase"], "launching");
            assert_eq!(event.payload["message"], message);
            assert_eq!(event.payload["accountId"], id);
            assert!(event.payload["sessionId"].is_null());
        }
        progress.phase(PreparationPhase::WaitingForLog, Some("chosen"));
        let event = receiver.recv().await.unwrap();
        assert_eq!(event.name, "macro-preparation-progress");
        assert_eq!(event.payload["accountId"], id);
        assert_eq!(event.payload["phase"], "waitingForLog");
        assert_eq!(event.payload["sessionId"], "chosen");
        assert_eq!(event.payload["timeoutMs"], 120_000);
        progress.emit(
            PreparationPhase::Cancelled,
            None,
            PreparationPhase::Cancelled.message(),
        );
        assert_eq!(receiver.recv().await.unwrap().payload["phase"], "cancelled");
        progress.launch_stage(launcher::LaunchStage::ConfirmingProcess);
        assert!(receiver.try_recv().is_err());
    }

    #[test]
    fn focus_requires_an_explicit_unambiguous_running_account() {
        let mut selected = session_fixture("chosen");
        selected.status = SessionStatus::Running;
        let mut other = selected.clone();
        other.id = "other".into();
        other.account_id = "other-account".into();
        let sessions = [selected.clone(), other];
        assert!(selected_running(&sessions, None, None, None).is_err());
        assert_eq!(
            selected_running(&sessions, None, Some(&selected.account_id), None)
                .unwrap()
                .id,
            selected.id
        );
        assert!(
            selected_running(&sessions, Some(&selected.id), Some("other-account"), None).is_err()
        );
        assert!(
            selected_running(
                &[selected.clone(), selected.clone()],
                None,
                Some(&selected.account_id),
                None
            )
            .is_err()
        );
        selected.status = SessionStatus::Starting;
        assert!(selected_running(&[selected], Some("chosen"), None, None).is_err());
        let mut unknown = sessions[0].clone();
        unknown.process.executable.clear();
        assert!(selected_running(&[unknown], Some("chosen"), None, None).is_err());
    }

    #[test]
    fn resume_focus_uses_the_original_context_identity_without_substitution() {
        let mut expected = session_fixture("chosen");
        expected.status = SessionStatus::Running;
        assert_eq!(
            selected_running(std::slice::from_ref(&expected), None, None, Some(&expected))
                .unwrap()
                .id,
            expected.id
        );
        for change in 0..5 {
            let mut replaced = expected.clone();
            match change {
                0 => replaced.process.started_at += 1,
                1 => replaced.process.pid += 1,
                2 => replaced.process.executable.push_str("-replacement"),
                3 => replaced.account_id.push_str("-other"),
                _ => replaced.id.push_str("-replacement"),
            }
            assert!(selected_running(&[replaced], None, None, Some(&expected)).is_err());
        }
        assert!(selected_running(&[], None, None, Some(&expected)).is_err());
        let mut unconfirmed = expected.clone();
        unconfirmed.process.started_at = 0;
        assert!(
            selected_running(
                std::slice::from_ref(&unconfirmed),
                None,
                None,
                Some(&unconfirmed)
            )
            .is_err()
        );
    }

    #[test]
    fn cancelling_without_an_account_cannot_cancel_other_preparations() {
        let parent = CancellationToken::new();
        let id = format!("cancel-missing-{}", uuid::Uuid::new_v4());
        let preparation = PreparationGuard::acquire(&id, &parent).unwrap();
        assert!(cancel_preparation(None).is_err());
        assert!(cancel_preparation(Some("")).is_err());
        assert!(!preparation.cancellation.is_cancelled());
    }

    #[test]
    fn preparation_is_single_flight_and_cancellation_is_account_scoped() {
        let first_id = uuid::Uuid::new_v4().to_string();
        let second_id = uuid::Uuid::new_v4().to_string();
        let parent = CancellationToken::new();
        let first = PreparationGuard::acquire(&first_id, &parent).unwrap();
        let second = PreparationGuard::acquire(&second_id, &parent).unwrap();
        assert!(PreparationGuard::acquire(&first_id, &parent).is_err());
        cancel_preparation(Some(&first_id)).unwrap();
        assert!(first.cancellation.is_cancelled());
        assert!(!second.cancellation.is_cancelled());
        assert!(PreparationGuard::acquire(&first_id, &parent).is_err());
        drop(first);
        assert!(PreparationGuard::acquire(&first_id, &parent).is_ok());
    }

    #[test]
    fn a_changed_server_or_teleport_destination_is_not_reused() {
        let mut session = session_fixture("chosen");
        session.request.target = LaunchTarget::Server {
            place_id: 1,
            job_id: "requested".into(),
        };
        session.job_id = Some("different".into());
        assert!(!same_destination(&session, &session.request.target));
        session.request.target = LaunchTarget::PrivateLink {
            place_id: 1,
            link_code: "fixture".into(),
        };
        session.place_id = 2;
        assert!(!same_destination(&session, &session.request.target));
    }

    #[test]
    fn selected_account_reuses_only_its_exact_live_process_and_destination() {
        let mut session = session_fixture("chosen");
        session.status = SessionStatus::Running;
        let process = session.process.clone();
        let request = session.request.clone();
        assert_eq!(
            reusable(
                std::slice::from_ref(&session),
                std::slice::from_ref(&process),
                &request
            )
            .unwrap()
            .unwrap()
            .id,
            "chosen"
        );
        let mut unrelated = session.clone();
        unrelated.account_id = "other".into();
        assert!(
            reusable(&[unrelated], std::slice::from_ref(&process), &request)
                .unwrap()
                .is_none()
        );
        let mut reused_pid = process.clone();
        reused_pid.started_at += 1;
        assert!(
            reusable(&[session.clone()], &[reused_pid], &request)
                .unwrap()
                .is_none()
        );
        session.place_id = 999;
        assert!(reusable(&[session], &[process], &request).is_err());
    }

    #[test]
    fn selected_account_does_not_adopt_unconfirmed_identity_or_duplicate_clients() {
        let session = session_fixture("chosen");
        let mut unknown = session.clone();
        unknown.process.started_at = 0;
        assert!(
            reusable(&[unknown.clone()], &[unknown.process], &session.request)
                .unwrap()
                .is_none()
        );
        assert!(
            reusable(
                &[session.clone(), session.clone()],
                std::slice::from_ref(&session.process),
                &session.request
            )
            .is_err()
        );
    }

    #[test]
    fn macro_health_updates_selected_clients_without_watcher_or_changing_other_clients() {
        let directory = tempfile::tempdir().unwrap();
        let mut selected = session_fixture("chosen");
        selected.status = SessionStatus::Running;
        selected.facts.in_game = true;
        let mut other = selected.clone();
        other.id = "other".into();
        let mut sessions = vec![selected, other];
        let ids = HashSet::from(["chosen".into()]);
        assert!(refresh_sessions(
            &mut sessions,
            &ids,
            directory.path(),
            &[],
            100_001
        ));
        assert_eq!(sessions[0].status, SessionStatus::Crashed);
        assert_eq!(sessions[1].status, SessionStatus::Running);
        assert_eq!(sessions[0].retry_at, None);
    }

    #[test]
    fn health_does_not_erase_watchers_existing_retry_deadline() {
        let directory = tempfile::tempdir().unwrap();
        let mut selected = session_fixture("chosen");
        selected.status = SessionStatus::Crashed;
        selected.retry_at = Some(120_000);
        let mut sessions = vec![selected];
        refresh_sessions(
            &mut sessions,
            &HashSet::from(["chosen".into()]),
            directory.path(),
            &[],
            100_001,
        );
        assert_eq!(sessions[0].retry_at, Some(120_000));
    }
}
