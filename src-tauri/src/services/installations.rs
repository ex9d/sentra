use super::filesystem::{atomic_write, read_bounded};
use crate::error::{AppError, Result};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

static BUNDLE_VERSION: LazyLock<regex::Regex> = LazyLock::new(|| {
    regex::Regex::new(r"(?s)<key>CFBundleShortVersionString</key>\s*<string>([^<]+)</string>")
        .expect("valid bundle version pattern")
});

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Installation {
    pub path: String,
    pub version: String,
    pub binary_type: String,
    pub exe_path: String,
    pub managed: bool,
}

#[derive(Default)]
pub struct Installations {
    roots: HashSet<PathBuf>,
    // Only paths the user picked themselves are persisted. Auto-discovered
    // locations are re-scanned on every start and do not need storage.
    selections: HashSet<PathBuf>,
    store: Option<PathBuf>,
}

const ROOTS_FILE: &str = "installation-roots.json";

impl Installations {
    pub fn restore(&mut self, data: &Path) {
        let file = data.join(ROOTS_FILE);
        self.store = Some(file.clone());
        let Ok(bytes) = read_bounded(&file, 64 * 1024) else {
            return;
        };
        let Ok(paths) = serde_json::from_slice::<Vec<String>>(&bytes) else {
            return;
        };
        for raw in paths.into_iter().take(64) {
            let path = PathBuf::from(raw);
            if !path.is_absolute() || path.is_symlink() || !path.is_dir() {
                continue;
            }
            if let Ok(canonical) = path.canonicalize() {
                self.selections.insert(canonical.clone());
                self.roots.insert(canonical);
            }
        }
    }

    pub fn discover(&mut self, data: &Path) -> Vec<Installation> {
        let mut candidates = vec![data.join("Installations")];
        if cfg!(target_os = "macos") {
            candidates.extend([
                PathBuf::from("/Applications/Roblox.app"),
                PathBuf::from("/Applications/RobloxPlayer.app"),
                PathBuf::from("/Applications/RobloxStudio.app"),
            ]);
            if let Some(home) = dirs::home_dir() {
                candidates.extend([
                    home.join("Applications/Roblox.app"),
                    home.join("Applications/RobloxStudio.app"),
                ]);
            }
        } else if let Some(local) = dirs::data_local_dir() {
            for relative in [
                "Roblox/Versions",
                "Bloxstrap/Versions",
                "Bloxstrap/Roblox/Versions",
                "Fishstrap/Versions",
            ] {
                if let Ok(entries) = fs::read_dir(local.join(relative)) {
                    candidates
                        .extend(entries.filter_map(|entry| entry.ok().map(|entry| entry.path())));
                }
            }
        }
        if let Ok(entries) = fs::read_dir(data.join("Installations")) {
            candidates.extend(entries.filter_map(|entry| entry.ok().map(|entry| entry.path())));
        }
        candidates.extend(self.roots.iter().cloned());
        let mut output = Vec::new();
        let mut seen = HashSet::new();
        for path in candidates {
            if let Ok(installation) = detect(&path)
                && seen.insert(installation.path.clone())
            {
                self.roots.insert(PathBuf::from(&installation.path));
                output.push(installation);
            }
        }
        output.sort_by(|left, right| right.version.cmp(&left.version));
        output
    }

    pub fn register_selected(&mut self, directory: &Path) -> Result<()> {
        let canonical = directory.canonicalize()?;
        self.roots.insert(canonical.clone());
        self.selections.insert(canonical);
        self.persist()
    }

    fn persist(&self) -> Result<()> {
        let Some(file) = &self.store else {
            return Ok(());
        };
        let mut paths: Vec<String> = self
            .selections
            .iter()
            .map(|path| path.to_string_lossy().into_owned())
            .collect();
        paths.sort();
        atomic_write(file, &serde_json::to_vec_pretty(&paths)?)
    }

    pub fn resolve(&self, directory: &str) -> Result<Installation> {
        let installation = detect(Path::new(directory))?;
        let path = PathBuf::from(&installation.path);
        if !self
            .roots
            .iter()
            .any(|root| path == *root || path.parent() == Some(root))
        {
            return Err(AppError::PermissionDenied(
                "Select this Roblox installation with the native folder picker first".into(),
            ));
        }
        Ok(installation)
    }

    pub fn flags(&self, directory: &str) -> Result<Value> {
        let installation = self.resolve(directory)?;
        let path = flags_path(&installation)?;
        if !path.exists() {
            return Ok(json!({}));
        }
        let flags: Value = serde_json::from_slice(&read_bounded(&path, 512 * 1024)?)?;
        validate_flags(&flags)?;
        Ok(flags)
    }

    pub fn ensure_mutation_allowed(
        &self,
        directory: &str,
        isolated_data: Option<&Path>,
        changes_shared_flags: bool,
    ) -> Result<()> {
        let installation = self.resolve(directory)?;
        if let Some(data) = isolated_data {
            if changes_shared_flags && installation.binary_type.starts_with("Mac") {
                return Err(AppError::PermissionDenied(
                    "Shared Roblox Fast Flags cannot be changed in isolated test mode".into(),
                ));
            }
            let managed_root = data.join("Installations").canonicalize().map_err(|_| {
                AppError::PermissionDenied(
                    "Only isolated managed installations can be changed in test mode".into(),
                )
            })?;
            if !installation.managed || !Path::new(&installation.path).starts_with(managed_root) {
                return Err(AppError::PermissionDenied(
                    "Only isolated managed installations can be changed in test mode".into(),
                ));
            }
        }
        Ok(())
    }

    pub fn set_flags(&self, directory: &str, flags: &Value) -> Result<()> {
        validate_flags(flags)?;
        let installation = self.resolve(directory)?;
        let path = flags_path(&installation)?;
        if path.exists() && !path.with_extension("json.sentra-backup").exists() {
            atomic_write(
                &path.with_extension("json.sentra-backup"),
                &read_bounded(&path, 512 * 1024)?,
            )?;
        }
        atomic_write(&path, &serde_json::to_vec_pretty(flags)?)
    }

    pub fn sync_profile(&self, directory: &str, settings: &Value) -> Result<()> {
        let installation = self.resolve(directory)?;
        let metadata = flags_path(&installation)?.with_file_name("SentraManagedSettings.json");
        let previous = if metadata.exists() {
            serde_json::from_slice::<Value>(&read_bounded(&metadata, 64 * 1024)?)?
        } else {
            json!({})
        };
        let _ = settings;
        let desired = serde_json::Map::new();
        if desired.is_empty() && previous.as_object().is_none_or(|fields| fields.is_empty()) {
            return Ok(());
        }
        let mut flags = self.flags(directory)?;
        let original = flags.clone();
        let fields = flags
            .as_object_mut()
            .ok_or_else(|| AppError::InvalidInput("Fast Flags must be an object".into()))?;
        for (key, value) in previous.as_object().ok_or_else(|| {
            AppError::InvalidInput("Sentra's saved client-setting metadata is invalid".into())
        })? {
            if fields.get(key) == value.get("applied") {
                if value["existed"] == true {
                    fields.insert(key.clone(), value["original"].clone());
                } else {
                    fields.remove(key);
                }
            }
        }
        let mut managed = serde_json::Map::new();
        for (key, value) in desired {
            managed.insert(key.clone(), json!({"existed":fields.contains_key(&key),"original":fields.get(&key),"applied":value}));
            fields.insert(key, value);
        }
        if flags != original {
            self.set_flags(directory, &flags)?;
        }
        atomic_write(&metadata, &serde_json::to_vec_pretty(&managed)?)
    }

    pub fn customize(&self, directory: &str, source: &Path, kind: &str) -> Result<()> {
        let installation = self.resolve(directory)?;
        let bytes = read_bounded(source, 10 * 1024 * 1024)?;
        let root = PathBuf::from(&installation.path);
        let content = if installation.binary_type.starts_with("Mac") {
            root.join("Contents/Resources/content")
        } else {
            root.join("content")
        };
        let (folder, targets): (PathBuf, &[&str]) = match kind {
            "font"
                if bytes.starts_with(&[0, 1, 0, 0])
                    || bytes.starts_with(b"OTTO")
                    || bytes.starts_with(b"ttcf") =>
            {
                (
                    content.join("fonts"),
                    &[
                        "Arial.ttf",
                        "SourceSansPro-Regular.ttf",
                        "SourceSansPro-Bold.ttf",
                        "SourceSansPro-Light.ttf",
                        "SourceSansPro-SemiBold.ttf",
                    ],
                )
            }
            "cursor"
                if bytes.starts_with(b"\x89PNG\r\n\x1a\n") && bytes.len() <= 4 * 1024 * 1024 =>
            {
                (
                    content.join("textures/Cursors/KeyboardMouse"),
                    &["ArrowCursor.png", "ArrowFarCursor.png"],
                )
            }
            _ => {
                return Err(AppError::InvalidInput(
                    "Choose a valid TrueType/OpenType font or PNG cursor".into(),
                ));
            }
        };
        if !folder.is_dir() || folder.is_symlink() || !folder.canonicalize()?.starts_with(&root) {
            return Err(AppError::PermissionDenied(
                "The installation's resource directory is missing or unsafe".into(),
            ));
        }
        for name in targets {
            let destination = folder.join(name);
            if destination.is_symlink() {
                return Err(AppError::PermissionDenied(
                    "Resource files cannot be symbolic links".into(),
                ));
            }
            let backup = folder.join(format!("{name}.sentra-backup"));
            if destination.exists() && !backup.exists() {
                atomic_write(&backup, &read_bounded(&destination, 16 * 1024 * 1024)?)?;
            }
        }
        for name in targets {
            atomic_write(&folder.join(name), &bytes)?;
        }
        Ok(())
    }

    pub fn restore_flags(&self, directory: &str) -> Result<()> {
        let installation = self.resolve(directory)?;
        let path = flags_path(&installation)?;
        let backup = path.with_extension("json.sentra-backup");
        let flags: Value = serde_json::from_slice(&read_bounded(&backup, 512 * 1024)?)?;
        validate_flags(&flags)?;
        atomic_write(&path, &serde_json::to_vec_pretty(&flags)?)
    }
}

pub fn detect(directory: &Path) -> Result<Installation> {
    let candidates = [
        directory.to_path_buf(),
        directory.join("RobloxPlayer.app"),
        directory.join("Roblox.app"),
        directory.join("RobloxStudio.app"),
    ];
    for candidate in candidates {
        if !candidate.is_dir() || candidate.is_symlink() {
            continue;
        }
        let canonical = candidate.canonicalize()?;
        for (executable, binary_type) in [
            ("RobloxPlayerBeta.exe", "WindowsPlayer"),
            ("RobloxStudioBeta.exe", "WindowsStudio"),
            ("Contents/MacOS/RobloxPlayer", "MacPlayer"),
            ("Contents/MacOS/RobloxStudio", "MacStudio"),
        ] {
            let executable = canonical.join(executable);
            if executable.is_file()
                && !executable.is_symlink()
                && executable.canonicalize()?.starts_with(&canonical)
            {
                let version = if binary_type.starts_with("Mac") {
                    read_bounded(&canonical.join("Contents/Info.plist"), 1024 * 1024)
                        .ok()
                        .and_then(|bytes| String::from_utf8(bytes).ok())
                        .and_then(|text| {
                            BUNDLE_VERSION
                                .captures(&text)
                                .map(|capture| capture[1].to_owned())
                        })
                        .unwrap_or_else(|| "Unknown bundle version".into())
                } else {
                    canonical
                        .file_name()
                        .map(|name| name.to_string_lossy().into_owned())
                        .unwrap_or_default()
                };
                let managed = canonical.join(".sentra-install.json").is_file()
                    || canonical
                        .parent()
                        .is_some_and(|parent| parent.join(".sentra-install.json").is_file());
                return Ok(Installation {
                    path: canonical.to_string_lossy().into(),
                    version,
                    binary_type: binary_type.into(),
                    exe_path: executable.to_string_lossy().into(),
                    managed,
                });
            }
        }
    }
    Err(AppError::InvalidInput(
        "This folder does not contain a supported Roblox installation".into(),
    ))
}

fn flags_path(installation: &Installation) -> Result<PathBuf> {
    let root = if installation.binary_type.starts_with("Mac") {
        dirs::home_dir()
            .ok_or_else(|| AppError::Storage("Home directory is unavailable".into()))?
            .join("Library/Application Support/Roblox")
    } else {
        PathBuf::from(&installation.path)
    };
    let base = root.join("ClientSettings");
    if base.is_symlink()
        || (base.exists() && !base.canonicalize()?.starts_with(root.canonicalize()?))
    {
        return Err(AppError::PermissionDenied(
            "Client settings must remain inside the installation".into(),
        ));
    }
    Ok(base.join("ClientAppSettings.json"))
}

pub fn validate_flags(flags: &Value) -> Result<()> {
    let flags = flags
        .as_object()
        .ok_or_else(|| AppError::InvalidInput("Fast Flags must be a JSON object".into()))?;
    if flags.len() > 2000 {
        return Err(AppError::InvalidInput("Too many Fast Flags".into()));
    }
    for (name, value) in flags {
        if name.is_empty()
            || name.len() > 128
            || !name
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
            || !(value.is_boolean()
                || value.is_number()
                || value.as_str().is_some_and(|value| value.len() <= 1024))
        {
            return Err(AppError::InvalidInput(
                "Fast Flags must have simple names and scalar values".into(),
            ));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn explicitly_selected_installations_survive_a_restart() {
        let directory = tempfile::tempdir().unwrap();
        let data = directory.path().join("data");
        fs::create_dir_all(&data).unwrap();
        let custom = directory.path().join("custom-client");
        fs::create_dir(&custom).unwrap();
        fs::write(custom.join("RobloxPlayerBeta.exe"), "fixture").unwrap();
        let custom = custom.canonicalize().unwrap();
        {
            let mut installations = Installations::default();
            installations.restore(&data);
            installations.register_selected(&custom).unwrap();
        }
        let mut restored = Installations::default();
        restored.restore(&data);
        restored.discover(&data);
        assert_eq!(
            restored.resolve(custom.to_str().unwrap()).unwrap().path,
            custom.to_str().unwrap()
        );
    }

    #[test]
    fn corrupted_root_records_do_not_grant_access() {
        let directory = tempfile::tempdir().unwrap();
        let data = directory.path().join("data");
        fs::create_dir_all(&data).unwrap();
        fs::write(data.join(ROOTS_FILE), "not json").unwrap();
        let custom = directory.path().join("custom-client");
        fs::create_dir(&custom).unwrap();
        fs::write(custom.join("RobloxPlayerBeta.exe"), "fixture").unwrap();
        let mut installations = Installations::default();
        installations.restore(&data);
        assert!(installations.resolve(custom.to_str().unwrap()).is_err());
    }

    #[test]
    fn unknown_installations_require_explicit_selection() {
        let directory = tempfile::tempdir().unwrap();
        fs::write(directory.path().join("RobloxPlayerBeta.exe"), "fixture").unwrap();
        let mut installations = Installations::default();
        assert!(
            installations
                .resolve(directory.path().to_str().unwrap())
                .is_err()
        );
        installations.register_selected(directory.path()).unwrap();
        assert!(
            installations
                .resolve(directory.path().to_str().unwrap())
                .is_ok()
        );
        installations
            .set_flags(
                directory.path().to_str().unwrap(),
                &json!({"DFIntTaskSchedulerTargetFps":60}),
            )
            .unwrap();
        assert_eq!(
            installations
                .flags(directory.path().to_str().unwrap())
                .unwrap()["DFIntTaskSchedulerTargetFps"],
            60
        );
    }

    #[test]
    fn flag_validation_rejects_nested_and_path_shaped_keys() {
        assert!(validate_flags(&json!({"../file":true})).is_err());
        assert!(validate_flags(&json!({"FFlag":{"nested":true}})).is_err());
        assert!(validate_flags(&json!({"FFlagDebugGraphicsPreferD3D11":true})).is_ok());
    }

    #[test]
    fn isolated_mutations_require_owned_installations_and_reject_shared_mac_flags() {
        let directory = tempfile::tempdir().unwrap();
        let managed = directory.path().join("Installations/version-fixture");
        fs::create_dir_all(&managed).unwrap();
        fs::write(managed.join("RobloxPlayerBeta.exe"), "fixture").unwrap();
        fs::write(managed.join(".sentra-install.json"), "{}").unwrap();
        let external = tempfile::tempdir().unwrap();
        fs::write(external.path().join("RobloxPlayerBeta.exe"), "fixture").unwrap();
        let mac = managed.join("Roblox.app");
        fs::create_dir_all(mac.join("Contents/MacOS")).unwrap();
        fs::write(mac.join("Contents/MacOS/RobloxPlayer"), "fixture").unwrap();
        let mut installations = Installations::default();
        installations.register_selected(&managed).unwrap();
        installations.register_selected(external.path()).unwrap();
        let data = Some(directory.path());
        assert!(
            installations
                .ensure_mutation_allowed(managed.to_str().unwrap(), data, true)
                .is_ok()
        );
        assert!(
            installations
                .ensure_mutation_allowed(external.path().to_str().unwrap(), data, false)
                .is_err()
        );
        assert!(
            installations
                .ensure_mutation_allowed(mac.to_str().unwrap(), data, true)
                .is_err()
        );
        assert!(
            installations
                .ensure_mutation_allowed(mac.to_str().unwrap(), data, false)
                .is_ok()
        );
        assert!(
            installations
                .ensure_mutation_allowed(external.path().to_str().unwrap(), None, true)
                .is_ok()
        );
    }
}
