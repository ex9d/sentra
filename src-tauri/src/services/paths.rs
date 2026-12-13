use crate::error::{AppError, Result};
use std::path::PathBuf;

#[derive(Clone)]
pub struct AppPaths {
    pub data: PathBuf,
    pub roblox_logs: PathBuf,
    pub legacy_configs: Vec<PathBuf>,
    pub isolated: bool,
}

impl AppPaths {
    pub fn discover() -> Result<Self> {
        let isolated = std::env::var("SENTRA_TEST_MODE").as_deref() == Ok("1");
        if let Some(path) = std::env::var_os("SENTRA_DATA_DIR") {
            let data = PathBuf::from(path);
            if !data.is_absolute() {
                return Err(AppError::InvalidInput(
                    "SENTRA_DATA_DIR must be absolute".into(),
                ));
            }
            return Ok(Self {
                roblox_logs: data.join("roblox-logs"),
                data,
                legacy_configs: Vec::new(),
                isolated,
            });
        }
        if isolated {
            return Err(AppError::InvalidInput(
                "Isolated test mode requires an absolute SENTRA_DATA_DIR".into(),
            ));
        }
        let home = dirs::home_dir()
            .ok_or_else(|| AppError::Storage("Home directory is unavailable".into()))?;
        let documents = dirs::document_dir().unwrap_or_else(|| home.join("Documents"));
        let platform_data = dirs::config_dir()
            .ok_or_else(|| AppError::Storage("Application data directory is unavailable".into()))?;
        let data = if cfg!(target_os = "macos") {
            documents.join("Sentra")
        } else {
            platform_data.join("sentra")
        };
        let mut legacy_configs = vec![
            documents.join("Sentra/config.json"),
            platform_data.join("sentra/config.json"),
            platform_data.join("Sentra/config.json"),
            platform_data.join("sentra/sentra/config.json"),
        ];
        legacy_configs.retain(|path| path != &data.join("config.json"));
        legacy_configs.dedup();
        let roblox_logs = if cfg!(target_os = "macos") {
            home.join("Library/Logs/Roblox")
        } else if cfg!(windows) {
            let local = dirs::data_local_dir()
                .ok_or_else(|| AppError::Storage("LocalAppData is unavailable".into()))?;
            let lowercase = local.join("Roblox/logs");
            if lowercase.exists() {
                lowercase
            } else {
                local.join("Roblox/Logs")
            }
        } else {
            home.join(".local/share/Roblox/logs")
        };
        Ok(Self {
            data,
            roblox_logs,
            legacy_configs,
            isolated: false,
        })
    }
}
