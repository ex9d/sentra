use crate::error::{AppError, Result};
use crate::events::EventHub;
use crate::services::catalog::Catalog;
use crate::services::config::{ConfigStore, StorageStatus};
use crate::services::http::HttpClient;
use crate::services::installations::Installations;
use crate::services::monitor::Monitor;
use crate::services::paths::AppPaths;
use crate::services::processes::{MultiInstance, ProcessManager};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tokio::sync::Notify;
use tokio_util::sync::CancellationToken;

pub struct AppState {
    pub paths: AppPaths,
    store: Mutex<Option<ConfigStore>>,
    initialization_error: Mutex<Option<String>>,
    initialized: AtomicBool,
    ready: Notify,
    pub http: HttpClient,
    pub installer: crate::services::installer::Installer,
    pub discord: crate::services::discord::Discord,
    pub events: EventHub,
    pub processes: Mutex<ProcessManager>,
    pub installations: Mutex<Installations>,
    pub monitor: Mutex<Monitor>,
    pub macros: Mutex<crate::services::macros::MacroService>,
    pub client_controls: Mutex<crate::services::client_controls::Controls>,
    pub multi_instance: Mutex<MultiInstance>,
    pub launch_gate: tokio::sync::Mutex<()>,
    pub browser_gate: tokio::sync::Mutex<()>,
    #[cfg(feature = "desktop")]
    pub(crate) browser_windows:
        Mutex<HashMap<String, Arc<crate::services::browser::BrowserLifetime>>>,
    pub cancellation: CancellationToken,
    pub batches: Mutex<HashMap<String, CancellationToken>>,
    pub restarts: Mutex<HashMap<String, crate::services::launcher::RestartTask>>,
    pub grants: Mutex<HashSet<PathBuf>>,
    pub catalog: Mutex<Option<Catalog>>,
    pub catalog_path: Mutex<PathBuf>,
}

impl AppState {
    pub fn new(paths: AppPaths) -> Result<Arc<Self>> {
        Ok(Arc::new(Self {
            paths,
            store: Mutex::new(None),
            initialization_error: Mutex::new(None),
            initialized: AtomicBool::new(false),
            ready: Notify::new(),
            http: HttpClient::new()?,
            installer: crate::services::installer::Installer::default(),
            discord: crate::services::discord::Discord::default(),
            events: EventHub::default(),
            processes: Mutex::new(ProcessManager::default()),
            installations: Mutex::new(Installations::default()),
            monitor: Mutex::new(Monitor::default()),
            macros: Mutex::new(crate::services::macros::MacroService::default()),
            client_controls: Mutex::new(crate::services::client_controls::Controls::default()),
            multi_instance: Mutex::new(MultiInstance::default()),
            launch_gate: tokio::sync::Mutex::new(()),
            browser_gate: tokio::sync::Mutex::new(()),
            #[cfg(feature = "desktop")]
            browser_windows: Mutex::new(HashMap::new()),
            cancellation: CancellationToken::new(),
            batches: Mutex::new(HashMap::new()),
            restarts: Mutex::new(HashMap::new()),
            grants: Mutex::new(HashSet::new()),
            catalog: Mutex::new(None),
            catalog_path: Mutex::new(
                Path::new(env!("CARGO_MANIFEST_DIR")).join("../assets/lists/roblox_items.db"),
            ),
        }))
    }

    pub fn initialize(&self) {
        match ConfigStore::open(self.paths.clone()) {
            Ok(store) => {
                let _ = self.http.configure_user_agent(store.settings());
                if let Ok(mut slot) = self.store.lock() {
                    *slot = Some(store);
                }
            }
            Err(error) => {
                if let Ok(mut slot) = self.initialization_error.lock() {
                    *slot = Some(error.to_string());
                }
            }
        }
        if let Ok(mut installations) = self.installations.lock() {
            installations.restore(&self.paths.data);
            installations.discover(&self.paths.data);
        }
        if self.storage_status().state == "ready" {
            self.restore_unlocked_state();
        }
        self.initialized.store(true, Ordering::Release);
        self.ready.notify_waiters();
        self.events.emit("storage-changed", self.storage_status());
    }

    pub fn fail_initialization(&self) {
        if let Ok(mut store) = self.store.lock() {
            *store = None;
        }
        if let Ok(mut error) = self.initialization_error.lock() {
            *error = Some("Native initialization failed unexpectedly. Your original files have not been reset. Reload or choose a backup.".into());
        }
        self.initialized.store(true, Ordering::Release);
        self.ready.notify_waiters();
        self.events.emit("storage-changed", self.storage_status());
    }

    pub async fn wait_ready(&self) {
        loop {
            let ready = self.ready.notified();
            if self.initialized.load(Ordering::Acquire) {
                return;
            }
            ready.await;
        }
    }

    pub fn with_store<Value>(
        &self,
        operation: impl FnOnce(&mut ConfigStore) -> Result<Value>,
    ) -> Result<Value> {
        let mut guard = self
            .store
            .lock()
            .map_err(|_| AppError::Internal("Configuration state is unavailable".into()))?;
        let store = guard.as_mut().ok_or_else(|| {
            AppError::RecoveryRequired(
                "Resolve the configuration recovery notice before continuing".into(),
            )
        })?;
        let result = store.ensure_available().and_then(|()| operation(store));
        if let Err(AppError::RecoveryRequired(message)) = &result {
            *guard = None;
            if let Ok(mut error) = self.initialization_error.lock() {
                *error = Some(message.clone());
            }
            drop(guard);
            self.events.emit("storage-changed", self.storage_status());
        }
        result
    }

    pub fn storage_status(&self) -> StorageStatus {
        if let Ok(status) = self.with_store(|store| Ok(store.status())) {
            return status;
        }
        StorageStatus {
            state: if self.initialized.load(Ordering::Acquire) {
                "recovery"
            } else {
                "initializing"
            }
            .into(),
            protected: false,
            legacy: false,
            config_path: self.paths.data.join("config.json").to_string_lossy().into(),
            notice: self
                .initialization_error
                .lock()
                .ok()
                .and_then(|guard| guard.clone()),
            remaining_attempts: 0,
            lockout_seconds: 0,
            can_start_fresh: self.initialized.load(Ordering::Acquire)
                && ConfigStore::configuration_missing(&self.paths),
        }
    }

    pub fn unlock_vault(&self, password: &str) -> Result<StorageStatus> {
        let result = self.with_store(|store| store.unlock(password));
        if result.is_ok() {
            self.restore_unlocked_state();
        }
        let status = self.storage_status();
        self.events.emit("storage-changed", &status);
        result?;
        Ok(status)
    }

    fn restore_unlocked_state(&self) {
        // This path is not in the public settings from a locked vault. Restore
        // the saved selection before the UI can request the installation list.
        if let Ok(Some(selected)) = self.with_store(|store| {
            store.require_unlocked()?;
            Ok(store.settings()["defaultInstallationPath"]
                .as_str()
                .map(std::path::PathBuf::from))
        }) && selected.is_dir()
            && let Ok(mut installations) = self.installations.lock()
        {
            let _ = installations.register_selected(&selected);
        }
        if let Err(error) = crate::services::session_cache::restore(self) {
            tracing::warn!("Client tracking was not restored: {error}");
        }
    }

    pub fn grant(&self, path: &Path) -> Result<PathBuf> {
        let path = normalize_selected_path(path)?;
        self.grants
            .lock()
            .map_err(|_| AppError::Internal("File permissions are unavailable".into()))?
            .insert(path.clone());
        Ok(path)
    }

    pub fn recover(&self, action: &str, selected: Option<&Path>) -> Result<StorageStatus> {
        if action == "reset" {
            return self.reset_configuration();
        }
        let mut slot = self
            .store
            .lock()
            .map_err(|_| AppError::Internal("Configuration state is unavailable".into()))?;
        if action == "reload" || action == "fresh" {
            let opened = if action == "fresh" {
                ConfigStore::start_fresh(self.paths.clone())
            } else {
                ConfigStore::open(self.paths.clone())
            };
            match opened {
                Ok(store) => *slot = Some(store),
                Err(error) => {
                    if action == "reload" {
                        *slot = None;
                        if let Ok(mut notice) = self.initialization_error.lock() {
                            *notice = Some(error.to_string());
                        }
                        drop(slot);
                        self.events.emit("storage-changed", self.storage_status());
                    }
                    return Err(error);
                }
            }
        } else if action == "import" {
            if slot.as_ref().is_some_and(ConfigStore::is_unlocked) {
                return Err(AppError::PermissionDenied(
                    "Configuration replacement is only available in recovery mode".into(),
                ));
            }
            let selected = self
                .require_grant(selected.ok_or_else(|| {
                    AppError::InvalidInput("Select a configuration file".into())
                })?)?;
            let bytes = crate::services::filesystem::read_bounded(&selected, 32 * 1024 * 1024)?;
            crate::services::config::validate_import(&bytes)?;
            let destination = self.paths.data.join("config.json");
            let previous = if destination.exists() {
                crate::services::filesystem::preserve_original(&destination)?;
                Some(crate::services::filesystem::read_bounded(
                    &destination,
                    32 * 1024 * 1024,
                )?)
            } else {
                None
            };
            crate::services::filesystem::atomic_write(&destination, &bytes)?;
            match ConfigStore::open(self.paths.clone()) {
                Ok(store) => *slot = Some(store),
                Err(error) => {
                    if let Some(previous) = previous {
                        crate::services::filesystem::atomic_write(&destination, &previous)?;
                    } else {
                        std::fs::remove_file(destination)?;
                    }
                    return Err(error);
                }
            }
        } else {
            return Err(AppError::InvalidInput("Unknown recovery action".into()));
        }
        if let Ok(mut error) = self.initialization_error.lock() {
            *error = None;
        }
        let status = slot.as_ref().unwrap().status();
        drop(slot);
        if action == "fresh" {
            return self.finish_configuration_reset();
        }
        self.events.emit("storage-changed", &status);
        Ok(status)
    }

    fn reset_configuration(&self) -> Result<StorageStatus> {
        self.with_store(ConfigStore::reset)?;
        self.finish_configuration_reset()
    }

    fn finish_configuration_reset(&self) -> Result<StorageStatus> {
        let controls_result = crate::services::client_controls::release(self);
        let mut monitor = self
            .monitor
            .lock()
            .map_err(|_| AppError::Internal("Monitor state is unavailable".into()))?;
        *monitor = Monitor::default();
        drop(monitor);
        if let Ok(mut jobs) = self.batches.lock() {
            for (_, token) in jobs.drain() {
                token.cancel();
            }
        }
        if let Ok(mut jobs) = self.restarts.lock() {
            for (_, task) in jobs.drain() {
                task.cancel();
            }
        }
        if let Ok(mut grants) = self.grants.lock() {
            grants.clear();
        }
        let _ = self.discord.set_tab(None);
        let _ = self.http.configure_user_agent(serde_json::json!({}));
        let status = self.storage_status();
        self.events.emit("configuration-reset", ());
        self.events.emit("sessions-changed", serde_json::json!([]));
        self.events.emit("storage-changed", &status);
        controls_result?;
        Ok(status)
    }

    pub fn require_grant(&self, path: &Path) -> Result<PathBuf> {
        let path = normalize_selected_path(path)?;
        if self
            .grants
            .lock()
            .map_err(|_| AppError::Internal("File permissions are unavailable".into()))?
            .contains(&path)
        {
            Ok(path)
        } else {
            Err(AppError::PermissionDenied(
                "Choose this file in Sentra's native file dialog first".into(),
            ))
        }
    }

    pub fn with_catalog<Value>(
        &self,
        operation: impl FnOnce(&Catalog) -> Result<Value>,
    ) -> Result<Value> {
        let mut catalog = self
            .catalog
            .lock()
            .map_err(|_| AppError::Internal("Catalog state is unavailable".into()))?;
        if catalog.is_none() {
            let path = self
                .catalog_path
                .lock()
                .map_err(|_| AppError::Internal("Catalog path is unavailable".into()))?;
            *catalog = Some(Catalog::open(&path)?);
        }
        operation(catalog.as_ref().unwrap())
    }
}

fn normalize_selected_path(path: &Path) -> Result<PathBuf> {
    if !path.is_absolute() || path.is_symlink() {
        return Err(AppError::InvalidInput(
            "Select an absolute, non-symlink path".into(),
        ));
    }
    if path.exists() {
        return path.canonicalize().map_err(Into::into);
    }
    let parent = path
        .parent()
        .ok_or_else(|| AppError::InvalidInput("Selected file has no parent directory".into()))?
        .canonicalize()?;
    let filename = path
        .file_name()
        .ok_or_else(|| AppError::InvalidInput("Selected file has no filename".into()))?;
    Ok(parent.join(filename))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_saved_external_installation_remains_available_after_unlocking_on_startup() {
        let directory = tempfile::tempdir().unwrap();
        let paths = AppPaths {
            data: directory.path().join("Sentra"),
            roblox_logs: directory.path().join("logs"),
            legacy_configs: Vec::new(),
            isolated: true,
        };
        let external = directory.path().join("custom-client");
        std::fs::create_dir(&external).unwrap();
        std::fs::write(external.join("RobloxPlayerBeta.exe"), b"offline fixture").unwrap();
        let external = external.canonicalize().unwrap();
        let selected = external.to_str().unwrap();
        {
            let mut store = ConfigStore::open(paths.clone()).unwrap();
            store
                .write(
                    "settings",
                    serde_json::json!({"defaultInstallationPath":selected}),
                )
                .unwrap();
            store.change_password(Some("123456"), None).unwrap();
        }
        let state = AppState::new(paths).unwrap();
        state.initialize();
        assert_eq!(state.storage_status().state, "locked");
        assert!(
            state
                .installations
                .lock()
                .unwrap()
                .resolve(selected)
                .is_err()
        );
        assert_eq!(state.unlock_vault("123456").unwrap().state, "ready");
        assert_eq!(
            state
                .installations
                .lock()
                .unwrap()
                .resolve(selected)
                .unwrap()
                .path,
            selected
        );
    }

    #[tokio::test]
    async fn renaming_the_active_folder_closes_the_cached_vault_and_requests_recovery() {
        let directory = tempfile::tempdir().unwrap();
        let paths = AppPaths {
            data: directory.path().join("Sentra"),
            roblox_logs: directory.path().join("logs"),
            legacy_configs: Vec::new(),
            isolated: true,
        };
        let state = AppState::new(paths.clone()).unwrap();
        let mut store = ConfigStore::open(paths.clone()).unwrap();
        store.change_password(Some("123456"), None).unwrap();
        store.lock();
        let original = std::fs::read(store.path()).unwrap();
        *state.store.lock().unwrap() = Some(store);
        state.initialized.store(true, Ordering::Release);
        let mut events = state.events.subscribe();
        let renamed = directory.path().join("Sentra-renamed");
        std::fs::rename(&paths.data, &renamed).unwrap();
        let status = state.storage_status();
        assert_eq!(status.state, "recovery");
        assert!(!status.protected);
        assert!(status.can_start_fresh);
        assert!(state.store.lock().unwrap().is_none());
        assert!(state.with_store(|store| store.unlock("123456")).is_err());
        assert!(!paths.data.exists());
        assert_eq!(
            std::fs::read(renamed.join("config.json")).unwrap(),
            original
        );
        assert_eq!(events.try_recv().unwrap().name, "storage-changed");
        assert_eq!(state.recover("fresh", None).unwrap().state, "ready");
        assert!(!state.storage_status().protected);
        assert!(
            state
                .with_store(|store| store.accounts())
                .unwrap()
                .is_empty()
        );
    }

    #[tokio::test]
    async fn failed_reload_does_not_keep_a_stale_vault_or_restore_historical_files() {
        let directory = tempfile::tempdir().unwrap();
        let historical = directory.path().join("historical.json");
        std::fs::write(&historical, br#"{"encrypted":"fixture"}"#).unwrap();
        let paths = AppPaths {
            data: directory.path().join("Sentra"),
            roblox_logs: directory.path().join("logs"),
            legacy_configs: vec![historical.clone()],
            isolated: true,
        };
        let state = AppState::new(paths.clone()).unwrap();
        *state.store.lock().unwrap() = Some(ConfigStore::start_fresh(paths.clone()).unwrap());
        state.initialized.store(true, Ordering::Release);
        std::fs::rename(&paths.data, directory.path().join("Sentra-renamed")).unwrap();
        assert!(state.recover("reload", None).is_err());
        assert!(state.store.lock().unwrap().is_none());
        assert_eq!(state.storage_status().state, "recovery");
        assert!(!paths.data.exists());
        let batch = CancellationToken::new();
        state
            .batches
            .lock()
            .unwrap()
            .insert("fixture".into(), batch.clone());
        let status = state.recover("fresh", None).unwrap();
        assert_eq!(status.state, "ready");
        assert!(!status.protected);
        assert!(batch.is_cancelled());
        assert_eq!(
            std::fs::read(historical).unwrap(),
            br#"{"encrypted":"fixture"}"#
        );
    }

    #[tokio::test]
    async fn replacing_a_locked_configuration_invalidates_the_old_password_prompt() {
        let directory = tempfile::tempdir().unwrap();
        let paths = AppPaths {
            data: directory.path().to_path_buf(),
            roblox_logs: directory.path().join("logs"),
            legacy_configs: Vec::new(),
            isolated: true,
        };
        let state = AppState::new(paths.clone()).unwrap();
        let mut store = ConfigStore::open(paths).unwrap();
        store.change_password(Some("123456"), None).unwrap();
        store.lock();
        let config_path = store.path();
        *state.store.lock().unwrap() = Some(store);
        state.initialized.store(true, Ordering::Release);
        let replacement = br#"{"accounts":[],"settings":{"onboardingCompleted":false}}"#;
        crate::services::filesystem::atomic_write(&config_path, replacement).unwrap();
        let status = state.storage_status();
        assert_eq!(status.state, "recovery");
        assert!(!status.protected);
        assert!(!status.can_start_fresh);
        assert_eq!(std::fs::read(&config_path).unwrap(), replacement);
        assert_eq!(state.recover("reload", None).unwrap().state, "ready");
        assert!(!state.storage_status().protected);
    }

    #[tokio::test]
    async fn explicit_import_is_required_to_restore_historical_password_protection() {
        let directory = tempfile::tempdir().unwrap();
        let historical_paths = AppPaths {
            data: directory.path().join("historical"),
            roblox_logs: directory.path().join("logs"),
            legacy_configs: Vec::new(),
            isolated: true,
        };
        let mut historical = ConfigStore::open(historical_paths).unwrap();
        historical.change_password(Some("123456"), None).unwrap();
        let original = std::fs::read(historical.path()).unwrap();
        let paths = AppPaths {
            data: directory.path().join("Sentra"),
            roblox_logs: directory.path().join("logs"),
            legacy_configs: vec![historical.path()],
            isolated: true,
        };
        let state = AppState::new(paths.clone()).unwrap();
        state.initialized.store(true, Ordering::Release);
        assert!(state.recover("reload", None).is_err());
        assert_eq!(state.storage_status().state, "recovery");
        assert!(!paths.data.exists());
        state.grant(&historical.path()).unwrap();
        assert_eq!(
            state
                .recover("import", Some(&historical.path()))
                .unwrap()
                .state,
            "locked"
        );
        assert!(!state.storage_status().can_start_fresh);
        assert!(state.recover("fresh", None).is_err());
        state.with_store(|store| store.unlock("123456")).unwrap();
        assert_eq!(state.storage_status().state, "ready");
        assert_eq!(std::fs::read(historical.path()).unwrap(), original);
    }

    #[tokio::test]
    async fn confirmed_reset_cancels_owned_jobs_and_clears_tracking_metadata() {
        let directory = tempfile::tempdir().unwrap();
        let paths = AppPaths {
            data: directory.path().to_path_buf(),
            roblox_logs: directory.path().join("logs"),
            legacy_configs: Vec::new(),
            isolated: true,
        };
        let state = AppState::new(paths.clone()).unwrap();
        *state.store.lock().unwrap() = Some(ConfigStore::open(paths).unwrap());
        let batch = CancellationToken::new();
        let restart = CancellationToken::new();
        state
            .batches
            .lock()
            .unwrap()
            .insert("fixture".into(), batch.clone());
        state.restarts.lock().unwrap().insert(
            "fixture".into(),
            crate::services::launcher::RestartTask {
                cancellation: restart.clone(),
                reason: crate::services::launcher::RestartReason::Manual,
            },
        );
        state
            .monitor
            .lock()
            .unwrap()
            .record("session-started", "fixture", "Fixture", "Started");
        let mut events = state.events.subscribe();
        assert_eq!(state.recover("reset", None).unwrap().state, "ready");
        assert!(batch.is_cancelled());
        assert!(restart.is_cancelled());
        assert!(state.monitor.lock().unwrap().events.is_empty());
        assert_eq!(events.try_recv().unwrap().name, "configuration-reset");
    }

    #[tokio::test]
    async fn initialization_failure_unblocks_the_recovery_interface() {
        let directory = tempfile::tempdir().unwrap();
        let state = AppState::new(AppPaths {
            data: directory.path().to_path_buf(),
            roblox_logs: directory.path().join("logs"),
            legacy_configs: Vec::new(),
            isolated: true,
        })
        .unwrap();
        state.fail_initialization();
        tokio::time::timeout(std::time::Duration::from_millis(100), state.wait_ready())
            .await
            .unwrap();
        assert_eq!(state.storage_status().state, "recovery");
        assert!(!directory.path().join("config.json").exists());
    }
}
