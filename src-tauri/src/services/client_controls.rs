//! OS controls for every tracked Player, independent of its installation.
//! Windows job caps/working-set cleanup follow the approach in the GPL RoALT
//! reference. No injection, suspension, or hard memory cap is used.
use super::{
    monitor::{Session, SessionStatus},
    processes::ProcessInfo,
};
use crate::error::Result;
use serde_json::Value;
use std::collections::HashMap;

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Options {
    pub cpu: u32,
    pub lower_priority: bool,
    pub trim_above_mb: u64,
    pub rename: bool,
}

impl Options {
    pub fn from_settings(settings: &Value) -> Self {
        Self {
            cpu: settings["cpuOptimization"].as_u64().unwrap_or(0).min(100) as u32,
            lower_priority: settings["enableOptimizations"].as_bool().unwrap_or(false),
            trim_above_mb: if settings["optimizeRamEnabled"].as_bool().unwrap_or(false) {
                settings["ramOptimization"]
                    .as_u64()
                    .unwrap_or(2048)
                    .clamp(100, 16384)
            } else {
                0
            },
            rename: settings["renameWindowsEnabled"].as_bool().unwrap_or(false),
        }
    }
}

pub trait Backend: Default {
    fn apply(&mut self, process: &ProcessInfo, options: &Options, title: &str) -> Result<()>;
    fn trim(&mut self, process: &ProcessInfo) -> Result<()>;
    fn release(&mut self, process: &ProcessInfo) -> Result<()>;
}

struct Followed {
    process: ProcessInfo,
    last_trim: i64,
    error: Option<String>,
    retry_at: i64,
    options: Options,
}

pub struct Controls<B: Backend = Native> {
    backend: B,
    followed: HashMap<String, Followed>,
}

impl<B: Backend> Default for Controls<B> {
    fn default() -> Self {
        Self {
            backend: B::default(),
            followed: HashMap::new(),
        }
    }
}

impl<B: Backend> Controls<B> {
    pub fn sync(
        &mut self,
        sessions: &[Session],
        processes: &[ProcessInfo],
        options: &Options,
        now: i64,
    ) -> Vec<(String, String)> {
        let active: Vec<_> = sessions
            .iter()
            .filter(|session| {
                session.status == SessionStatus::Running
                    && processes
                        .iter()
                        .any(|process| same_process(process, &session.process))
            })
            .collect();
        let mut errors = Vec::new();
        self.followed.retain(|id, old| {
            let keep = active
                .iter()
                .any(|session| session.id == *id && same_process(&session.process, &old.process));
            if keep {
                return true;
            }
            if now < old.retry_at {
                return true;
            }
            match self.backend.release(&old.process) {
                Ok(()) => false,
                Err(error) => {
                    report_error(id, old, error, now, &mut errors);
                    true
                }
            }
        });
        for session in active {
            let followed = self
                .followed
                .entry(session.id.clone())
                .or_insert_with(|| Followed {
                    process: session.process.clone(),
                    last_trim: now,
                    error: None,
                    retry_at: 0,
                    options: options.clone(),
                });
            // Never overwrite a backup awaiting restoration for an older client.
            if !same_process(&followed.process, &session.process) {
                continue;
            }
            if followed.options != *options {
                followed.retry_at = 0;
                followed.options = options.clone();
            }
            if now < followed.retry_at {
                continue;
            }
            let applied = self.backend.apply(
                &session.process,
                options,
                &format!("Roblox — {}", session.username),
            );
            // RAM cleanup is independent: a refused title/CPU change must not
            // silently disable an otherwise permitted working-set operation.
            let trimmed = (|| {
                if options.trim_above_mb > 0
                    && processes
                        .iter()
                        .find(|process| same_process(process, &session.process))
                        .is_some_and(|process| {
                            process.memory_bytes > options.trim_above_mb * 1024 * 1024
                        })
                    && now.saturating_sub(session.started_at) >= 120_000
                    && now.saturating_sub(followed.last_trim) >= 120_000
                {
                    self.backend.trim(&session.process)?;
                    followed.last_trim = now;
                }
                Ok(())
            })();
            let result = applied.and(trimmed);
            match result {
                Ok(()) => {
                    followed.error = None;
                    followed.retry_at = 0;
                }
                Err(error) => report_error(&session.id, followed, error, now, &mut errors),
            }
        }
        errors
    }

    pub fn release_all(&mut self) -> Vec<(String, String)> {
        let mut errors = Vec::new();
        self.followed.retain(
            |id, followed| match self.backend.release(&followed.process) {
                Ok(()) => false,
                Err(error) => {
                    report_error(
                        id,
                        followed,
                        error,
                        chrono::Utc::now().timestamp_millis(),
                        &mut errors,
                    );
                    true
                }
            },
        );
        errors
    }

    fn retry_now(&mut self) {
        for followed in self.followed.values_mut() {
            followed.retry_at = 0;
            followed.error = None;
        }
    }
}

/// Serialized with monitor transitions and cleanup. Recheck the vault while
/// holding the controls lock so a concurrent lock/reset cannot reapply limits.
pub fn refresh(state: &crate::state::AppState, force: bool) -> Result<()> {
    use crate::error::AppError;
    super::launcher::cancel_disallowed_restarts(state);
    let mut monitor = state
        .monitor
        .lock()
        .map_err(|_| AppError::Internal("Monitor state unavailable".into()))?;
    let mut controls = state
        .client_controls
        .lock()
        .map_err(|_| AppError::Internal("Client controls unavailable".into()))?;
    if force {
        controls.retry_now();
    }
    let changes = state.with_store(|store| {
        store.require_unlocked()?;
        let watcher = store.read("watcherConfig")?;
        if state.paths.isolated
            || state.cancellation.is_cancelled()
            || watcher["enabled"].as_bool() == Some(false)
            || monitor.sessions.is_empty()
        {
            return Ok(controls.release_all());
        }
        let processes = state
            .processes
            .lock()
            .map_err(|_| AppError::Internal("Process state unavailable".into()))?
            .snapshot();
        Ok(controls.sync(
            &monitor.sessions,
            &processes,
            &Options::from_settings(&store.settings()),
            chrono::Utc::now().timestamp_millis(),
        ))
    });
    let errors = changes.unwrap_or_else(|_| controls.release_all());
    record_errors(state, &mut monitor, errors)
}

pub fn release(state: &crate::state::AppState) -> Result<()> {
    use crate::error::AppError;
    super::launcher::cancel_disallowed_restarts(state);
    let mut monitor = state
        .monitor
        .lock()
        .map_err(|_| AppError::Internal("Monitor state unavailable".into()))?;
    let mut controls = state
        .client_controls
        .lock()
        .map_err(|_| AppError::Internal("Client controls unavailable".into()))?;
    let errors = controls.release_all();
    record_errors(state, &mut monitor, errors)
}

fn record_errors(
    state: &crate::state::AppState,
    monitor: &mut super::monitor::Monitor,
    errors: Vec<(String, String)>,
) -> Result<()> {
    if errors.is_empty() {
        return Ok(());
    }
    let first = errors.first().map(|(_, message)| message.clone());
    for (id, message) in errors {
        let username = monitor
            .sessions
            .iter()
            .find(|session| session.id == id)
            .map(|session| session.username.clone())
            .unwrap_or_default();
        tracing::warn!(session = %id, "Client control: {message}");
        monitor.record(
            "error",
            &id,
            &username,
            &format!("Client control: {message}"),
        );
    }
    monitor.emit_events(&state.events);
    match first {
        Some(message) => Err(crate::error::AppError::PermissionDenied(format!(
            "Settings are saved, but a client control could not be applied or restored: {message}"
        ))),
        None => Ok(()),
    }
}

fn report_error(
    id: &str,
    followed: &mut Followed,
    error: crate::error::AppError,
    now: i64,
    errors: &mut Vec<(String, String)>,
) {
    let message = error.to_string();
    if followed.error.as_ref() != Some(&message) {
        errors.push((id.into(), message.clone()));
    }
    followed.error = Some(message);
    followed.retry_at = now.saturating_add(30_000);
}

fn same_process(left: &ProcessInfo, right: &ProcessInfo) -> bool {
    left.pid == right.pid
        && left.started_at > 0
        && left.started_at == right.started_at
        && !left.executable.is_empty()
        && left.executable == right.executable
}

#[cfg(not(windows))]
#[derive(Default)]
pub struct Native;
#[cfg(not(windows))]
impl Backend for Native {
    fn apply(&mut self, _: &ProcessInfo, options: &Options, _: &str) -> Result<()> {
        if *options != Options::default() {
            return Err(crate::error::AppError::Unsupported(
                "CPU caps, process priority, working-set cleanup and window titles require Windows"
                    .into(),
            ));
        }
        Ok(())
    }
    fn trim(&mut self, _: &ProcessInfo) -> Result<()> {
        Err(crate::error::AppError::Unsupported(
            "Working-set cleanup requires Windows".into(),
        ))
    }
    fn release(&mut self, _: &ProcessInfo) -> Result<()> {
        Ok(())
    }
}

#[cfg(windows)]
mod platform {
    use super::*;
    use crate::error::AppError;
    use windows::{
        Win32::{
            Foundation::{FILETIME, HANDLE},
            System::{
                JobObjects::{
                    AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_CPU_RATE_CONTROL,
                    JOB_OBJECT_CPU_RATE_CONTROL_ENABLE, JOB_OBJECT_CPU_RATE_CONTROL_HARD_CAP,
                    JOBOBJECT_CPU_RATE_CONTROL_INFORMATION,
                    JOBOBJECT_CPU_RATE_CONTROL_INFORMATION_0, JobObjectCpuRateControlInformation,
                    SetInformationJobObject,
                },
                ProcessStatus::K32EmptyWorkingSet,
                Threading::{
                    BELOW_NORMAL_PRIORITY_CLASS, GetPriorityClass, GetProcessTimes, OpenProcess,
                    PROCESS_QUERY_INFORMATION, PROCESS_QUERY_LIMITED_INFORMATION,
                    PROCESS_SET_INFORMATION, PROCESS_SET_QUOTA, PROCESS_TERMINATE,
                    SetPriorityClass,
                },
            },
            UI::WindowsAndMessaging::{
                GetForegroundWindow, GetWindowTextW, GetWindowThreadProcessId, SetWindowTextW,
            },
        },
        core::{HSTRING, Owned, PCWSTR},
    };

    struct Job(Owned<HANDLE>);
    impl Drop for Job {
        fn drop(&mut self) {
            if let Err(error) = cap(self, 0) {
                tracing::warn!("Could not release the client CPU cap: {error}");
            }
        }
    }
    // Only accessed under AppState's controls mutex; job handles are thread-safe.
    unsafe impl Send for Job {}
    #[derive(Default)]
    struct Applied {
        job: Option<Job>,
        cpu: u32,
        priority: Option<u32>,
        title: Option<(String, String)>,
    }
    #[derive(Default)]
    pub struct Native {
        applied: HashMap<(u32, u64, String), Applied>,
    }

    fn key(process: &ProcessInfo) -> (u32, u64, String) {
        (process.pid, process.started_at, process.executable.clone())
    }
    fn failed(error: windows::core::Error) -> AppError {
        AppError::PermissionDenied(format!(
            "Windows could not apply a client control: {error}. Run Sentra and Roblox at the same permission level."
        ))
    }
    fn open(
        process: &ProcessInfo,
        rights: windows::Win32::System::Threading::PROCESS_ACCESS_RIGHTS,
    ) -> Result<Owned<HANDLE>> {
        super::super::processes::ProcessManager::default().verify(process)?;
        let handle = unsafe {
            OpenProcess(
                rights | PROCESS_QUERY_LIMITED_INFORMATION,
                false,
                process.pid,
            )
        }
        .map_err(failed)?;
        let handle = unsafe { Owned::new(handle) };
        let (mut start, mut exit, mut kernel, mut user) = (
            FILETIME::default(),
            FILETIME::default(),
            FILETIME::default(),
            FILETIME::default(),
        );
        unsafe { GetProcessTimes(*handle, &mut start, &mut exit, &mut kernel, &mut user) }
            .map_err(failed)?;
        let ticks = (u64::from(start.dwHighDateTime) << 32) | u64::from(start.dwLowDateTime);
        if ticks / 10_000_000 != process.started_at.saturating_add(11_644_473_600) {
            return Err(AppError::PermissionDenied(
                "The client identity changed; no control was applied".into(),
            ));
        }
        Ok(handle)
    }
    fn cap(job: &Job, percent: u32) -> Result<()> {
        let info = JOBOBJECT_CPU_RATE_CONTROL_INFORMATION {
            ControlFlags: if percent == 0 {
                JOB_OBJECT_CPU_RATE_CONTROL(0)
            } else {
                JOB_OBJECT_CPU_RATE_CONTROL_ENABLE | JOB_OBJECT_CPU_RATE_CONTROL_HARD_CAP
            },
            Anonymous: JOBOBJECT_CPU_RATE_CONTROL_INFORMATION_0 {
                CpuRate: percent.max(1) * 100,
            },
        };
        unsafe {
            SetInformationJobObject(
                *job.0,
                JobObjectCpuRateControlInformation,
                (&raw const info).cast(),
                size_of::<JOBOBJECT_CPU_RATE_CONTROL_INFORMATION>() as u32,
            )
        }
        .map_err(failed)
    }
    fn title(pid: u32) -> Result<String> {
        let window = super::super::windows::find_window(pid)?;
        let mut text = [0u16; 1024];
        let len = unsafe { GetWindowTextW(window, &mut text) };
        Ok(String::from_utf16_lossy(&text[..len.max(0) as usize]))
    }
    fn set_title(pid: u32, text: &str) -> Result<()> {
        let window = super::super::windows::find_window(pid)?;
        unsafe { SetWindowTextW(window, &HSTRING::from(text)) }.map_err(failed)
    }
    impl Backend for Native {
        fn apply(
            &mut self,
            process: &ProcessInfo,
            options: &Options,
            wanted_title: &str,
        ) -> Result<()> {
            let applied = self.applied.entry(key(process)).or_default();
            // Attempt independent controls even if one is refused.
            let cpu = (|| {
                if options.cpu == applied.cpu {
                    return Ok(());
                }
                if applied.job.is_none() && options.cpu > 0 {
                    let process = open(process, PROCESS_SET_QUOTA | PROCESS_TERMINATE)?;
                    let job = Job(unsafe {
                        Owned::new(CreateJobObjectW(None, PCWSTR::null()).map_err(failed)?)
                    });
                    cap(&job, options.cpu)?;
                    unsafe { AssignProcessToJobObject(*job.0, *process) }.map_err(failed)?;
                    applied.job = Some(job);
                } else if let Some(job) = &applied.job {
                    cap(job, options.cpu)?;
                }
                applied.cpu = options.cpu;
                Ok(())
            })();
            let priority = (|| {
                if options.lower_priority && applied.priority.is_none() {
                    let handle = open(process, PROCESS_SET_INFORMATION)?;
                    let original = unsafe { GetPriorityClass(*handle) };
                    if original == 0 {
                        return Err(AppError::PermissionDenied(
                            "Could not read the client's original priority".into(),
                        ));
                    }
                    unsafe { SetPriorityClass(*handle, BELOW_NORMAL_PRIORITY_CLASS) }
                        .map_err(failed)?;
                    applied.priority = Some(original);
                } else if !options.lower_priority
                    && let Some(original) = applied.priority
                {
                    let handle = open(process, PROCESS_SET_INFORMATION)?;
                    if unsafe { GetPriorityClass(*handle) } == BELOW_NORMAL_PRIORITY_CLASS.0 {
                        unsafe {
                            SetPriorityClass(
                                *handle,
                                windows::Win32::System::Threading::PROCESS_CREATION_FLAGS(original),
                            )
                        }
                        .map_err(failed)?;
                    }
                    applied.priority = None;
                }
                Ok(())
            })();
            let rename = (|| {
                if options.rename {
                    let current = title(process.pid)?;
                    if current != wanted_title {
                        open(process, PROCESS_QUERY_LIMITED_INFORMATION)?;
                        set_title(process.pid, wanted_title)?;
                        if applied.title.is_none() {
                            applied.title = Some((current, wanted_title.into()));
                        } else if let Some((_, last)) = &mut applied.title {
                            *last = wanted_title.into();
                        }
                    }
                } else if let Some((original, last)) = &applied.title {
                    if title(process.pid)? == *last {
                        open(process, PROCESS_QUERY_LIMITED_INFORMATION)?;
                        set_title(process.pid, original)?;
                    }
                    applied.title = None;
                }
                Ok(())
            })();
            cpu.and(priority).and(rename)
        }
        fn trim(&mut self, process: &ProcessInfo) -> Result<()> {
            let mut front = 0;
            unsafe {
                GetWindowThreadProcessId(GetForegroundWindow(), Some(&mut front));
            }
            if front == process.pid {
                return Ok(());
            }
            let handle = open(process, PROCESS_SET_QUOTA | PROCESS_QUERY_INFORMATION)?;
            unsafe { K32EmptyWorkingSet(*handle) }.ok().map_err(failed)
        }
        fn release(&mut self, process: &ProcessInfo) -> Result<()> {
            let Some(applied) = self.applied.get_mut(&key(process)) else {
                return Ok(());
            };
            // A job is bound to the original process, so releasing it is safe
            // even when that process has exited and its PID has been reused.
            let cpu = if let Some(job) = &applied.job {
                cap(job, 0)
            } else {
                Ok(())
            };
            if cpu.is_ok() {
                applied.cpu = 0;
            }
            if super::super::processes::ProcessManager::default()
                .verify(process)
                .is_err()
            {
                cpu?;
                self.applied.remove(&key(process));
                return Ok(());
            }
            self.apply(process, &Options::default(), "")?;
            self.applied.remove(&key(process));
            Ok(())
        }
    }
}
#[cfg(windows)]
pub use platform::Native;

#[cfg(test)]
mod tests {
    use super::*;
    #[derive(Default)]
    struct Fake {
        applied: Vec<u32>,
        trimmed: Vec<u32>,
        released: Vec<u32>,
        fail: bool,
    }
    impl Backend for Fake {
        fn apply(&mut self, process: &ProcessInfo, _: &Options, _: &str) -> Result<()> {
            self.applied.push(process.pid);
            if self.fail {
                return Err(crate::error::AppError::PermissionDenied(
                    "Access denied".into(),
                ));
            }
            Ok(())
        }
        fn trim(&mut self, process: &ProcessInfo) -> Result<()> {
            self.trimmed.push(process.pid);
            Ok(())
        }
        fn release(&mut self, process: &ProcessInfo) -> Result<()> {
            self.released.push(process.pid);
            if self.fail {
                return Err(crate::error::AppError::PermissionDenied(
                    "Access denied".into(),
                ));
            }
            Ok(())
        }
    }
    #[test]
    fn controls_reach_all_installations_but_never_untracked_loading_or_reused_processes() {
        let mut sessions: Vec<_> = (1..=4)
            .map(|pid| {
                let mut session = super::super::monitor::tests::session_fixture(&pid.to_string());
                session.process.pid = pid;
                session.process.executable = format!("/client-{pid}/RobloxPlayer");
                session.status = SessionStatus::Running;
                session
            })
            .collect();
        sessions[2].status = SessionStatus::Starting;
        let mut processes: Vec<_> = sessions
            .iter()
            .map(|session| session.process.clone())
            .collect();
        processes[3].started_at += 1;
        let mut controls = Controls::<Fake>::default();
        controls.sync(&sessions, &processes, &Options::default(), 100_000);
        assert_eq!(controls.backend.applied, [1, 2]);
        sessions.remove(0);
        controls.sync(&sessions, &processes, &Options::default(), 101_000);
        assert_eq!(controls.backend.released, [1]);
        controls.release_all();
        assert_eq!(controls.backend.released, [1, 2]);
    }
    #[test]
    fn memory_cleanup_is_thresholded_and_has_a_loading_and_repeat_cooldown() {
        let mut session = super::super::monitor::tests::session_fixture("one");
        session.status = SessionStatus::Running;
        session.process.memory_bytes = 4096 * 1024 * 1024;
        let mut controls = Controls::<Fake>::default();
        let options = Options {
            trim_above_mb: 2048,
            ..Options::default()
        };
        for now in [100_000, 219_999, 220_000, 220_001, 340_000] {
            controls.sync(
                &[session.clone()],
                &[session.process.clone()],
                &options,
                now,
            );
        }
        assert_eq!(controls.backend.trimmed, [42, 42]);
    }

    #[test]
    fn ram_cleanup_uses_fresh_usage_and_is_independent_of_other_permission_errors() {
        let mut session = super::super::monitor::tests::session_fixture("one");
        session.status = SessionStatus::Running;
        let mut process = session.process.clone();
        process.memory_bytes = 4096 * 1024 * 1024;
        let options = Options {
            trim_above_mb: 2048,
            ..Options::default()
        };
        let mut controls = Controls::<Fake>::default();
        controls.sync(&[session.clone()], &[process.clone()], &options, 100_000);
        controls.backend.fail = true;
        controls.sync(&[session], &[process], &options, 220_000);
        assert_eq!(controls.backend.trimmed, [42]);
    }

    #[test]
    fn permission_errors_back_off_without_losing_restoration_or_spamming_events() {
        let mut session = super::super::monitor::tests::session_fixture("one");
        session.status = SessionStatus::Running;
        let mut controls = Controls::<Fake>::default();
        controls.backend.fail = true;
        assert_eq!(
            controls
                .sync(
                    &[session.clone()],
                    &[session.process.clone()],
                    &Options::default(),
                    100_000
                )
                .len(),
            1
        );
        assert!(
            controls
                .sync(
                    &[session.clone()],
                    &[session.process.clone()],
                    &Options::default(),
                    110_000
                )
                .is_empty()
        );
        assert_eq!(controls.backend.applied.len(), 1);
        assert!(
            controls
                .sync(
                    &[session.clone()],
                    &[session.process.clone()],
                    &Options::default(),
                    130_000
                )
                .is_empty()
        );
        assert_eq!(controls.backend.applied.len(), 2);
        controls.release_all();
        assert_eq!(controls.followed.len(), 1);
        controls.backend.fail = false;
        controls.release_all();
        assert!(controls.followed.is_empty());
    }

    #[test]
    fn native_controls_are_never_invoked_in_isolated_mode() {
        let directory = tempfile::tempdir().unwrap();
        let state = crate::state::AppState::new(super::super::paths::AppPaths {
            data: directory.path().into(),
            roblox_logs: directory.path().join("logs"),
            legacy_configs: vec![],
            isolated: true,
        })
        .unwrap();
        state.initialize();
        state
            .with_store(|store| {
                store.write(
                    "settings",
                    serde_json::json!({"cpuOptimization":20,"renameWindowsEnabled":true}),
                )
            })
            .unwrap();
        let mut session = super::super::monitor::tests::session_fixture("one");
        session.status = SessionStatus::Running;
        state.monitor.lock().unwrap().sessions.push(session);
        refresh(&state, true).unwrap();
        assert!(state.client_controls.lock().unwrap().followed.is_empty());
    }
}
