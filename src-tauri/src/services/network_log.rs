use super::filesystem::atomic_write;
use super::http::NetworkEntry;
use crate::error::{AppError, Result};
use serde_json::{Value, json};
use std::collections::VecDeque;
use std::path::{Path, PathBuf};

#[derive(Default)]
pub struct NetworkLog {
    active: bool,
    path: Option<PathBuf>,
    entries: VecDeque<NetworkEntry>,
    dropped: u64,
}

impl NetworkLog {
    pub fn record(&mut self, entry: NetworkEntry) {
        if !self.active {
            return;
        }
        if self.entries.len() >= 4000 {
            self.entries.pop_front();
            self.dropped += 1;
        }
        self.entries.push_back(entry);
    }

    pub fn command(&mut self, directory: &Path, action: &str) -> Result<Value> {
        match action {
            "status" => Ok(
                json!({"isLogging":self.active,"logPath":self.path,"retainedEntries":self.entries.len(),"droppedEntries":self.dropped}),
            ),
            "path" => self
                .path
                .as_ref()
                .map(|path| json!(path.to_string_lossy()))
                .ok_or_else(|| {
                    AppError::InvalidInput("No network capture has been created".into())
                }),
            "start" => {
                if self.active {
                    return Err(AppError::InvalidInput(
                        "A network capture is already active".into(),
                    ));
                }
                self.path = Some(
                    directory
                        .join("Logs")
                        .join(format!("network-{}.json", uuid::Uuid::new_v4())),
                );
                self.entries.clear();
                self.dropped = 0;
                atomic_write(
                    self.path.as_ref().unwrap(),
                    b"{\"format\":\"sentra-network\",\"state\":\"recording\"}",
                )?;
                self.active = true;
                Ok(
                    json!({"success":true,"message":"Recording redacted request metadata. Stop the capture to save it.","path":self.path}),
                )
            }
            "stop" => {
                let path = self.path.as_ref().ok_or_else(|| {
                    AppError::InvalidInput("No network capture has been started".into())
                })?;
                atomic_write(
                    path,
                    &serde_json::to_vec_pretty(
                        &json!({"format":"sentra-network","version":1,"droppedEntries":self.dropped,"requests":self.entries}),
                    )?,
                )?;
                self.active = false;
                Ok(
                    json!({"success":true,"message":"Redacted request metadata was saved; no URLs, headers, bodies, or credentials were recorded."}),
                )
            }
            _ => Err(AppError::InvalidInput(
                "Unknown network capture action".into(),
            )),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn capture_is_opt_in_bounded_and_persisted_without_secrets() {
        let directory = tempfile::tempdir().unwrap();
        let mut capture = NetworkLog::default();
        let entry = NetworkEntry {
            timestamp: 1,
            host: "users.roblox.com".into(),
            method: "GET".into(),
            status: 200,
            duration_ms: 3,
        };
        capture.record(entry.clone());
        assert!(capture.entries.is_empty());
        let result = capture.command(directory.path(), "start").unwrap();
        for _entry in 0..4001 {
            capture.record(entry.clone());
        }
        assert_eq!(capture.entries.len(), 4000);
        assert_eq!(capture.dropped, 1);
        capture.command(directory.path(), "stop").unwrap();
        let saved = std::fs::read_to_string(result["path"].as_str().unwrap()).unwrap();
        assert!(!saved.contains("cookie"));
        assert!(saved.contains("users.roblox.com"));
    }
}
