use crate::error::{AppError, Result};
use crate::state::AppState;
use md5::{Digest, Md5};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::AsyncWriteExt;
use tokio_util::sync::CancellationToken;

const MAX_DOWNLOAD: u64 = 768 * 1024 * 1024;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub id: String,
    pub stage: String,
    pub message: String,
    pub package: usize,
    pub total_packages: usize,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub path: Option<String>,
}

#[derive(Default)]
pub struct Installer {
    job: Mutex<Option<(String, CancellationToken)>>,
    progress: Mutex<Option<Progress>>,
}

#[derive(Debug)]
struct Package {
    name: String,
    folder: String,
    md5: Option<String>,
    packed_size: Option<u64>,
}

impl Installer {
    pub fn status(&self) -> Result<Option<Progress>> {
        Ok(self
            .progress
            .lock()
            .map_err(|_| AppError::Internal("Installation state unavailable".into()))?
            .clone())
    }

    pub fn cancel(&self, id: &str) -> Result<()> {
        let job = self
            .job
            .lock()
            .map_err(|_| AppError::Internal("Installation state unavailable".into()))?;
        if let Some((current, token)) = job.as_ref().filter(|(current, _)| current == id) {
            let _ = current;
            token.cancel();
            Ok(())
        } else {
            Err(AppError::InvalidInput(
                "This installation is no longer running".into(),
            ))
        }
    }

    fn report(&self, state: &AppState, progress: Progress) {
        if let Ok(mut current) = self.progress.lock() {
            *current = Some(progress.clone());
        }
        state.events.emit("installation-progress", progress);
    }

    fn finish_job(&self, publish: impl FnOnce()) {
        if let Ok(mut job) = self.job.lock() {
            // Keep a new Start out until both status and its terminal event
            // have been published. EventHub only queues the notification.
            publish();
            *job = None;
        }
    }

    pub fn start(state: Arc<AppState>, version: String) -> Result<String> {
        let version = version_tag(&version)?;
        let id = uuid::Uuid::new_v4().to_string();
        let token = state.cancellation.child_token();
        {
            let mut job = state
                .installer
                .job
                .lock()
                .map_err(|_| AppError::Internal("Installation state unavailable".into()))?;
            if job.is_some() {
                return Err(AppError::InvalidInput(
                    "Wait for or cancel the current installation".into(),
                ));
            }
            *job = Some((id.clone(), token.clone()));
        }
        let mut progress = Progress {
            id: id.clone(),
            stage: "preparing".into(),
            message: "Preparing managed installation".into(),
            package: 0,
            total_packages: 0,
            downloaded_bytes: 0,
            total_bytes: None,
            path: None,
        };
        state.installer.report(&state, progress.clone());
        tokio::spawn(async move {
            match install(&state, &version, &token, &mut progress).await {
                Ok(path) => {
                    progress.stage = "completed".into();
                    progress.message =
                        "Roblox installed. Select it as the default when ready.".into();
                    progress.path = Some(path);
                }
                Err(AppError::Cancelled) => {
                    progress.stage = "cancelled".into();
                    progress.message =
                        "Installation cancelled; incomplete files were discarded.".into();
                }
                Err(error) => {
                    progress.stage = "failed".into();
                    progress.message = error.to_string();
                }
            }
            state
                .installer
                .finish_job(|| state.installer.report(&state, progress));
        });
        Ok(id)
    }
}

fn version_tag(version: &str) -> Result<String> {
    let hash = version
        .trim()
        .strip_prefix("version-")
        .unwrap_or(version.trim());
    if !(16..=64).contains(&hash.len()) || !hash.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err(AppError::InvalidInput(
            "Enter a Roblox version- upload identifier".into(),
        ));
    }
    Ok(format!("version-{}", hash.to_ascii_lowercase()))
}

fn package_folder(name: &str) -> Result<&str> {
    match name {
        "RobloxApp.zip" | "redist.zip" | "WebView2.zip" => Ok(""),
        "shaders.zip" => Ok("shaders"),
        "ssl.zip" => Ok("ssl"),
        "WebView2RuntimeInstaller.zip" => Ok("WebView2RuntimeInstaller"),
        "content-avatar.zip" => Ok("content/avatar"),
        "content-configs.zip" => Ok("content/configs"),
        "content-fonts.zip" => Ok("content/fonts"),
        "content-sky.zip" => Ok("content/sky"),
        "content-sounds.zip" => Ok("content/sounds"),
        "content-textures2.zip" => Ok("content/textures"),
        "content-models.zip" => Ok("content/models"),
        "content-platform-fonts.zip" => Ok("PlatformContent/pc/fonts"),
        "content-platform-dictionaries.zip" => {
            Ok("PlatformContent/pc/shared_compression_dictionaries")
        }
        "content-terrain.zip" => Ok("PlatformContent/pc/terrain"),
        "content-textures3.zip" => Ok("PlatformContent/pc/textures"),
        "extracontent-luapackages.zip" => Ok("ExtraContent/LuaPackages"),
        "extracontent-translations.zip" => Ok("ExtraContent/translations"),
        "extracontent-models.zip" => Ok("ExtraContent/models"),
        "extracontent-textures.zip" => Ok("ExtraContent/textures"),
        "extracontent-places.zip" => Ok("ExtraContent/places"),
        _ => Err(AppError::Unsupported(format!(
            "Roblox published an unrecognized package: {name}. Update Sentra or use the official installer."
        ))),
    }
}

fn manifest(text: &str) -> Result<Vec<Package>> {
    let lines: Vec<_> = text
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .collect();
    if lines.first() != Some(&"v0")
        || lines.len() < 5
        || (lines.len() - 1) % 4 != 0
        || lines.len() > 257
    {
        return Err(AppError::InvalidInput(
            "Unsupported Roblox package manifest".into(),
        ));
    }
    let mut packages = Vec::new();
    let mut expanded = 0u64;
    let mut names = std::collections::HashSet::new();
    for group in lines[1..].as_chunks::<4>().0 {
        let folder = package_folder(group[0])?;
        let packed = group[2]
            .parse::<u64>()
            .map_err(|_| AppError::InvalidInput("Invalid package size".into()))?;
        let unpacked = group[3]
            .parse::<u64>()
            .map_err(|_| AppError::InvalidInput("Invalid package size".into()))?;
        expanded = expanded.saturating_add(unpacked);
        if !names.insert(group[0])
            || group[1].len() != 32
            || !group[1].bytes().all(|byte| byte.is_ascii_hexdigit())
            || packed == 0
            || packed > MAX_DOWNLOAD
            || expanded > super::archive::MAX_EXPANDED_BYTES
        {
            return Err(AppError::InvalidInput(
                "Roblox package manifest exceeds safe limits".into(),
            ));
        }
        packages.push(Package {
            name: group[0].into(),
            folder: folder.into(),
            md5: Some(group[1].to_ascii_lowercase()),
            packed_size: Some(packed),
        });
    }
    if !names.contains("RobloxApp.zip") {
        return Err(AppError::InvalidInput(
            "This manifest is not a Roblox Player installation".into(),
        ));
    }
    Ok(packages)
}

async fn install(
    state: &Arc<AppState>,
    version: &str,
    cancellation: &CancellationToken,
    progress: &mut Progress,
) -> Result<String> {
    let managed_root = state.paths.data.join("Installations");
    tokio::fs::create_dir_all(&managed_root).await?;
    if managed_root.is_symlink() {
        return Err(AppError::PermissionDenied(
            "Managed installations cannot use a symlink directory".into(),
        ));
    }
    let kind = if cfg!(target_os = "macos") {
        "MacPlayer"
    } else if cfg!(windows) {
        "WindowsPlayer"
    } else {
        return Err(AppError::Unsupported(
            "Managed installation supports macOS and Windows".into(),
        ));
    };
    let destination = managed_root.join(format!("{kind}-{version}"));
    if destination.exists() {
        return Err(AppError::InvalidInput(
            "This managed version is already installed".into(),
        ));
    }
    let temporary = tempfile::Builder::new()
        .prefix(".sentra-install-")
        .tempdir_in(&managed_root)?;
    let staging = temporary.path().join("application");
    tokio::fs::create_dir(&staging).await?;
    let staging = staging.canonicalize()?;
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(600))
        .build()
        .map_err(|_| AppError::Network("Could not initialize the download client".into()))?;
    let base = format!(
        "https://setup.rbxcdn.com/{}{version}-",
        if cfg!(target_os = "macos") {
            "mac/"
        } else {
            ""
        }
    );
    let packages = if cfg!(target_os = "macos") {
        vec![Package {
            name: "RobloxPlayer.zip".into(),
            folder: "".into(),
            md5: None,
            packed_size: None,
        }]
    } else {
        let response = state
            .http
            .execute(
                super::http::HttpRequest::get(format!("{base}rbxPkgManifest.txt")),
                None,
                false,
            )
            .await?;
        if response.status != 200 {
            return Err(AppError::Network(format!(
                "Roblox manifest returned HTTP {}",
                response.status
            )));
        }
        manifest(&response.body)?
    };
    progress.total_packages = packages.len();
    let mut expanded = 0;
    for (index, package) in packages.into_iter().enumerate() {
        progress.package = index + 1;
        progress.stage = "downloading".into();
        progress.message = format!("Downloading {}", package.name);
        progress.downloaded_bytes = 0;
        progress.total_bytes = package.packed_size;
        state.installer.report(state, progress.clone());
        let archive = temporary.path().join(&package.name);
        download(
            &client,
            &format!("{base}{}", package.name),
            &archive,
            &package,
            state,
            progress,
            cancellation,
        )
        .await?;
        progress.stage = "extracting".into();
        progress.message = format!("Extracting {}", package.name);
        state.installer.report(state, progress.clone());
        let output = staging.join(package.folder);
        let token = cancellation.clone();
        expanded = tokio::task::spawn_blocking(move || {
            let mut budget = expanded;
            super::archive::extract(&archive, &output, &mut budget, &token)?;
            Ok::<_, AppError>(budget)
        })
        .await
        .map_err(|_| AppError::Internal("Package extraction failed".into()))??;
    }
    if cancellation.is_cancelled() {
        return Err(AppError::Cancelled);
    }
    if cfg!(windows) {
        tokio::fs::write(staging.join("AppSettings.xml"), b"<Settings><ContentFolder>content</ContentFolder><BaseUrl>https://www.roblox.com</BaseUrl></Settings>").await?;
    }
    let staged = super::installations::detect(&staging)?;
    #[cfg(target_os = "macos")]
    {
        progress.stage = "verifying".into();
        progress.message = "Verifying the Roblox application signature".into();
        state.installer.report(state, progress.clone());
        let mut command = tokio::process::Command::new("/usr/bin/codesign");
        command
            .args(["--verify", "--deep", "--strict"])
            .arg(&staged.path)
            .kill_on_drop(true);
        let result = tokio::time::timeout(Duration::from_secs(60), command.output())
            .await
            .map_err(|_| {
                AppError::InvalidInput("Application signature verification timed out".into())
            })??;
        if !result.status.success() {
            return Err(AppError::InvalidInput(
                "The downloaded Roblox application failed signature verification".into(),
            ));
        }
    }
    if cancellation.is_cancelled() {
        return Err(AppError::Cancelled);
    }
    let relative = Path::new(&staged.path)
        .strip_prefix(&staging)
        .map_err(|_| AppError::Internal("Invalid staged application path".into()))?
        .to_path_buf();
    tokio::fs::write(staging.join(".sentra-install.json"), serde_json::to_vec(&serde_json::json!({"format":"sentra-managed-install","version":version,"binaryType":kind}))?).await?;
    tokio::fs::rename(&staging, &destination).await?;
    let installation = destination.join(relative).canonicalize()?;
    state
        .installations
        .lock()
        .map_err(|_| AppError::Internal("Installation state unavailable".into()))?
        .register_selected(&installation)?;
    Ok(installation.to_string_lossy().into())
}

async fn download(
    client: &reqwest::Client,
    url: &str,
    path: &Path,
    package: &Package,
    state: &AppState,
    progress: &mut Progress,
    cancellation: &CancellationToken,
) -> Result<()> {
    let mut response = tokio::select! { _ = cancellation.cancelled() => return Err(AppError::Cancelled), response = client.get(url).send() => response.map_err(|_| AppError::Network("Roblox package download failed".into()))? };
    if response.status() != reqwest::StatusCode::OK {
        return Err(AppError::Network(format!(
            "Roblox package returned HTTP {}",
            response.status().as_u16()
        )));
    }
    let size = response.content_length();
    if size.is_some_and(|size| {
        size > MAX_DOWNLOAD || package.packed_size.is_some_and(|expected| size != expected)
    }) {
        return Err(AppError::InvalidInput(
            "Package size does not match its manifest".into(),
        ));
    }
    progress.total_bytes = size.or(package.packed_size);
    let mut file = tokio::fs::File::create(path).await?;
    let mut hash = Md5::new();
    let mut last_report = std::time::Instant::now();
    loop {
        let chunk = tokio::select! { _ = cancellation.cancelled() => return Err(AppError::Cancelled), chunk = response.chunk() => chunk.map_err(|_| AppError::Network("Package download was interrupted".into()))? };
        let Some(chunk) = chunk else {
            break;
        };
        progress.downloaded_bytes += chunk.len() as u64;
        if progress.downloaded_bytes > MAX_DOWNLOAD {
            return Err(AppError::InvalidInput(
                "Package exceeds the download limit".into(),
            ));
        }
        file.write_all(&chunk).await?;
        hash.update(&chunk);
        if last_report.elapsed() >= Duration::from_millis(500) {
            state.installer.report(state, progress.clone());
            last_report = std::time::Instant::now();
        }
    }
    file.sync_all().await?;
    if package
        .packed_size
        .is_some_and(|size| size != progress.downloaded_bytes)
        || package
            .md5
            .as_ref()
            .is_some_and(|expected| hex::encode(hash.finalize()) != *expected)
    {
        return Err(AppError::InvalidInput(
            "The downloaded package failed its integrity check".into(),
        ));
    }
    Ok(())
}

pub fn managed_directory(data: &Path, installation: &Path) -> Result<PathBuf> {
    let root = data.join("Installations").canonicalize()?;
    let path = installation.canonicalize()?;
    let relative = path.strip_prefix(&root).map_err(|_| {
        AppError::PermissionDenied("Only Sentra-managed installations can be removed".into())
    })?;
    let first = relative
        .components()
        .next()
        .filter(|part| matches!(part, std::path::Component::Normal(_)))
        .ok_or_else(|| {
            AppError::InvalidInput("Choose a managed installation, not its parent directory".into())
        })?;
    let directory = root.join(first.as_os_str());
    let metadata: serde_json::Value = serde_json::from_slice(&super::filesystem::read_bounded(
        &directory.join(".sentra-install.json"),
        4096,
    )?)?;
    if metadata["format"] != "sentra-managed-install" {
        return Err(AppError::PermissionDenied(
            "The folder is not owned by Sentra's installer".into(),
        ));
    }
    Ok(directory)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_new_job_cannot_publish_until_the_previous_terminal_update_is_sent() {
        let installer = Installer::default();
        *installer.job.lock().unwrap() = Some(("previous".into(), CancellationToken::new()));
        installer.finish_job(|| {
            // Emulate a concurrent Start at the point that the old job would
            // publish a terminal update over the new job's preparing state.
            assert!(matches!(
                installer.job.try_lock(),
                Err(std::sync::TryLockError::WouldBlock)
            ));
        });
        assert!(installer.job.lock().unwrap().is_none());
    }

    #[test]
    fn versions_and_manifests_are_validated_before_downloads() {
        assert_eq!(
            version_tag("version-0123456789abcdef").unwrap(),
            "version-0123456789abcdef"
        );
        for version in ["../other", "version-xyz", "https://evil.test"] {
            assert!(version_tag(version).is_err());
        }
        assert!(manifest("v0\nRobloxApp.zip\n0123456789abcdef0123456789abcdef\n100\n200").is_ok());
        assert!(
            manifest("v0\n../RobloxApp.zip\n0123456789abcdef0123456789abcdef\n100\n200").is_err()
        );
        assert!(manifest("v0\nRobloxApp.zip\ninvalid\n100\n200").is_err());
    }

    #[test]
    fn uninstall_requires_a_managed_child_directory() {
        let directory = tempfile::tempdir().unwrap();
        let managed = directory.path().join("Installations/version-one");
        std::fs::create_dir_all(&managed).unwrap();
        assert!(managed_directory(directory.path(), &managed).is_err());
        std::fs::write(
            managed.join(".sentra-install.json"),
            r#"{"format":"sentra-managed-install"}"#,
        )
        .unwrap();
        assert_eq!(
            managed_directory(directory.path(), &managed).unwrap(),
            managed.canonicalize().unwrap()
        );
        assert!(managed_directory(directory.path(), directory.path()).is_err());
    }

    #[tokio::test]
    #[ignore = "Downloads the current Roblox Player into a temporary directory without launching it"]
    async fn live_managed_installation() {
        let directory = tempfile::tempdir().unwrap();
        let paths = crate::services::paths::AppPaths {
            data: directory.path().to_path_buf(),
            roblox_logs: directory.path().join("logs"),
            legacy_configs: vec![],
            isolated: true,
        };
        let state = AppState::new(paths).unwrap();
        state.initialize();
        let kind = if cfg!(target_os = "macos") {
            "MacPlayer"
        } else {
            "WindowsPlayer"
        };
        let response = state
            .http
            .execute(
                super::super::http::HttpRequest::get(format!(
                    "https://clientsettingscdn.roblox.com/v2/client-version/{kind}/channel/LIVE"
                )),
                None,
                false,
            )
            .await
            .unwrap()
            .json()
            .unwrap();
        let version = response["clientVersionUpload"].as_str().unwrap();
        let mut progress = Progress {
            id: "isolated-test".into(),
            stage: "preparing".into(),
            message: String::new(),
            package: 0,
            total_packages: 0,
            downloaded_bytes: 0,
            total_bytes: None,
            path: None,
        };
        let path = install(&state, version, &CancellationToken::new(), &mut progress)
            .await
            .unwrap();
        let installation = super::super::installations::detect(Path::new(&path)).unwrap();
        assert!(installation.managed);
        assert!(Path::new(&installation.exe_path).is_file());
        assert!(managed_directory(directory.path(), Path::new(&path)).is_ok());
    }
}
