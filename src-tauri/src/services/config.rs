use super::filesystem::{atomic_create, atomic_write, preserve_original, read_bounded};
use super::legacy;
use super::paths::AppPaths;
use super::vault::{self, CONFIG_AAD, PasswordKdf, SecretKey};
use crate::error::{AppError, Result};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::time::{Instant, SystemTime};
use subtle::ConstantTimeEq;
use zeroize::Zeroizing;

const MAX_CONFIG_BYTES: usize = 32 * 1024 * 1024;
const READABLE_KEYS: &[&str] = &[
    "settings",
    "sidebarWidth",
    "sidebarCollapsed",
    "accountsViewMode",
    "avatarRenderWidth",
    "favoriteGames",
    "favoriteItems",
    "excludeFullGames",
    "customFonts",
    "activeFont",
    "watcherConfig",
    "robloxSettings",
    "serverHistory",
    "performanceProfiles",
    "launchPresets",
    "discord",
    "macros",
    "sniperConfig",
    "generatorConfig",
];

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Envelope {
    format: String,
    version: u32,
    password: Option<PasswordKdf>,
    settings: Value,
    ciphertext: String,
    #[serde(default)]
    failed_attempts: u32,
    #[serde(default)]
    locked_until: i64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageStatus {
    pub state: String,
    pub protected: bool,
    pub legacy: bool,
    pub config_path: String,
    pub notice: Option<String>,
    pub remaining_attempts: u32,
    pub lockout_seconds: u64,
    pub can_start_fresh: bool,
}

#[derive(PartialEq, Eq)]
struct FileRevision {
    length: u64,
    modified: Option<SystemTime>,
    #[cfg(unix)]
    device: u64,
    #[cfg(unix)]
    inode: u64,
}

impl FileRevision {
    fn from_metadata(metadata: &std::fs::Metadata) -> Self {
        #[cfg(unix)]
        use std::os::unix::fs::MetadataExt;
        Self {
            length: metadata.len(),
            modified: metadata.modified().ok(),
            #[cfg(unix)]
            device: metadata.dev(),
            #[cfg(unix)]
            inode: metadata.ino(),
        }
    }
}

pub struct ConfigStore {
    paths: AppPaths,
    document: Option<Value>,
    envelope: Option<Envelope>,
    pending_legacy: Option<Value>,
    key: Option<SecretKey>,
    fingerprint: Option<Vec<u8>>,
    file_revision: Option<FileRevision>,
    temporary_credentials: HashMap<String, Zeroizing<String>>,
    temporary_passwords: HashMap<String, Zeroizing<String>>,
    temporary_signup_names: HashMap<String, String>,
    legacy_failed_attempts: u32,
    legacy_locked_until: i64,
    last_activity: Instant,
    notice: Option<String>,
    existed: bool,
}

impl ConfigStore {
    pub fn open(paths: AppPaths) -> Result<Self> {
        Self::load(paths, false)
    }

    pub fn start_fresh(paths: AppPaths) -> Result<Self> {
        Self::load(paths, true)
    }

    pub fn configuration_missing(paths: &AppPaths) -> bool {
        matches!(
            std::fs::symlink_metadata(paths.data.join("config.json")),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound
        )
    }

    fn load(paths: AppPaths, start_fresh: bool) -> Result<Self> {
        let destination = paths.data.join("config.json");
        let existed = match std::fs::symlink_metadata(&destination) {
            Ok(metadata) if metadata.is_file() => true,
            Ok(_) => {
                return Err(AppError::RecoveryRequired(
                    "Sentra's configuration path must be a regular file, not a folder or link."
                        .into(),
                ));
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => false,
            Err(error) => {
                return Err(AppError::RecoveryRequired(format!(
                    "Sentra cannot access {}: {error}",
                    destination.display()
                )));
            }
        };
        if start_fresh && existed {
            return Err(AppError::PermissionDenied(
                "A configuration already exists. Starting fresh cannot replace or bypass an existing vault.".into(),
            ));
        }
        if !existed && !start_fresh {
            for candidate in &paths.legacy_configs {
                if !matches!(
                    std::fs::symlink_metadata(candidate),
                    Err(error) if error.kind() == std::io::ErrorKind::NotFound
                ) {
                    return Err(AppError::RecoveryRequired(format!(
                        "No configuration exists at {}. An older location was found at {} and will not be restored automatically. Start fresh to create an empty vault, or choose a backup to import.",
                        destination.display(),
                        candidate.display()
                    )));
                }
            }
        }
        let mut store = Self {
            paths,
            document: None,
            envelope: None,
            pending_legacy: None,
            key: None,
            fingerprint: None,
            file_revision: None,
            temporary_credentials: HashMap::new(),
            temporary_passwords: HashMap::new(),
            temporary_signup_names: HashMap::new(),
            legacy_failed_attempts: 0,
            legacy_locked_until: 0,
            last_activity: Instant::now(),
            notice: None,
            existed,
        };
        if existed {
            let bytes = read_bounded(&destination, MAX_CONFIG_BYTES)?;
            store.fingerprint = Some(Sha256::digest(&bytes).to_vec());
            store.file_revision = Some(FileRevision::from_metadata(&std::fs::metadata(
                &destination,
            )?));
            let document = legacy::unwrap_document(&bytes)?;
            if document.get("format").and_then(Value::as_str) == Some("sentra") {
                let envelope: Envelope = serde_json::from_value(document).map_err(|_| {
                    AppError::RecoveryRequired("Sentra's configuration envelope is invalid".into())
                })?;
                if envelope.version != 3 {
                    return Err(AppError::RecoveryRequired(
                        "This configuration needs a different Sentra version".into(),
                    ));
                }
                store.envelope = Some(envelope);
                if store.envelope.as_ref().unwrap().password.is_none() {
                    store.unlock("")?;
                }
            } else if legacy::needs_password(&document) {
                let attempts = store.paths.data.join("legacy-vault-attempts.json");
                if attempts.exists() {
                    let attempts: Value = serde_json::from_slice(&read_bounded(&attempts, 4096)?)?;
                    if attempts["source"] == hex::encode(Sha256::digest(&bytes)) {
                        store.legacy_failed_attempts =
                            attempts["attempts"].as_u64().unwrap_or(0).min(5) as u32;
                        store.legacy_locked_until = attempts["until"].as_i64().unwrap_or(0);
                    }
                }
                store.pending_legacy = Some(document);
                store.notice = Some(
                    "Enter the original Sentra PIN to migrate this configuration safely.".into(),
                );
            } else {
                let migrated = legacy::migrate(document, None)?;
                store.initialize(migrated, None)?;
                store.notice = Some(format!(
                    "Migrated configuration from {}. The original was preserved.",
                    destination.display()
                ));
            }
        } else {
            store.initialize(
                json!({"accounts":[], "settings":{"onboardingCompleted":false}}),
                None,
            )?;
        }
        store.verify_current()?;
        Ok(store)
    }

    fn initialize(&mut self, mut document: Value, password: Option<&str>) -> Result<()> {
        validate_document(&document)?;
        if document.get("accounts").is_none() {
            document["accounts"] = json!([]);
        }
        let parameters = password.map(|_| PasswordKdf::default());
        let key = if let (Some(password), Some(parameters)) = (password, parameters.as_ref()) {
            vault::derive(password, parameters)?
        } else {
            vault::os_key(&self.paths.data, true, self.paths.isolated)?
        };
        if self.path().exists() && self.envelope.is_none() {
            preserve_original(&self.path())?;
        }
        let envelope = make_envelope(&document, parameters, &key)?;
        self.persist(&envelope)?;
        self.envelope = Some(envelope);
        self.document = Some(document);
        self.key = Some(key);
        self.pending_legacy = None;
        self.last_activity = Instant::now();
        Ok(())
    }

    pub fn path(&self) -> PathBuf {
        self.paths.data.join("config.json")
    }
    pub fn existed(&self) -> bool {
        self.existed
    }
    pub fn ensure_available(&self) -> Result<()> {
        let file = std::fs::File::open(self.path()).map_err(|error| {
            AppError::RecoveryRequired(if error.kind() == std::io::ErrorKind::NotFound {
                "The active configuration is missing. If you renamed or moved the Sentra folder, start fresh or choose a backup. The cached vault has been closed.".into()
            } else {
                format!("Sentra cannot read its active configuration. Check the folder permissions and reload: {error}")
            })
        })?;
        let metadata = file.metadata().map_err(|error| {
            AppError::RecoveryRequired(format!("Sentra cannot inspect its configuration: {error}"))
        })?;
        if !metadata.is_file() {
            return Err(AppError::RecoveryRequired(
                "The active configuration is no longer a regular file. Correct its location and reload.".into(),
            ));
        }
        if self
            .file_revision
            .as_ref()
            .is_some_and(|revision| *revision != FileRevision::from_metadata(&metadata))
        {
            return Err(AppError::RecoveryRequired(
                "Configuration changed outside Sentra. Reload before continuing; the cached vault has been closed.".into(),
            ));
        }
        Ok(())
    }

    fn verify_current(&self) -> Result<()> {
        self.ensure_available()?;
        let bytes = read_bounded(&self.path(), MAX_CONFIG_BYTES).map_err(|error| {
            AppError::RecoveryRequired(format!(
                "Sentra cannot read its active configuration. Reload before continuing: {error}"
            ))
        })?;
        if self.fingerprint.as_ref() != Some(&Sha256::digest(bytes).to_vec()) {
            return Err(AppError::RecoveryRequired(
                "Configuration changed outside Sentra. Reload before continuing; the external changes were not overwritten.".into(),
            ));
        }
        Ok(())
    }

    pub fn reset(&mut self) -> Result<()> {
        self.require_unlocked()?;
        preserve_original(&self.path())?;
        self.initialize(
            json!({"accounts":[],"settings":{"onboardingCompleted":false}}),
            None,
        )?;
        self.temporary_credentials.clear();
        self.temporary_passwords.clear();
        self.temporary_signup_names.clear();
        self.legacy_failed_attempts = 0;
        self.legacy_locked_until = 0;
        self.existed = false;
        self.notice = None;
        Ok(())
    }
    pub fn is_unlocked(&self) -> bool {
        self.document.is_some() && self.key.is_some()
    }

    pub fn status(&self) -> StorageStatus {
        let envelope = self.envelope.as_ref();
        let until = envelope.map_or(self.legacy_locked_until, |value| value.locked_until);
        let remaining = (until - chrono::Utc::now().timestamp_millis()).max(0) as u64;
        StorageStatus {
            state: if self.is_unlocked() {
                "ready"
            } else {
                "locked"
            }
            .into(),
            protected: self.pending_legacy.is_some()
                || envelope.is_some_and(|value| value.password.is_some()),
            legacy: self.pending_legacy.is_some(),
            config_path: self.path().to_string_lossy().into(),
            notice: self.notice.clone(),
            remaining_attempts: if remaining > 0 {
                0
            } else if until > 0 {
                5
            } else {
                5u32.saturating_sub(
                    envelope.map_or(self.legacy_failed_attempts, |value| value.failed_attempts),
                )
            },
            lockout_seconds: remaining.div_ceil(1000),
            can_start_fresh: false,
        }
    }

    pub fn unlock(&mut self, password: &str) -> Result<()> {
        self.verify_current()?;
        if self.status().lockout_seconds > 0 {
            return Err(AppError::Authentication(
                "Too many attempts. Wait for the displayed lockout to expire.".into(),
            ));
        }
        if let Some(document) = self.pending_legacy.as_ref() {
            match legacy::migrate(document.clone(), Some(password)) {
                Ok(migrated) => {
                    self.initialize(migrated, Some(password))?;
                    let attempts = self.paths.data.join("legacy-vault-attempts.json");
                    if attempts.exists() {
                        std::fs::remove_file(attempts)?;
                    }
                    self.legacy_failed_attempts = 0;
                    self.legacy_locked_until = 0;
                    return Ok(());
                }
                Err(error) => {
                    if self.legacy_locked_until > 0 {
                        self.legacy_failed_attempts = 0;
                    }
                    self.legacy_failed_attempts += 1;
                    self.legacy_locked_until = if self.legacy_failed_attempts >= 5 {
                        chrono::Utc::now().timestamp_millis() + 300_000
                    } else {
                        0
                    };
                    atomic_write(
                        &self.paths.data.join("legacy-vault-attempts.json"),
                        &serde_json::to_vec(&json!({
                            "source":hex::encode(self.fingerprint.as_deref().unwrap_or_default()),"attempts":self.legacy_failed_attempts,"until":self.legacy_locked_until
                        }))?,
                    )?;
                    return Err(error);
                }
            }
        }
        let mut envelope = self
            .envelope
            .clone()
            .ok_or_else(|| AppError::RecoveryRequired("No vault envelope is available".into()))?;
        let key = if let Some(parameters) = &envelope.password {
            vault::derive(password, parameters)?
        } else {
            vault::os_key(&self.paths.data, false, self.paths.isolated)?
        };
        match vault::open(&key, &envelope.ciphertext, CONFIG_AAD) {
            Ok(plaintext) => {
                let document: Value = serde_json::from_slice(&plaintext)?;
                validate_document(&document)?;
                self.verify_current()?;
                if envelope.failed_attempts > 0 || envelope.locked_until > 0 {
                    envelope.failed_attempts = 0;
                    envelope.locked_until = 0;
                    self.persist(&envelope)?;
                }
                self.document = Some(document);
                self.envelope = Some(envelope);
                self.key = Some(key);
                self.last_activity = Instant::now();
                Ok(())
            }
            Err(error) => {
                if envelope.password.is_some() {
                    if envelope.locked_until > 0 {
                        envelope.failed_attempts = 0;
                    }
                    envelope.failed_attempts += 1;
                    if envelope.failed_attempts >= 5 {
                        envelope.locked_until = chrono::Utc::now().timestamp_millis() + 300_000;
                    }
                    self.persist(&envelope)?;
                    self.envelope = Some(envelope);
                }
                Err(error)
            }
        }
    }

    pub fn lock(&mut self) {
        self.document = None;
        self.key = None;
        self.temporary_credentials.clear();
        self.temporary_passwords.clear();
        self.temporary_signup_names.clear();
    }

    pub fn touch(&mut self) {
        self.last_activity = Instant::now();
    }

    pub fn idle_lock(&mut self) -> bool {
        let minutes = self
            .document
            .as_ref()
            .and_then(|document| document.pointer("/settings/vaultAutoLockMinutes"))
            .and_then(Value::as_u64)
            .unwrap_or(15);
        if self.status().protected
            && self.is_unlocked()
            && minutes > 0
            && self.last_activity.elapsed().as_secs() >= minutes.clamp(1, 1440) * 60
        {
            self.lock();
            return true;
        }
        false
    }

    pub fn change_password(&mut self, password: Option<&str>, current: Option<&str>) -> Result<()> {
        self.require_unlocked()?;
        if let Some(parameters) = self
            .envelope
            .as_ref()
            .and_then(|envelope| envelope.password.as_ref())
        {
            let candidate = vault::derive(current.unwrap_or_default(), parameters)?;
            if !bool::from(
                candidate
                    .as_ref()
                    .ct_eq(self.key.as_ref().unwrap().as_ref()),
            ) {
                return Err(AppError::Authentication(
                    "The current password is incorrect".into(),
                ));
            }
        }
        let valid_password = password.is_none_or(|password| {
            password.len() <= 1024
                && (password.len() >= 10
                    || (password.len() == 6 && password.bytes().all(|byte| byte.is_ascii_digit())))
        });
        if !valid_password {
            return Err(AppError::InvalidInput(
                "Use a six-digit PIN or a password of at least ten characters".into(),
            ));
        }
        let document = self.document.clone().unwrap();
        self.initialize(document, password)
    }

    pub fn require_unlocked(&self) -> Result<()> {
        if self.is_unlocked() {
            Ok(())
        } else {
            Err(AppError::Locked)
        }
    }

    pub fn read(&self, name: &str) -> Result<Value> {
        if !READABLE_KEYS.contains(&name) {
            return Err(AppError::InvalidInput(
                "Unknown configuration section".into(),
            ));
        }
        if name == "settings" {
            return Ok(self.settings());
        }
        self.require_unlocked()?;
        let document = self.document.as_ref().unwrap();
        let mut value = default_value(name);
        if name == "robloxSettings"
            && let Some(fields) = document.get("settings").and_then(Value::as_object)
            && let Some(defaults) = value.as_object_mut()
        {
            for (key, saved) in fields {
                if defaults.contains_key(key) {
                    defaults.insert(key.clone(), saved.clone());
                }
            }
        }
        if let Some(saved) = document.get(name) {
            if let (Some(defaults), Some(fields)) = (value.as_object_mut(), saved.as_object()) {
                defaults.extend(
                    fields
                        .iter()
                        .map(|(key, value)| (key.clone(), value.clone())),
                );
            } else {
                value = saved.clone();
            }
        }
        Ok(value)
    }

    pub fn settings(&self) -> Value {
        let mut settings = default_settings();
        let saved = self
            .document
            .as_ref()
            .and_then(|document| document.get("settings"))
            .or_else(|| self.envelope.as_ref().map(|envelope| &envelope.settings));
        if let Some(saved) = saved.and_then(Value::as_object) {
            settings.as_object_mut().unwrap().extend(
                saved
                    .iter()
                    .map(|(key, value)| (key.clone(), value.clone())),
            );
        }
        if let Some(profile) = self
            .document
            .as_ref()
            .and_then(|document| document.get("robloxSettings"))
            .and_then(Value::as_object)
        {
            let allowed = default_value("robloxSettings");
            for (key, value) in profile {
                if allowed.get(key).is_some() {
                    settings[key] = value.clone();
                }
            }
        }
        settings["pinCode"] = if self.status().protected {
            json!("SET")
        } else {
            Value::Null
        };
        settings.as_object_mut().unwrap().remove("pinCodeHash");
        settings
    }

    pub fn write(&mut self, name: &str, value: Value) -> Result<()> {
        if !READABLE_KEYS.contains(&name) {
            return Err(AppError::InvalidInput(
                "Unknown configuration section".into(),
            ));
        }
        validate_section(name, &value)?;
        if name == "generatorConfig" {
            super::signup::validate_config(&value)?;
        }
        if ["settings", "robloxSettings"].contains(&name)
            && value
                .get("framerateCapValue")
                .is_some_and(|value| value.as_u64().is_some_and(|fps| fps > 360))
        {
            return Err(AppError::InvalidInput(
                "Frame cap must be between 15 and 360.".into(),
            ));
        }
        self.update(|document| {
            if [
                "settings",
                "watcherConfig",
                "robloxSettings",
                "generatorConfig",
            ]
            .contains(&name)
            {
                let mut merged = document.get(name).cloned().unwrap_or_else(|| json!({}));
                let fields = merged.as_object_mut().ok_or_else(|| {
                    AppError::RecoveryRequired("Stored settings are invalid".into())
                })?;
                fields.extend(value.as_object().unwrap().clone());
                document[name] = merged;
                if name == "settings" {
                    let allowed = default_value("robloxSettings");
                    for (key, value) in value.as_object().unwrap() {
                        if allowed.get(key).is_some() {
                            if !document["robloxSettings"].is_object() {
                                document["robloxSettings"] = json!({});
                            }
                            document["robloxSettings"][key] = value.clone();
                        }
                    }
                }
            } else {
                document[name] = value;
            }
            Ok(())
        })
    }

    pub fn update(&mut self, update: impl FnOnce(&mut Value) -> Result<()>) -> Result<()> {
        self.require_unlocked()?;
        let mut document = self.document.clone().unwrap();
        update(&mut document)?;
        validate_document(&document)?;
        let envelope = make_envelope(
            &document,
            self.envelope
                .as_ref()
                .and_then(|envelope| envelope.password.clone()),
            self.key.as_ref().unwrap(),
        )?;
        self.persist(&envelope)?;
        self.envelope = Some(envelope);
        self.document = Some(document);
        Ok(())
    }

    fn persist(&mut self, envelope: &Envelope) -> Result<()> {
        if self.fingerprint.is_some() {
            self.verify_current()?;
        } else if !Self::configuration_missing(&self.paths) {
            return Err(AppError::RecoveryRequired(
                "A configuration appeared outside Sentra; refusing to overwrite it".into(),
            ));
        }
        let bytes = serde_json::to_vec_pretty(envelope)?;
        if bytes.len() > MAX_CONFIG_BYTES {
            return Err(AppError::InvalidInput("Configuration is too large".into()));
        }
        if self.fingerprint.is_some() {
            atomic_write(&self.path(), &bytes)?;
        } else {
            atomic_create(&self.path(), &bytes)?;
        }
        self.fingerprint = Some(Sha256::digest(&bytes).to_vec());
        self.file_revision = Some(FileRevision::from_metadata(&std::fs::metadata(
            self.path(),
        )?));
        Ok(())
    }

    pub fn accounts(&self) -> Result<Vec<Value>> {
        self.require_unlocked()?;
        Ok(self
            .document
            .as_ref()
            .unwrap()
            .get("accounts")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default()
            .into_iter()
            .map(|mut account| {
                let identifier = account
                    .get("id")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_owned();
                for field in [
                    "username",
                    "displayName",
                    "notes",
                    "avatarUrl",
                    "lastActive",
                ] {
                    if account.get(field).is_none() {
                        account[field] = json!("");
                    }
                }
                if account.get("userId").is_none() {
                    account["userId"] =
                        json!(if identifier.bytes().all(|byte| byte.is_ascii_digit()) {
                            identifier.as_str()
                        } else {
                            ""
                        });
                }
                if account.get("status").is_none() {
                    account["status"] = json!("Offline");
                }
                for field in [
                    "robuxBalance",
                    "friendCount",
                    "followerCount",
                    "followingCount",
                ] {
                    if account.get(field).is_none() {
                        account[field] = json!(0);
                    }
                }
                if account
                    .get("cookie")
                    .and_then(Value::as_str)
                    .is_some_and(|cookie| !cookie.is_empty())
                {
                    account["cookie"] = json!(format!("sentra-account:{identifier}"));
                }
                account.as_object_mut().unwrap().remove("password");
                account
            })
            .collect())
    }

    pub fn merge_accounts(&mut self, expected: Vec<Value>, proposed: Vec<Value>) -> Result<()> {
        let current = self.accounts()?;
        let accounts = crate::services::account_merge::merge(&current, &expected, &proposed)?;
        if current == accounts {
            return Ok(());
        }
        self.save_accounts(accounts)
    }

    pub fn merge_generated_account(
        &mut self,
        expected: Vec<Value>,
        proposed: Vec<Value>,
        generated_account_id: &str,
    ) -> Result<()> {
        let current = self.accounts()?;
        let accounts = crate::services::account_merge::merge(&current, &expected, &proposed)?;
        self.save_accounts_with_generation(accounts, Some(generated_account_id))
    }

    pub fn save_accounts(&mut self, accounts: Vec<Value>) -> Result<()> {
        self.save_accounts_with_generation(accounts, None)
    }

    fn save_accounts_with_generation(
        &mut self,
        accounts: Vec<Value>,
        generated_account_id: Option<&str>,
    ) -> Result<()> {
        let previous = self
            .document
            .as_ref()
            .and_then(|document| document.get("accounts"))
            .and_then(Value::as_array)
            .cloned()
            .ok_or(AppError::Locked)?;
        let mut resolved = Vec::with_capacity(accounts.len());
        for mut account in accounts {
            let identifier = account
                .get("id")
                .and_then(Value::as_str)
                .ok_or_else(|| AppError::InvalidInput("Account ID is required".into()))?
                .to_owned();
            if let Some(cookie) = account
                .get("cookie")
                .and_then(Value::as_str)
                .map(str::to_owned)
            {
                if let Some(reference) = cookie.strip_prefix("sentra-account:")
                    && reference != identifier
                {
                    return Err(AppError::InvalidInput(
                        "Account reference does not match the account ID".into(),
                    ));
                }
                if let Some(password) = self.temporary_passwords.get(&cookie)
                    && self.temporary_signup_names.get(&cookie).is_none_or(|name| {
                        account["username"]
                            .as_str()
                            .is_some_and(|actual| actual.eq_ignore_ascii_case(name))
                    })
                {
                    account["password"] = json!(&**password);
                }
                account["cookie"] = json!(&*self.credential(&cookie)?);
            }
            if account.get("password").is_none()
                && let Some(password) = previous
                    .iter()
                    .find(|entry| entry["id"] == identifier)
                    .and_then(|entry| entry.get("password"))
            {
                account["password"] = password.clone();
            }
            if let Some(reference) = account["password"]
                .as_str()
                .filter(|value| value.starts_with("sentra-password:"))
                .map(str::to_owned)
            {
                account["password"] =
                    json!(&**self.temporary_passwords.get(&reference).ok_or_else(|| {
                        AppError::Authentication(
                            "This password import expired. Import the backup again.".into(),
                        )
                    })?);
            }
            resolved.push(account);
        }
        self.update(|document| {
            document["accounts"] = json!(resolved);
            if let Some(identifier) = generated_account_id {
                super::signup::record_completed(document, identifier)?;
            }
            Ok(())
        })
    }

    pub fn credential(&self, reference: &str) -> Result<Zeroizing<String>> {
        self.require_unlocked()?;
        if let Some(identifier) = reference.strip_prefix("sentra-account:") {
            let cookie = self
                .document
                .as_ref()
                .unwrap()
                .get("accounts")
                .and_then(Value::as_array)
                .and_then(|accounts| accounts.iter().find(|account| account["id"] == identifier))
                .and_then(|account| account.get("cookie"))
                .and_then(Value::as_str)
                .ok_or_else(|| {
                    AppError::Authentication("The stored account has no session credential".into())
                })?;
            return Ok(Zeroizing::new(cookie.to_owned()));
        }
        if reference.starts_with("sentra-session:") {
            return self
                .temporary_credentials
                .get(reference)
                .cloned()
                .ok_or_else(|| {
                    AppError::Authentication("This import session expired. Sign in again.".into())
                });
        }
        normalize_cookie(reference).map(Zeroizing::new)
    }

    pub fn remember_cookie(&mut self, cookie: &str) -> Result<String> {
        self.require_unlocked()?;
        if self.temporary_credentials.len() >= 5000 {
            return Err(AppError::InvalidInput(
                "Too many pending account imports".into(),
            ));
        }
        let token = format!("sentra-session:{}", uuid::Uuid::new_v4());
        self.temporary_credentials
            .insert(token.clone(), Zeroizing::new(normalize_cookie(cookie)?));
        Ok(token)
    }

    pub fn backup_document(&self) -> Result<Value> {
        self.require_unlocked()?;
        Ok(self.document.clone().unwrap())
    }

    pub fn session_cache(&self) -> Result<Value> {
        self.require_unlocked()?;
        Ok(self
            .document
            .as_ref()
            .and_then(|document| document.get("nativeSessions"))
            .cloned()
            .unwrap_or_else(|| json!([])))
    }

    pub fn remember_password(&mut self, reference: &str, password: &str) -> Result<()> {
        self.require_unlocked()?;
        if !self.temporary_credentials.contains_key(reference) || password.len() > 4096 {
            return Err(AppError::InvalidInput(
                "Invalid pending account secret".into(),
            ));
        }
        self.temporary_passwords
            .insert(reference.into(), Zeroizing::new(password.into()));
        Ok(())
    }

    pub fn remember_signup_password(
        &mut self,
        reference: &str,
        password: &str,
        username: &str,
    ) -> Result<()> {
        self.remember_password(reference, password)?;
        self.temporary_signup_names
            .insert(reference.into(), username.into());
        Ok(())
    }

    pub fn remember_import_password(&mut self, password: &str) -> Result<String> {
        self.require_unlocked()?;
        if password.len() > 4096 || self.temporary_passwords.len() > 5000 {
            return Err(AppError::InvalidInput(
                "Password import exceeds safe limits".into(),
            ));
        }
        let reference = format!("sentra-password:{}", uuid::Uuid::new_v4());
        self.temporary_passwords
            .insert(reference.clone(), Zeroizing::new(password.into()));
        Ok(reference)
    }

    pub fn account_secret(&self, account_id: &str, field: &str) -> Result<String> {
        self.require_unlocked()?;
        if !["cookie", "password"].contains(&field) {
            return Err(AppError::InvalidInput("Unknown account secret".into()));
        }
        self.document
            .as_ref()
            .and_then(|document| document["accounts"].as_array())
            .and_then(|accounts| accounts.iter().find(|account| account["id"] == account_id))
            .and_then(|account| account[field].as_str())
            .map(str::to_owned)
            .ok_or_else(|| {
                AppError::InvalidInput("This account has no saved secret of that kind".into())
            })
    }

    pub fn rotate_cookie(&mut self, reference: &str, cookie: &str) -> Result<()> {
        let cookie = normalize_cookie(cookie)?;
        if self
            .credential(reference)
            .is_ok_and(|current| *current == cookie)
        {
            return Ok(());
        }
        if let Some(account_id) = reference.strip_prefix("sentra-account:") {
            self.update(|document| {
                let account = document["accounts"]
                    .as_array_mut()
                    .and_then(|accounts| {
                        accounts
                            .iter_mut()
                            .find(|account| account["id"] == account_id)
                    })
                    .ok_or_else(|| AppError::InvalidInput("Account no longer exists".into()))?;
                account["cookie"] = json!(cookie);
                Ok(())
            })
        } else if let Some(current) = self.temporary_credentials.get_mut(reference) {
            *current = Zeroizing::new(cookie);
            Ok(())
        } else {
            Ok(())
        }
    }

    pub fn edit_list(&mut self, name: &str, action: &str, value: Value) -> Result<()> {
        if name == "launchPresets" {
            return self.update(|document| super::launch_presets::edit(document, action, value));
        }
        if !["favoriteGames", "favoriteItems", "customFonts"].contains(&name)
            || !["add", "remove"].contains(&action)
        {
            return Err(AppError::InvalidInput("Invalid collection change".into()));
        }
        if (name == "favoriteGames"
            && !value.as_str().is_some_and(|value| {
                !value.is_empty()
                    && value.len() < 32
                    && value.bytes().all(|byte| byte.is_ascii_digit())
            }))
            || (name == "favoriteItems" && !value["id"].is_u64())
            || (name == "customFonts"
                && action == "add"
                && (!value["family"].is_string() || !value["url"].is_string()))
        {
            return Err(AppError::InvalidInput("Invalid collection item".into()));
        }
        self.update(|document| {
            if document.get(name).is_none() {
                document[name] = json!([]);
            }
            let items = document[name]
                .as_array_mut()
                .ok_or_else(|| AppError::RecoveryRequired("Saved collection is invalid".into()))?;
            if items.len() > 10_000 {
                return Err(AppError::InvalidInput("Collection is too large".into()));
            }
            items.retain(|item| match name {
                "favoriteItems" => item["id"] != value["id"],
                "customFonts" => {
                    item["family"]
                        != if value.is_string() {
                            value.clone()
                        } else {
                            value["family"].clone()
                        }
                }
                _ => item != &value,
            });
            if action == "add" {
                if items.len() >= 10_000 {
                    return Err(AppError::InvalidInput("Collection is too large".into()));
                }
                items.push(value);
            }
            Ok(())
        })
    }
}

pub fn validate_import(bytes: &[u8]) -> Result<()> {
    let document = legacy::unwrap_document(bytes)?;
    if document["format"] == "sentra" {
        let envelope: Envelope = serde_json::from_value(document)?;
        if envelope.version != 3 || envelope.ciphertext.len() < 28 {
            return Err(AppError::InvalidInput(
                "Unsupported or damaged native configuration".into(),
            ));
        }
    } else if !legacy::needs_password(&document) {
        if !["accounts", "encryptedAccounts", "settings"]
            .iter()
            .any(|key| document.get(*key).is_some())
        {
            return Err(AppError::InvalidInput(
                "The file is not a Sentra configuration".into(),
            ));
        }
        validate_document(&legacy::migrate(document, None)?)?;
    }
    Ok(())
}

fn make_envelope(
    document: &Value,
    password: Option<PasswordKdf>,
    key: &[u8; 32],
) -> Result<Envelope> {
    let plaintext = Zeroizing::new(serde_json::to_vec(document)?);
    Ok(Envelope {
        format: "sentra".into(),
        version: 3,
        password,
        settings: document
            .get("settings")
            .cloned()
            .unwrap_or_else(|| json!({})),
        ciphertext: vault::seal(key, &plaintext, CONFIG_AAD)?,
        failed_attempts: 0,
        locked_until: 0,
    })
}

pub fn normalize_cookie(raw: &str) -> Result<String> {
    if raw.len() > 32_768 || raw.contains(['\r', '\n', '\0']) {
        return Err(AppError::InvalidInput("Invalid session credential".into()));
    }
    let trimmed = raw.trim();
    let cookie = trimmed
        .split_once(".ROBLOSECURITY=")
        .map_or(trimmed, |(_, value)| {
            value.split(';').next().unwrap_or_default()
        });
    if cookie.is_empty() || cookie.contains(';') {
        return Err(AppError::InvalidInput(
            "A non-empty Roblox session cookie is required".into(),
        ));
    }
    Ok(cookie.to_owned())
}

fn validate_document(document: &Value) -> Result<()> {
    if !document.is_object() {
        return Err(AppError::RecoveryRequired(
            "Configuration is not an object".into(),
        ));
    }
    if let Some(accounts) = document.get("accounts") {
        let accounts = accounts.as_array().ok_or_else(|| {
            AppError::RecoveryRequired("Account collection is not an array".into())
        })?;
        if accounts.len() > 5000 {
            return Err(AppError::InvalidInput(
                "At most 5000 accounts can be stored".into(),
            ));
        }
        let mut identifiers = HashSet::new();
        for account in accounts {
            let identifier = account
                .get("id")
                .and_then(Value::as_str)
                .unwrap_or_default();
            if !account.is_object()
                || identifier.is_empty()
                || identifier.len() > 128
                || !identifiers.insert(identifier)
            {
                return Err(AppError::InvalidInput(
                    "Every account needs a unique, non-empty ID".into(),
                ));
            }
            for (name, limit) in [
                ("username", 256),
                ("displayName", 256),
                ("userId", 128),
                ("cookie", 32768),
                ("password", 4096),
                ("notes", 131072),
                ("avatarUrl", 8192),
                ("lastActive", 256),
            ] {
                if account
                    .get(name)
                    .is_some_and(|value| !value.as_str().is_some_and(|value| value.len() <= limit))
                {
                    return Err(AppError::InvalidInput(format!(
                        "Account {name} is invalid or too long"
                    )));
                }
            }
        }
    }
    for name in READABLE_KEYS {
        if let Some(value) = document.get(*name) {
            validate_section(name, value)?;
        }
    }
    Ok(())
}

fn validate_section(name: &str, value: &Value) -> Result<()> {
    if name == "launchPresets" {
        return super::launch_presets::validate_list(value);
    }
    if serde_json::to_vec(value)?.len() > 4 * 1024 * 1024 {
        return Err(AppError::InvalidInput(
            "Settings section is too large".into(),
        ));
    }
    match name {
        "sidebarCollapsed" | "excludeFullGames" if !value.is_boolean() => {
            return Err(AppError::InvalidInput(format!("{name} must be a boolean")));
        }
        "sidebarWidth" | "avatarRenderWidth"
            if !value
                .as_u64()
                .is_some_and(|width| (80..=4096).contains(&width)) =>
        {
            return Err(AppError::InvalidInput(format!(
                "{name} must be between 80 and 4096"
            )));
        }
        "accountsViewMode"
            if !value
                .as_str()
                .is_some_and(|mode| ["list", "grid"].contains(&mode)) =>
        {
            return Err(AppError::InvalidInput("Unknown account view mode".into()));
        }
        "activeFont"
            if !value.is_null() && !value.as_str().is_some_and(|font| font.len() <= 256) =>
        {
            return Err(AppError::InvalidInput("Invalid active font".into()));
        }
        "favoriteGames"
        | "favoriteItems"
        | "customFonts"
        | "serverHistory"
        | "performanceProfiles"
        | "macros"
            if !value.as_array().is_some_and(|items| items.len() <= 10_000) =>
        {
            return Err(AppError::InvalidInput(format!(
                "{name} must be a bounded list"
            )));
        }
        _ => {}
    }
    if ["settings", "watcherConfig", "robloxSettings", "discord"].contains(&name) {
        let fields = value
            .as_object()
            .ok_or_else(|| AppError::InvalidInput("Settings must be an object".into()))?;
        if fields.keys().any(|key| {
            ["pinCodeHash", "pinCode", "__proto__", "constructor"].contains(&key.as_str())
        }) {
            return Err(AppError::InvalidInput(
                "Protected settings must use their dedicated command".into(),
            ));
        }
        for key in [
            "enabled",
            "allowMultipleInstances",
            "sidebarCollapsed",
            "privacyMode",
            "useDynamicAccentColor",
            "showSidebarProfileCard",
            "autoRestart",
            "antiAfkEnabled",
            "framerateCapEnabled",
            "lowEndGraphics",
            "enableRAMLimiter",
            "enableCPULimiter",
            "enableClientTimeout",
            "enableOptimizations",
            "optimizeRamEnabled",
            "renameWindowsEnabled",
            "timeoutRelaunchEnabled",
            "windowLayoutEnabled",
        ] {
            if fields.get(key).is_some_and(|value| !value.is_boolean()) {
                return Err(AppError::InvalidInput(format!("{key} must be a boolean")));
            }
        }
        for (key, minimum, maximum) in [
            ("vaultAutoLockMinutes", 0.0, 1440.0),
            ("antiAfkIntervalMinutes", 1.0, 19.0),
            // Preserve readable legacy caps; new writes use the supported limit.
            ("framerateCapValue", 15.0, 1000.0),
            ("ramLimitMB", 128.0, 131072.0),
            ("cpuLimitPercent", 1.0, 100.0),
            ("checkIntervalMs", 1000.0, 60000.0),
            ("restartDelaySeconds", 1.0, 300.0),
            ("maxRestartAttempts", 0.0, 10.0),
            ("cpuOptimization", 0.0, 100.0),
            ("ramOptimization", 100.0, 16384.0),
            ("timeoutRelaunchSeconds", 60.0, 86400.0),
            ("windowLayoutSpacing", 0.0, 64.0),
            ("windowLayoutColumns", 1.0, 16.0),
            ("windowLayoutWidth", 0.0, 3840.0),
            ("windowLayoutHeight", 0.0, 2160.0),
        ] {
            if let Some(value) = fields.get(key)
                && !value
                    .as_u64()
                    .is_some_and(|value| (minimum..=maximum).contains(&(value as f64)))
            {
                return Err(AppError::InvalidInput(format!(
                    "{key} must be between {minimum} and {maximum}"
                )));
            }
        }
        for (key, minimum) in [("windowLayoutWidth", 200), ("windowLayoutHeight", 150)] {
            if fields
                .get(key)
                .and_then(Value::as_u64)
                .is_some_and(|size| size != 0 && size < minimum)
            {
                return Err(AppError::InvalidInput(format!(
                    "{key} must be zero (automatic) or at least {minimum}"
                )));
            }
        }
        if fields.get("windowLayoutPattern").is_some_and(|value| {
            !value
                .as_str()
                .is_some_and(|value| ["grid", "rows", "columns", "cascade"].contains(&value))
        }) {
            return Err(AppError::InvalidInput(
                "Invalid client-window layout pattern".into(),
            ));
        }
        if fields.get("defaultInstallationPath").is_some_and(|value| {
            !value.is_null()
                && !value.as_str().is_some_and(|value| {
                    value.len() <= 4096 && std::path::Path::new(value).is_absolute()
                })
        }) {
            return Err(AppError::InvalidInput(
                "The default installation must be an absolute path".into(),
            ));
        }
    }
    Ok(())
}

fn default_value(name: &str) -> Value {
    match name {
        "sidebarWidth" => json!(240),
        "sidebarCollapsed" | "excludeFullGames" => json!(false),
        "accountsViewMode" => json!("list"),
        "avatarRenderWidth" => json!(350),
        "activeFont" => Value::Null,
        "watcherConfig" => {
            json!({"enabled":true,"autoRestart":false,"restartDelaySeconds":10,"checkIntervalMs":3000,"logCheckIntervalMs":3000,"maxRestartAttempts":3,"enableRAMLimiter":false,"ramLimitMB":4096,"enableClientTimeout":false,"clientTimeoutSeconds":300,"enableCPULimiter":false,"cpuLimitPercent":50})
        }
        "robloxSettings" => {
            json!({"defaultPhysicsEngine":"Terrain","enableOptimizations":false,"memoryLimit":0,"useDirectX12":false,"lowEndGraphics":false,"disableDualChannelAudio":false,"antiAfkEnabled":false,"antiAfkIntervalMinutes":10,"renameWindowsEnabled":false,"framerateCapEnabled":false,"framerateCapValue":60,"optimizeRamEnabled":false,"ramOptimization":1024,"cpuOptimization":0,"headlessModeEnabled":false,"timeoutRelaunchEnabled":false,"timeoutRelaunchSeconds":3600,"windowLayoutEnabled":false,"windowLayoutPattern":"grid","windowLayoutSpacing":12,"windowLayoutColumns":3,"windowLayoutWidth":0,"windowLayoutHeight":0})
        }
        "discord" | "generatorConfig" | "sniperConfig" => json!({}),
        _ => json!([]),
    }
}

fn default_settings() -> Value {
    json!({"primaryAccountId":null,"allowMultipleInstances":false,"multiInstanceMethod":"mutex","defaultInstallationPath":null,"accentColor":"#e05c1a","useDynamicAccentColor":false,"theme":"system","tint":"neutral","showSidebarProfileCard":true,"privacyMode":false,"sidebarTabOrder":["Accounts","Profile","Friends","Groups","Games","Avatar","Catalog","Inventory","Transactions","Watcher","Install","Logs","Settings"],"sidebarHiddenTabs":[],"pinCode":null,"showReturnPageButton":false,"navLayout":"sidebar","vaultAutoLockMinutes":15,"userAgentSettings":{"currentUserAgentIndex":0,"autoSwapUserAgent":false,"autoSwapIntervalMinutes":30}})
}

#[cfg(test)]
mod tests {
    use super::*;

    fn paths(directory: &std::path::Path) -> AppPaths {
        AppPaths {
            data: directory.to_path_buf(),
            roblox_logs: directory.join("logs"),
            legacy_configs: Vec::new(),
            isolated: true,
        }
    }

    #[test]
    fn generated_account_and_history_are_saved_together_without_duplicate_records() {
        let directory = tempfile::tempdir().unwrap();
        let location = paths(directory.path());
        let mut store = ConfigStore::open(location.clone()).unwrap();
        store.write("generatorConfig", json!({"usernamePrefix":"fixture_","createdAccounts":[{"id":"other","source":"sniper","createdAt":1000}]})).unwrap();
        let reference = store
            .remember_cookie("synthetic-generated-session")
            .unwrap();
        store.merge_generated_account(vec![], vec![json!({"id":"generated","userId":"123","username":"GeneratedFixture","cookie":reference})], "generated").unwrap();
        let settings = store.read("generatorConfig").unwrap();
        assert_eq!(settings["usernamePrefix"], "fixture_");
        assert_eq!(settings["createdAccounts"][0]["source"], "sniper");
        assert_eq!(settings["createdAccounts"][1]["id"], "generated");
        assert_eq!(settings["createdAccounts"][1]["source"], "generator");
        assert!(
            settings["createdAccounts"][1]["createdAt"]
                .as_i64()
                .unwrap()
                > 0
        );
        let accounts = store.accounts().unwrap();
        assert_eq!(accounts[0]["cookie"], "sentra-account:generated");
        assert!(accounts[0].get("password").is_none());
        store
            .merge_generated_account(accounts.clone(), accounts.clone(), "generated")
            .unwrap();
        assert_eq!(store.read("generatorConfig").unwrap(), settings);
        let bytes = std::fs::read_to_string(store.path()).unwrap();
        assert!(!bytes.contains("GeneratedFixture"));
        assert!(!bytes.contains("synthetic-generated-session"));
        let reloaded = ConfigStore::open(location).unwrap();
        assert_eq!(reloaded.accounts().unwrap(), accounts);
        assert_eq!(reloaded.read("generatorConfig").unwrap(), settings);
        assert_eq!(
            reloaded.account_secret("generated", "cookie").unwrap(),
            "synthetic-generated-session"
        );
    }

    #[test]
    fn generator_preference_and_history_only_writes_preserve_other_fields() {
        let directory = tempfile::tempdir().unwrap();
        let mut store = ConfigStore::open(paths(directory.path())).unwrap();
        let history = json!([{"id":"generated","source":"generator","createdAt":1000}]);
        store.write("generatorConfig", json!({"usernamePrefix":"fixture_","passwordLength":20,"birthDate":"2000-01-02","createdAccounts":history})).unwrap();
        store
            .write("generatorConfig", json!({"multiGenerateCount":5}))
            .unwrap();
        let settings = store.read("generatorConfig").unwrap();
        assert_eq!(settings["createdAccounts"], history);
        assert_eq!(settings["passwordLength"], 20);
        assert_eq!(settings["multiGenerateCount"], 5);
        store
            .write("generatorConfig", json!({"createdAccounts":[]}))
            .unwrap();
        let settings = store.read("generatorConfig").unwrap();
        assert_eq!(settings["createdAccounts"], json!([]));
        assert_eq!(settings["usernamePrefix"], "fixture_");
        assert_eq!(settings["birthDate"], "2000-01-02");
        let bytes = std::fs::read(store.path()).unwrap();
        assert!(
            store
                .write("generatorConfig", json!({"passwordLength":1}))
                .is_err()
        );
        assert_eq!(store.read("generatorConfig").unwrap(), settings);
        assert_eq!(std::fs::read(store.path()).unwrap(), bytes);
    }

    #[test]
    fn invalid_generation_metadata_rolls_back_the_entire_account_save() {
        let directory = tempfile::tempdir().unwrap();
        let mut store = ConfigStore::open(paths(directory.path())).unwrap();
        let reference = store.remember_cookie("synthetic-pending-session").unwrap();
        let account = json!({"id":"generated","cookie":reference});
        for history in [json!([]), json!(null)] {
            store
                .write("generatorConfig", json!({"createdAccounts":history}))
                .unwrap();
            let settings = store.read("generatorConfig").unwrap();
            let bytes = std::fs::read(store.path()).unwrap();
            let identifier = if history.is_null() {
                "generated"
            } else {
                "missing"
            };
            assert!(
                store
                    .merge_generated_account(vec![], vec![account.clone()], identifier)
                    .is_err()
            );
            assert!(store.accounts().unwrap().is_empty());
            assert_eq!(store.read("generatorConfig").unwrap(), settings);
            assert_eq!(std::fs::read(store.path()).unwrap(), bytes);
            assert_eq!(
                &*store.credential(&reference).unwrap(),
                "synthetic-pending-session"
            );
        }
        store
            .write("generatorConfig", json!({"createdAccounts":[]}))
            .unwrap();
        store
            .merge_generated_account(vec![], vec![account], "generated")
            .unwrap();
        assert_eq!(store.accounts().unwrap().len(), 1);
    }

    #[test]
    fn failed_generated_save_does_not_publish_accounts_or_history_or_overwrite_external_edits() {
        let directory = tempfile::tempdir().unwrap();
        let location = paths(directory.path());
        let mut store = ConfigStore::open(location.clone()).unwrap();
        let reference = store.remember_cookie("synthetic-pending-session").unwrap();
        let settings = store.read("generatorConfig").unwrap();
        let external = format!("{}\n ", std::fs::read_to_string(store.path()).unwrap());
        std::fs::write(store.path(), &external).unwrap();
        assert!(
            store
                .merge_generated_account(
                    vec![],
                    vec![json!({"id":"generated","cookie":reference})],
                    "generated"
                )
                .is_err()
        );
        assert!(store.accounts().unwrap().is_empty());
        assert_eq!(store.read("generatorConfig").unwrap(), settings);
        assert_eq!(std::fs::read_to_string(store.path()).unwrap(), external);
        let reloaded = ConfigStore::open(location).unwrap();
        assert!(reloaded.accounts().unwrap().is_empty());
        assert_eq!(reloaded.read("generatorConfig").unwrap(), settings);
    }

    #[test]
    fn generated_save_preserves_concurrent_account_edits() {
        let directory = tempfile::tempdir().unwrap();
        let mut store = ConfigStore::open(paths(directory.path())).unwrap();
        store
            .save_accounts(vec![json!({"id":"existing","notes":"original"})])
            .unwrap();
        let snapshot = store.accounts().unwrap();
        let mut edited = snapshot.clone();
        edited[0]["notes"] = json!("concurrent edit");
        store.save_accounts(edited).unwrap();
        let mut proposed = snapshot.clone();
        proposed.push(json!({"id":"generated","cookie":"synthetic-generated-session"}));
        store
            .merge_generated_account(snapshot, proposed, "generated")
            .unwrap();
        let accounts = store.accounts().unwrap();
        assert_eq!(accounts.len(), 2);
        assert_eq!(accounts[0]["notes"], "concurrent edit");
        assert_eq!(
            store.read("generatorConfig").unwrap()["createdAccounts"][0]["id"],
            "generated"
        );
    }

    #[test]
    fn launch_presets_are_encrypted_and_survive_reload_with_atomic_item_changes() {
        let directory = tempfile::tempdir().unwrap();
        let mut store = ConfigStore::open(paths(directory.path())).unwrap();
        assert_eq!(store.read("launchPresets").unwrap(), json!([]));
        let first = json!({"id":uuid::Uuid::new_v4().to_string(),"name":"Private evening","placeId":123,"privateServerTarget":"12345678901234567890","accountIds":["one"]});
        let second = json!({"id":uuid::Uuid::new_v4().to_string(),"name":"Public game","placeId":456,"privateServerTarget":"","accountIds":[]});
        store
            .edit_list("launchPresets", "add", first.clone())
            .unwrap();
        store
            .edit_list("launchPresets", "add", second.clone())
            .unwrap();
        let bytes = std::fs::read(directory.path().join("config.json")).unwrap();
        let envelope = String::from_utf8(bytes.clone()).unwrap();
        assert!(!envelope.contains("Private evening"));
        assert!(!envelope.contains("12345678901234567890"));
        let mut reopened = ConfigStore::open(paths(directory.path())).unwrap();
        assert_eq!(
            reopened.read("launchPresets").unwrap(),
            json!([first.clone(), second.clone()])
        );
        let mut invalid = first.clone();
        invalid["placeId"] = json!(0);
        assert!(reopened.edit_list("launchPresets", "add", invalid).is_err());
        assert_eq!(
            std::fs::read(directory.path().join("config.json")).unwrap(),
            bytes
        );
        reopened
            .edit_list("launchPresets", "remove", first["id"].clone())
            .unwrap();
        assert_eq!(reopened.read("launchPresets").unwrap(), json!([second]));
    }

    #[test]
    fn renderer_performance_preferences_reach_native_launch_settings() {
        let directory = tempfile::tempdir().unwrap();
        let mut store = ConfigStore::open(paths(directory.path())).unwrap();
        store.write("settings", json!({"framerateCapEnabled":true,"framerateCapValue":45,"antiAfkEnabled":true,"antiAfkIntervalMinutes":8})).unwrap();
        let profile = store.read("robloxSettings").unwrap();
        assert_eq!(profile["framerateCapValue"], 45);
        assert_eq!(profile["framerateCapEnabled"], true);
        assert_eq!(profile["antiAfkEnabled"], true);
        assert_eq!(profile["antiAfkIntervalMinutes"], 8);
    }

    #[test]
    fn submitted_signup_password_is_encrypted_and_never_in_renderer_account_data() {
        let directory = tempfile::tempdir().unwrap();
        let mut store = ConfigStore::open(paths(directory.path())).unwrap();
        let reference = store.remember_cookie("fixture-signup-cookie").unwrap();
        store
            .remember_signup_password(&reference, "FixtureSignupPassword2!", "FixtureUser")
            .unwrap();
        store
            .merge_generated_account(
                vec![],
                vec![json!({"id":"generated","username":"fixtureuser","cookie":reference})],
                "generated",
            )
            .unwrap();
        let bytes = std::fs::read_to_string(store.path()).unwrap();
        assert!(!bytes.contains("FixtureSignupPassword2!"));
        assert!(!bytes.contains("fixture-signup-cookie"));
        let mut reopened = ConfigStore::open(paths(directory.path())).unwrap();
        assert_eq!(
            reopened.account_secret("generated", "password").unwrap(),
            "FixtureSignupPassword2!"
        );
        let accounts = reopened.accounts().unwrap();
        assert!(accounts[0].get("password").is_none());
        assert_eq!(accounts[0]["cookie"], "sentra-account:generated");
        let mut edited = accounts.clone();
        edited[0]["notes"] = json!("edited later");
        reopened.merge_accounts(accounts, edited).unwrap();
        assert_eq!(
            reopened.account_secret("generated", "password").unwrap(),
            "FixtureSignupPassword2!"
        );
    }

    #[test]
    fn signup_password_is_not_attached_to_a_different_username_and_expires_on_lock() {
        let directory = tempfile::tempdir().unwrap();
        let mut store = ConfigStore::open(paths(directory.path())).unwrap();
        let reference = store.remember_cookie("fixture-signup-cookie").unwrap();
        store
            .remember_signup_password(&reference, "FixtureSignupPassword2!", "ExpectedUser")
            .unwrap();
        store
            .merge_generated_account(
                vec![],
                vec![json!({"id":"generated","username":"AnotherUser","cookie":reference})],
                "generated",
            )
            .unwrap();
        assert!(store.account_secret("generated", "password").is_err());
        let reopened = ConfigStore::open(paths(directory.path())).unwrap();
        assert!(reopened.account_secret("generated", "password").is_err());
        store.lock();
        assert!(store.temporary_passwords.is_empty());
        assert!(store.temporary_signup_names.is_empty());
        assert!(store.temporary_credentials.is_empty());
    }

    #[test]
    fn advanced_control_settings_reject_out_of_range_and_incorrect_types_atomically() {
        let directory = tempfile::tempdir().unwrap();
        let mut store = ConfigStore::open(paths(directory.path())).unwrap();
        let original = std::fs::read(store.path()).unwrap();
        for patch in [
            json!({"cpuOptimization":101}),
            json!({"cpuOptimization":1.5}),
            json!({"ramOptimization":99}),
            json!({"optimizeRamEnabled":"true"}),
            json!({"timeoutRelaunchSeconds":59}),
            json!({"timeoutRelaunchEnabled":1}),
            json!({"windowLayoutWidth":199}),
            json!({"windowLayoutHeight":149}),
            json!({"windowLayoutPattern":"invalid"}),
            json!({"windowLayoutColumns":17}),
        ] {
            assert!(
                store.write("settings", patch.clone()).is_err(),
                "accepted {patch}"
            );
            assert_eq!(std::fs::read(store.path()).unwrap(), original);
        }
    }

    #[test]
    fn native_performance_profiles_are_reflected_in_existing_settings_ui() {
        let directory = tempfile::tempdir().unwrap();
        let mut store = ConfigStore::open(paths(directory.path())).unwrap();
        store
            .write(
                "robloxSettings",
                json!({"framerateCapValue":30,"antiAfkIntervalMinutes":7}),
            )
            .unwrap();
        assert_eq!(store.settings()["framerateCapValue"], 30);
        assert_eq!(store.settings()["antiAfkIntervalMinutes"], 7);
    }

    #[test]
    fn anti_afk_intervals_are_strictly_bounded() {
        let directory = tempfile::tempdir().unwrap();
        let mut store = ConfigStore::open(paths(directory.path())).unwrap();
        for value in [json!(0), json!(20), json!("10"), json!(1.5)] {
            assert!(
                store
                    .write("settings", json!({"antiAfkIntervalMinutes":value}))
                    .is_err()
            );
        }
        assert!(
            store
                .write("settings", json!({"antiAfkEnabled":"true"}))
                .is_err()
        );
    }

    #[test]
    fn historical_configuration_is_not_silently_restored_into_a_missing_folder() {
        let directory = tempfile::tempdir().unwrap();
        let historical = directory.path().join("historical.json");
        let original = br#"{"accounts":[],"settings":{"pinCodeHash":"fixture"}}"#;
        std::fs::write(&historical, original).unwrap();
        let mut location = paths(&directory.path().join("Sentra"));
        location.legacy_configs.push(historical.clone());
        assert!(matches!(
            ConfigStore::open(location.clone()),
            Err(AppError::RecoveryRequired(_))
        ));
        assert!(!location.data.exists());
        assert_eq!(std::fs::read(historical).unwrap(), original);
    }

    #[test]
    fn unlocking_a_renamed_configuration_never_uses_the_cached_vault() {
        let directory = tempfile::tempdir().unwrap();
        let location = paths(&directory.path().join("Sentra"));
        let mut store = ConfigStore::open(location.clone()).unwrap();
        store.change_password(Some("123456"), None).unwrap();
        store.lock();
        let original = std::fs::read(store.path()).unwrap();
        let renamed = directory.path().join("Sentra-renamed");
        std::fs::rename(&location.data, &renamed).unwrap();
        assert!(matches!(
            store.unlock("123456"),
            Err(AppError::RecoveryRequired(_))
        ));
        assert!(!store.is_unlocked());
        assert!(!location.data.exists());
        assert_eq!(
            std::fs::read(renamed.join("config.json")).unwrap(),
            original
        );
    }

    #[test]
    fn fresh_configuration_keeps_onboarding_pending_after_restart() {
        let directory = tempfile::tempdir().unwrap();
        let location = paths(directory.path());
        let store = ConfigStore::open(location.clone()).unwrap();
        assert_eq!(store.settings()["onboardingCompleted"], false);
        let reopened = ConfigStore::open(location).unwrap();
        assert_eq!(reopened.settings()["onboardingCompleted"], false);
        assert!(!reopened.status().protected);
    }

    #[test]
    fn explicit_fresh_start_leaves_historical_configurations_untouched() {
        let directory = tempfile::tempdir().unwrap();
        let historical = directory.path().join("historical.json");
        let original = br#"{"encrypted":"fixture","pinCodeHash":"fixture"}"#;
        std::fs::write(&historical, original).unwrap();
        let mut location = paths(&directory.path().join("Sentra"));
        location.legacy_configs.push(historical.clone());
        let store = ConfigStore::start_fresh(location.clone()).unwrap();
        assert_eq!(store.status().state, "ready");
        assert!(!store.status().protected);
        assert!(store.accounts().unwrap().is_empty());
        assert_eq!(store.settings()["onboardingCompleted"], false);
        assert_eq!(std::fs::read(historical).unwrap(), original);
        assert_eq!(ConfigStore::open(location).unwrap().status().state, "ready");
    }

    #[test]
    fn fresh_start_cannot_replace_an_existing_locked_vault() {
        let directory = tempfile::tempdir().unwrap();
        let location = paths(directory.path());
        let mut store = ConfigStore::open(location.clone()).unwrap();
        store.change_password(Some("123456"), None).unwrap();
        store.lock();
        let original = std::fs::read(store.path()).unwrap();
        assert!(matches!(
            ConfigStore::start_fresh(location),
            Err(AppError::PermissionDenied(_))
        ));
        assert_eq!(std::fs::read(store.path()).unwrap(), original);
        assert!(!store.is_unlocked());
    }

    #[test]
    fn unlock_never_counts_a_replaced_file_as_an_incorrect_password() {
        let directory = tempfile::tempdir().unwrap();
        let mut store = ConfigStore::open(paths(directory.path())).unwrap();
        store.change_password(Some("123456"), None).unwrap();
        store.lock();
        let replacement = br#"{"accounts":[],"settings":{}}"#;
        std::fs::write(store.path(), replacement).unwrap();
        assert!(matches!(
            store.unlock("wrong"),
            Err(AppError::RecoveryRequired(_))
        ));
        assert_eq!(store.status().remaining_attempts, 5);
        assert_eq!(std::fs::read(store.path()).unwrap(), replacement);
    }

    #[test]
    fn migration_roundtrip_preserves_unknown_fields_and_credentials() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("config.json");
        let original = br#"{"encryptedAccounts":"[{\"id\":\"first\",\"cookie\":\"private-token\"}]","settings":{"theme":"dark"},"future":{"kept":true}}"#;
        std::fs::write(&path, original).unwrap();
        let store = ConfigStore::open(paths(directory.path())).unwrap();
        assert_eq!(
            store.accounts().unwrap()[0]["cookie"],
            "sentra-account:first"
        );
        assert_eq!(
            &*store.credential("sentra-account:first").unwrap(),
            "private-token"
        );
        assert!(
            !std::fs::read_to_string(&path)
                .unwrap()
                .contains("private-token")
        );
        let reopened = ConfigStore::open(paths(directory.path())).unwrap();
        assert_eq!(reopened.backup_document().unwrap()["future"]["kept"], true);
        assert!(std::fs::read_dir(directory.path()).unwrap().any(|entry| {
            entry
                .unwrap()
                .file_name()
                .to_string_lossy()
                .starts_with("config.pre-tauri-")
        }));
    }

    #[test]
    fn corrupt_and_future_configuration_is_never_overwritten() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("config.json");
        for original in ["{ broken", "[]", "{\"format\":\"sentra\",\"version\":99}"] {
            std::fs::write(&path, original).unwrap();
            assert!(ConfigStore::open(paths(directory.path())).is_err());
            assert_eq!(std::fs::read_to_string(&path).unwrap(), original);
        }
    }

    #[test]
    fn failed_write_does_not_change_memory_or_external_edits() {
        let directory = tempfile::tempdir().unwrap();
        let mut store = ConfigStore::open(paths(directory.path())).unwrap();
        std::fs::write(store.path(), "external change").unwrap();
        assert!(store.write("settings", json!({"theme":"light"})).is_err());
        assert_eq!(store.settings()["theme"], "system");
        assert_eq!(
            std::fs::read_to_string(store.path()).unwrap(),
            "external change"
        );
    }

    #[test]
    fn password_lock_and_persistent_rate_limit_work() {
        let directory = tempfile::tempdir().unwrap();
        let mut store = ConfigStore::open(paths(directory.path())).unwrap();
        store
            .change_password(Some("correct-password"), None)
            .unwrap();
        store.lock();
        assert!(matches!(store.accounts(), Err(AppError::Locked)));
        assert!(store.unlock("incorrect-password").is_err());
        store.unlock("correct-password").unwrap();
        store.lock();
        for _attempt in 0..5 {
            assert!(store.unlock("incorrect-password").is_err());
        }
        let reopened = ConfigStore::open(paths(directory.path())).unwrap();
        assert!(reopened.status().lockout_seconds > 0);
    }

    #[test]
    fn explicit_reset_requires_unlock_and_preserves_the_encrypted_original() {
        let directory = tempfile::tempdir().unwrap();
        let mut store = ConfigStore::open(paths(directory.path())).unwrap();
        store
            .save_accounts(vec![json!({"id":"fixture","cookie":"fixture-secret"})])
            .unwrap();
        store.change_password(Some("123456"), None).unwrap();
        store.lock();
        assert!(matches!(store.reset(), Err(AppError::Locked)));
        store.unlock("123456").unwrap();
        let original = std::fs::read(store.path()).unwrap();
        store.reset().unwrap();
        assert!(store.accounts().unwrap().is_empty());
        assert!(!store.status().protected);
        assert_eq!(store.settings()["onboardingCompleted"], false);
        assert!(std::fs::read_dir(directory.path()).unwrap().any(|entry| {
            let entry = entry.unwrap();
            entry
                .file_name()
                .to_string_lossy()
                .starts_with("config.pre-tauri-")
                && std::fs::read(entry.path()).unwrap() == original
        }));
        let reopened = ConfigStore::open(paths(directory.path())).unwrap();
        assert!(reopened.accounts().unwrap().is_empty());
        assert_eq!(reopened.settings()["onboardingCompleted"], false);
    }

    #[test]
    fn reset_never_overwrites_external_configuration_changes() {
        let directory = tempfile::tempdir().unwrap();
        let mut store = ConfigStore::open(paths(directory.path())).unwrap();
        store
            .save_accounts(vec![json!({"id":"fixture","cookie":"fixture-secret"})])
            .unwrap();
        std::fs::write(store.path(), "external edit").unwrap();
        assert!(store.reset().is_err());
        assert_eq!(store.accounts().unwrap().len(), 1);
        assert_eq!(
            std::fs::read_to_string(store.path()).unwrap(),
            "external edit"
        );
    }

    #[test]
    fn rejects_invalid_settings_and_cross_account_references() {
        let directory = tempfile::tempdir().unwrap();
        let mut store = ConfigStore::open(paths(directory.path())).unwrap();
        assert!(
            store
                .write("settings", json!({"pinCodeHash":"forged"}))
                .is_err()
        );
        assert!(
            store
                .write("watcherConfig", json!({"checkIntervalMs":0}))
                .is_err()
        );
        assert!(
            store
                .save_accounts(vec![json!({"id":"one","cookie":"sentra-account:two"})])
                .is_err()
        );
    }
}
