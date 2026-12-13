use super::monitor::SessionStatus;
use crate::state::AppState;
use std::collections::{HashMap, HashSet};
use std::time::{Duration, Instant};

#[cfg(target_os = "macos")]
#[path = "anti_afk/macos.rs"]
mod platform;
#[cfg(windows)]
#[path = "anti_afk/windows.rs"]
mod platform;
#[cfg(not(any(target_os = "macos", windows)))]
#[path = "anti_afk/unsupported.rs"]
mod platform;

pub const IDLE_MILLIS: u64 = 5_000;

struct ClientClock {
    since: Instant,
    retry_at: Instant,
    error: Option<String>,
}

#[derive(Default)]
pub struct Scheduler {
    clients: HashMap<String, ClientClock>,
}

impl Scheduler {
    pub fn clear(&mut self) {
        self.clients.clear();
    }

    fn next(
        &mut self,
        eligible: &[String],
        interval: Duration,
        now: Instant,
        idle: bool,
    ) -> Option<String> {
        let retained: HashSet<_> = eligible.iter().collect();
        self.clients
            .retain(|identifier, _| retained.contains(identifier));
        for identifier in eligible {
            self.clients
                .entry(identifier.clone())
                .or_insert(ClientClock {
                    since: now,
                    retry_at: now,
                    error: None,
                });
        }
        if !idle {
            return None;
        }
        let identifier = self
            .clients
            .iter()
            .filter(|(_, clock)| {
                now.saturating_duration_since(clock.since) >= interval && now >= clock.retry_at
            })
            .min_by_key(|(identifier, clock)| (clock.since, *identifier))
            .map(|(identifier, _)| identifier.clone())?;
        self.clients.get_mut(&identifier)?.retry_at = now + Duration::from_secs(30);
        Some(identifier)
    }

    fn sent(&mut self, identifier: &str, now: Instant) {
        if let Some(clock) = self.clients.get_mut(identifier) {
            clock.since = now;
            clock.retry_at = now;
            clock.error = None;
        }
    }

    fn report_error(&mut self, identifier: &str, error: &str) -> bool {
        let Some(clock) = self.clients.get_mut(identifier) else {
            return false;
        };
        if clock.error.as_deref() == Some(error) {
            return false;
        }
        clock.error = Some(error.to_owned());
        true
    }
}

pub fn tick(state: &AppState) {
    if state.paths.isolated || state.cancellation.is_cancelled() {
        return;
    }
    // Anti-AFK may activate another window. Yield while any macro owns input.
    if state
        .macros
        .lock()
        .map(|engine| engine.has_activity())
        .unwrap_or(true)
    {
        return;
    }
    let settings = state.with_store(|store| {
        store.require_unlocked()?;
        let settings = store.settings();
        let legacy = store.read("robloxSettings")?;
        let enabled = settings
            .get("antiAfkEnabled")
            .or_else(|| legacy.get("antiAfkEnabled"))
            .and_then(serde_json::Value::as_bool)
            .unwrap_or(false);
        let minutes = settings
            .get("antiAfkIntervalMinutes")
            .or_else(|| legacy.get("antiAfkIntervalMinutes"))
            .and_then(serde_json::Value::as_u64)
            .unwrap_or(10)
            .clamp(1, 19);
        Ok((enabled, minutes))
    });
    let Ok((true, minutes)) = settings else {
        if let Ok(mut monitor) = state.monitor.lock() {
            monitor.anti_afk.clear();
        }
        return;
    };
    let now = Instant::now();
    let idle = platform::idle_millis().is_some_and(|millis| millis >= IDLE_MILLIS);
    let session = {
        let Ok(mut monitor) = state.monitor.lock() else {
            return;
        };
        let eligible: Vec<_> = monitor
            .sessions
            .iter()
            .filter(|session| {
                session.status == SessionStatus::Running
                    && session.facts.in_game
                    && session.anti_afk_enabled
            })
            .map(|session| session.id.clone())
            .collect();
        let Some(identifier) =
            monitor
                .anti_afk
                .next(&eligible, Duration::from_secs(minutes * 60), now, idle)
        else {
            return;
        };
        monitor
            .sessions
            .iter()
            .find(|session| session.id == identifier)
            .cloned()
    };
    let Some(session) = session else {
        return;
    };
    let identity = state
        .processes
        .lock()
        .map_err(|_| crate::error::AppError::Internal("Process state unavailable".into()))
        .and_then(|mut processes| processes.verify(&session.process));
    let Ok(mut monitor) = state.monitor.lock() else {
        return;
    };
    if !monitor.sessions.iter().any(|current| {
        current.id == session.id
            && current.status == SessionStatus::Running
            && current.anti_afk_enabled
    }) {
        return;
    }
    let result = identity.and_then(|_| {
        state.with_store(|store| store.require_unlocked())?;
        platform::press(session.process.pid, || {
            !state.cancellation.is_cancelled()
                && state
                    .with_store(|store| {
                        store.require_unlocked()?;
                        Ok(store.settings()["antiAfkEnabled"]
                            .as_bool()
                            .unwrap_or(false))
                    })
                    .unwrap_or(false)
        })
    });
    match result {
        Ok(true) => {
            monitor.anti_afk.sent(&session.id, Instant::now());
            if let Some(current) = monitor
                .sessions
                .iter_mut()
                .find(|current| current.id == session.id)
            {
                current.last_anti_afk_at = Some(chrono::Utc::now().timestamp_millis());
            }
            monitor.record(
                "anti-afk-sent",
                &session.id,
                &session.username,
                "Sent F13 to this tracked client while idle",
            );
            state.events.emit("sessions-changed", &monitor.sessions);
        }
        Ok(false) => {}
        Err(error) => {
            let message = error.to_string();
            if monitor.anti_afk.report_error(&session.id, &message) {
                monitor.record("anti-afk-paused", &session.id, &session.username, &message);
            }
        }
    }
    monitor.emit_events(&state.events);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn waits_for_the_interval_and_never_interrupts_an_active_user() {
        let now = Instant::now();
        let interval = Duration::from_secs(600);
        let clients = vec!["one".into(), "two".into()];
        let mut scheduler = Scheduler::default();
        assert_eq!(scheduler.next(&clients, interval, now, true), None);
        assert_eq!(
            scheduler.next(&clients, interval, now + interval, false),
            None
        );
        assert_eq!(
            scheduler.next(&clients, interval, now + interval, true),
            Some("one".into())
        );
        scheduler.sent("one", now + interval);
        assert_eq!(
            scheduler.next(&clients, interval, now + interval, true),
            Some("two".into())
        );
    }

    #[test]
    fn retries_are_bounded_and_removed_clients_are_forgotten() {
        let now = Instant::now();
        let interval = Duration::from_secs(60);
        let clients = vec!["one".into()];
        let mut scheduler = Scheduler::default();
        scheduler.next(&clients, interval, now, true);
        assert!(
            scheduler
                .next(&clients, interval, now + interval, true)
                .is_some()
        );
        assert!(
            scheduler
                .next(
                    &clients,
                    interval,
                    now + interval + Duration::from_secs(1),
                    true
                )
                .is_none()
        );
        assert!(
            scheduler
                .next(
                    &clients,
                    interval,
                    now + interval + Duration::from_secs(30),
                    true
                )
                .is_some()
        );
        scheduler.next(&[], interval, now + interval, true);
        assert!(scheduler.clients.is_empty());
        assert!(
            scheduler
                .next(&clients, interval, now + interval, true)
                .is_none()
        );
    }

    #[test]
    fn disabling_clears_deadlines_and_repeated_errors_are_not_spammed() {
        let now = Instant::now();
        let mut scheduler = Scheduler::default();
        scheduler.next(&["one".into()], Duration::from_secs(60), now, false);
        assert!(scheduler.report_error("one", "Permission required"));
        assert!(!scheduler.report_error("one", "Permission required"));
        scheduler.clear();
        assert!(scheduler.clients.is_empty());
    }
}
