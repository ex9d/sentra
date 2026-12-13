use crate::error::{AppError, Result};
use crate::services::{filesystem, logwatch};
use regex::Regex;
use serde::Serialize;
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;
use std::sync::LazyLock;
use std::time::UNIX_EPOCH;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LogMetadata {
    pub filename: String,
    pub path: String,
    pub last_modified: u128,
    pub size: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub timestamp: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub channel: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub job_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub universe_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub place_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub server_ip: Option<String>,
}

const HEADER_BYTES: u64 = 64 * 1024;

static FILE_VERSION: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^(\d+(?:\.\d+)+)_").unwrap());
static FILE_TIMESTAMP: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"_(\d{8}T\d{6}Z)_").unwrap());
static CHANNEL: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)the channel is ([A-Za-z0-9_-]+)").unwrap());
static JOB_ID: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"(?i)"jobid"\s*:\s*"([0-9a-f-]{36})""#).unwrap());
static PLACE_ID: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"(?i)\\?"?placeid\\?"?\s*[:=]\s*(\d+)"#).unwrap());
static UNIVERSE_ID: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"(?i)\\?"?universeid\\?"?\s*[:=]\s*(\d+)"#).unwrap());
static SERVER_IP: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)udmux address\s*=\s*([0-9]{1,3}(?:\.[0-9]{1,3}){3})").unwrap()
});

pub fn list(directory: &Path) -> Result<Vec<LogMetadata>> {
    if !directory.exists() {
        return Ok(Vec::new());
    }
    let mut logs = Vec::new();
    for entry in fs::read_dir(directory)? {
        let entry = entry?;
        if !entry.file_type()?.is_file()
            || entry
                .path()
                .extension()
                .is_none_or(|extension| extension != "log")
        {
            continue;
        }
        let metadata = entry.metadata()?;
        let filename = entry.file_name().to_string_lossy().into_owned();
        let path = entry.path().to_string_lossy().into_owned();
        let header = read_header(Path::new(&path));
        logs.push(LogMetadata {
            timestamp: parse_timestamp(&filename),
            channel: CHANNEL
                .captures(&header)
                .and_then(|captures| captures.get(1))
                .map(|value| value.as_str().into()),
            version: FILE_VERSION
                .captures(&filename)
                .and_then(|captures| captures.get(1))
                .map(|value| value.as_str().into()),
            job_id: first_capture(&JOB_ID, &header),
            universe_id: first_capture(&UNIVERSE_ID, &header),
            place_id: first_capture(&PLACE_ID, &header),
            server_ip: first_capture(&SERVER_IP, &header),
            filename,
            path,
            last_modified: metadata
                .modified()?
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis(),
            size: metadata.len(),
        });
    }
    logs.sort_by_key(|entry| std::cmp::Reverse(entry.last_modified));
    logs.truncate(1000);
    Ok(logs)
}

fn read_header(path: &Path) -> String {
    let Ok(file) = File::open(path) else {
        return String::new();
    };
    let mut bytes = Vec::new();
    if file.take(HEADER_BYTES).read_to_end(&mut bytes).is_err() {
        return String::new();
    }
    String::from_utf8_lossy(&bytes).into_owned()
}

fn first_capture(pattern: &Regex, text: &str) -> Option<String> {
    pattern
        .captures(text)
        .and_then(|captures| captures.get(1))
        .map(|value| value.as_str().into())
}

fn parse_timestamp(filename: &str) -> Option<String> {
    let raw = FILE_TIMESTAMP
        .captures(filename)
        .and_then(|captures| captures.get(1))?
        .as_str();
    let parsed = chrono::NaiveDateTime::parse_from_str(raw, "%Y%m%dT%H%M%SZ").ok()?;
    Some(parsed.format("%Y-%m-%dT%H:%M:%SZ").to_string())
}

pub fn tail(path: &Path, limit: u64) -> Result<String> {
    let mut file = File::open(path)?;
    let length = file.metadata()?.len();
    let skipped = length.saturating_sub(limit);
    file.seek(SeekFrom::Start(skipped))?;
    let mut bytes = Vec::new();
    file.take(limit).read_to_end(&mut bytes)?;
    if skipped > 0
        && let Some(newline) = bytes.iter().position(|byte| *byte == b'\n')
    {
        bytes.drain(..=newline);
    }
    Ok(String::from_utf8_lossy(&bytes).into())
}

pub fn read(directory: &Path, filename: &str) -> Result<String> {
    if !filename.ends_with(".log") {
        return Err(AppError::InvalidInput(
            "Only Roblox log files can be read".into(),
        ));
    }
    let path = filesystem::contained_file(directory, filename)?;
    tail(&path, 4 * 1024 * 1024)
}

pub fn remove(directory: &Path, filename: &str) -> Result<()> {
    if !filename.ends_with(".log") {
        return Err(AppError::InvalidInput(
            "Only Roblox log files can be removed".into(),
        ));
    }
    fs::remove_file(filesystem::contained_file(directory, filename)?)?;
    Ok(())
}

pub fn redact(text: &str) -> String {
    static USER_PATH: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)(/Users/|/home/|[A-Z]:\\Users\\)[^/\\\r\n]+").unwrap());
    static IPV4: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"\b(?:[0-9]{1,3}\.){3}[0-9]{1,3}\b").unwrap());
    static UUID: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?i)\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b").unwrap()
    });
    static USER_ID: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)(userid|user_id|sid)[:= ]+\d+").unwrap());
    static QUERY: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(https?://[^\s?]+)\?[^\s]+").unwrap());
    let mut output = String::new();
    for line in text.lines() {
        let lower = line.to_ascii_lowercase();
        if logwatch::SENSITIVE
            .iter()
            .chain(
                [
                    "password",
                    "authorization",
                    "bearer",
                    "webhook",
                    "joinscript",
                    "do-not-share",
                    "sentra-session:",
                ]
                .iter(),
            )
            .any(|marker| lower.contains(marker))
        {
            output.push_str("[sensitive line omitted]\n");
            continue;
        }
        let line = USER_PATH.replace_all(line, "${1}[user]");
        let line = QUERY.replace_all(&line, "${1}?[redacted]");
        let line = IPV4.replace_all(&line, "[ip]");
        let line = UUID.replace_all(&line, "[session]");
        let line = USER_ID.replace_all(&line, "[user-id]");
        output.extend(line.chars().take(1000));
        output.push('\n');
        if output.len() > 500 * 1024 {
            break;
        }
    }
    output
}

pub fn diagnostics(directory: &Path) -> Result<String> {
    let mut report = format!(
        "Sentra {}\nPlatform: {} {}\nGenerated: {}\n\n",
        env!("CARGO_PKG_VERSION"),
        std::env::consts::OS,
        std::env::consts::ARCH,
        chrono::Utc::now().to_rfc3339()
    );
    for log in list(directory)?.into_iter().take(3) {
        report.push_str("Roblox client log:\n");
        report.push_str(&redact(&read(directory, &log.filename)?));
        report.push('\n');
        if report.len() > 500 * 1024 {
            break;
        }
    }
    Ok(report.chars().take(500 * 1024).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn diagnostics_hide_credentials_paths_addresses_and_session_ids() {
        let redacted = redact(
            "Cookie=secret\n/User path /Users/Alice/Library/Logs\nC:\\Users\\Bob\\log.txt\nServer 10.11.12.13 11111111-2222-3333-4444-555555555555 userid:123\nhttps://www.roblox.com/path?code=secret\npassword=private\nrender initialized",
        );
        for secret in [
            "Alice",
            "Bob",
            "10.11.12.13",
            "11111111-2222",
            "userid:123",
            "code=secret",
            "private",
            "Cookie=secret",
        ] {
            assert!(!redacted.contains(secret), "{secret}");
        }
        assert!(redacted.contains("render initialized"));
    }

    #[test]
    fn missing_logs_directory_is_a_valid_empty_state() {
        let directory = tempfile::tempdir().unwrap();
        assert!(list(&directory.path().join("missing")).unwrap().is_empty());
    }

    #[test]
    fn log_metadata_parses_session_details_from_header() {
        let directory = tempfile::tempdir().unwrap();
        let content = concat!(
            "2026-12-13T16:22:14.406Z,1.406112,d061740,6 [FLog::ClientRunInfo] The channel is production\n",
            "2026-12-13T16:22:15.589Z,2.589223,d061740,6,Info [FLog::GameJoinUtil] BODY: {\"placeId\":11822214339}\n",
            "status code: {\"jobId\":\"40c796ae-a221-4aba-87e9-b948c2a68ba2\",\"status\":2}\n",
            "{\"joinScriptUrl\":\"https://assetgame.roblox.com/Game/Join.ashx?ticket={\\\"universeid\\\":4184099836}\"}\n",
            "2026-12-13T16:22:16.150Z,3.150316,6ea6b000,7 [FLog::Network] UDMUX Address = 128.116.30.33, Port = 64156\n",
        );
        let filename = "0.748.0.7481526_20261213T162213Z_Player_ebbd5_last.log";
        fs::write(directory.path().join(filename), content).unwrap();
        let logs = list(directory.path()).unwrap();
        assert_eq!(logs.len(), 1);
        let log = &logs[0];
        assert_eq!(log.version.as_deref(), Some("0.748.0.7481526"));
        assert_eq!(log.timestamp.as_deref(), Some("2026-12-13T16:22:13Z"));
        assert_eq!(log.channel.as_deref(), Some("production"));
        assert_eq!(
            log.job_id.as_deref(),
            Some("40c796ae-a221-4aba-87e9-b948c2a68ba2")
        );
        assert_eq!(log.place_id.as_deref(), Some("11822214339"));
        assert_eq!(log.universe_id.as_deref(), Some("4184099836"));
        assert_eq!(log.server_ip.as_deref(), Some("128.116.30.33"));
    }

    #[test]
    fn log_metadata_omits_fields_that_are_not_present() {
        let directory = tempfile::tempdir().unwrap();
        fs::write(
            directory
                .path()
                .join("0.748.0.7481526_20261213T160552Z_Player_30b42_CrashHandler_last.log"),
            "Crash handler initialized\n",
        )
        .unwrap();
        let logs = list(directory.path()).unwrap();
        assert_eq!(logs.len(), 1);
        let log = &logs[0];
        assert!(log.channel.is_none());
        assert!(log.job_id.is_none());
        assert!(log.universe_id.is_none());
        assert!(log.place_id.is_none());
        assert!(log.server_ip.is_none());
        assert_eq!(log.version.as_deref(), Some("0.748.0.7481526"));
        assert_eq!(log.timestamp.as_deref(), Some("2026-12-13T16:05:52Z"));
    }
}
