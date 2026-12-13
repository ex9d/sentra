use crate::error::{AppError, Result};
use crate::state::AppState;
use serde_json::{Value, json};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::sync::Notify;

const APPLICATION_ID: &str = "1466214661786439863";

trait IpcStream: AsyncRead + AsyncWrite + Unpin + Send {}
impl<Stream: AsyncRead + AsyncWrite + Unpin + Send> IpcStream for Stream {}
type Connection = Box<dyn IpcStream>;

#[derive(Default)]
pub struct Discord {
    pub changed: Notify,
    tab: Mutex<Option<String>>,
    connected: Mutex<bool>,
}

impl Discord {
    pub fn set_tab(&self, tab: Option<String>) -> Result<()> {
        if tab
            .as_ref()
            .is_some_and(|value| value.len() > 80 || value.chars().any(char::is_control))
        {
            return Err(AppError::InvalidInput("Invalid presence tab".into()));
        }
        *self
            .tab
            .lock()
            .map_err(|_| AppError::Internal("Presence state unavailable".into()))? = tab;
        self.changed.notify_one();
        Ok(())
    }

    pub fn state(&self, app: &AppState) -> Result<Value> {
        let settings = app.with_store(|store| store.read("discord"))?;
        let account_count = app.with_store(|store| Ok(store.accounts()?.len()))?;
        let game = app
            .monitor
            .lock()
            .map_err(|_| AppError::Internal("Monitor state unavailable".into()))?
            .sessions
            .iter()
            .find(|session| session.status == super::monitor::SessionStatus::Running)
            .map(|session| json!({"name":"Roblox","placeId":session.place_id.to_string()}));
        Ok(
            json!({"isEnabled":settings["enabled"].as_bool().unwrap_or(false),"isConnected":*self.connected.lock().map_err(|_| AppError::Internal("Presence state unavailable".into()))?,
            "currentGame":game,"currentTab":*self.tab.lock().map_err(|_| AppError::Internal("Presence state unavailable".into()))?,
            "statusMode":settings["statusMode"].as_str().unwrap_or("full"),"customStatusText":settings["customStatusText"],"accountCount":account_count}),
        )
    }
}

fn activity(presence: &Value, privacy: bool) -> Value {
    let mode = presence["statusMode"].as_str().unwrap_or("full");
    let details = if privacy || mode == "minimal" {
        "Using Sentra".to_owned()
    } else if presence["currentGame"].is_object() && ["playing", "full"].contains(&mode) {
        "Playing Roblox".into()
    } else if mode == "accounts" {
        format!("Managing {} accounts", presence["accountCount"])
    } else {
        format!(
            "{} · Sentra",
            presence["currentTab"].as_str().unwrap_or("Account manager")
        )
    };
    let mut activity = json!({"details":details,"type":0});
    if !privacy
        && let Some(text) = presence["customStatusText"]
            .as_str()
            .filter(|text| !text.is_empty())
    {
        activity["state"] = json!(text);
    }
    activity
}

async fn connect() -> Result<Connection> {
    for index in 0..10 {
        #[cfg(windows)]
        if let Ok(pipe) = tokio::net::windows::named_pipe::ClientOptions::new()
            .open(format!(r"\\?\pipe\discord-ipc-{index}"))
        {
            return Ok(Box::new(pipe));
        }
        #[cfg(unix)]
        for directory in [
            std::env::var_os("XDG_RUNTIME_DIR").map(std::path::PathBuf::from),
            Some(std::env::temp_dir()),
            Some("/tmp".into()),
        ]
        .into_iter()
        .flatten()
        {
            if let Ok(socket) =
                tokio::net::UnixStream::connect(directory.join(format!("discord-ipc-{index}")))
                    .await
            {
                return Ok(Box::new(socket));
            }
        }
    }
    Err(AppError::Network("Discord desktop is not available".into()))
}

async fn send(connection: &mut Connection, opcode: u32, value: &Value) -> Result<()> {
    let bytes = serde_json::to_vec(value)?;
    if bytes.len() > 32_768 {
        return Err(AppError::InvalidInput(
            "Discord activity is too large".into(),
        ));
    }
    connection.write_all(&opcode.to_le_bytes()).await?;
    connection
        .write_all(&(bytes.len() as u32).to_le_bytes())
        .await?;
    connection.write_all(&bytes).await?;
    connection.flush().await?;
    Ok(())
}

async fn receive(connection: &mut Connection) -> Result<Value> {
    for _frame in 0..8 {
        let opcode = connection.read_u32_le().await?;
        let size = connection.read_u32_le().await? as usize;
        if size > 32_768 {
            return Err(AppError::Network(
                "Discord returned an oversized frame".into(),
            ));
        }
        let mut bytes = vec![0; size];
        connection.read_exact(&mut bytes).await?;
        let value = serde_json::from_slice(&bytes)?;
        match opcode {
            1 => return Ok(value),
            3 => send(connection, 4, &value).await?,
            2 => {
                return Err(AppError::Network(
                    "Discord closed the presence connection".into(),
                ));
            }
            _ => {}
        }
    }
    Err(AppError::Network(
        "Discord did not acknowledge the request".into(),
    ))
}

async fn publish(connection: &mut Option<Connection>, activity: Value) -> Result<()> {
    if connection.is_none() {
        let mut stream = connect().await?;
        send(&mut stream, 0, &json!({"v":1,"client_id":APPLICATION_ID})).await?;
        if receive(&mut stream).await?["evt"] != "READY" {
            return Err(AppError::Network(
                "Discord did not complete its presence handshake".into(),
            ));
        }
        *connection = Some(stream);
    }
    let stream = connection.as_mut().unwrap();
    let nonce = uuid::Uuid::new_v4().to_string();
    send(stream, 1, &json!({"cmd":"SET_ACTIVITY","args":{"pid":std::process::id(),"activity":activity},"nonce":nonce})).await?;
    for _frame in 0..8 {
        let response = receive(stream).await?;
        if response["nonce"] == nonce {
            if response["evt"] == "ERROR" {
                return Err(AppError::Network("Discord rejected this activity".into()));
            }
            return Ok(());
        }
    }
    Err(AppError::Network(
        "Discord did not confirm the activity".into(),
    ))
}

pub fn spawn(state: Arc<AppState>) {
    tokio::spawn(async move {
        let mut connection = None;
        let mut previous = Value::Null;
        let mut retry_at = std::time::Instant::now();
        let mut published_at = std::time::Instant::now();
        let mut events = state.events.subscribe();
        loop {
            let presence = state.discord.state(&state).unwrap_or(Value::Null);
            let enabled = presence["isEnabled"] == true
                && state.storage_status().state == "ready"
                && !state.paths.isolated;
            if enabled {
                let privacy = state
                    .with_store(|store| {
                        Ok(store.settings()["privacyMode"].as_bool().unwrap_or(false))
                    })
                    .unwrap_or(true);
                let activity = activity(&presence, privacy);
                if (activity != previous
                    || connection.is_none()
                    || published_at.elapsed().as_secs() >= 60)
                    && std::time::Instant::now() >= retry_at
                {
                    let result = tokio::time::timeout(
                        Duration::from_secs(3),
                        publish(&mut connection, activity.clone()),
                    )
                    .await;
                    let connected = matches!(result, Ok(Ok(())));
                    let changed = state
                        .discord
                        .connected
                        .lock()
                        .map(|mut value| {
                            let changed = *value != connected;
                            *value = connected;
                            changed
                        })
                        .unwrap_or(false);
                    if connected {
                        previous = activity;
                        published_at = std::time::Instant::now();
                    } else {
                        connection = None;
                        retry_at = std::time::Instant::now() + Duration::from_secs(30);
                    }
                    if changed {
                        state.events.emit(
                            "discord-state-changed",
                            state.discord.state(&state).unwrap_or(Value::Null),
                        );
                    }
                }
            } else if connection.is_some() {
                let _ = tokio::time::timeout(
                    Duration::from_secs(1),
                    publish(&mut connection, Value::Null),
                )
                .await;
                connection = None;
                previous = Value::Null;
                if let Ok(mut value) = state.discord.connected.lock() {
                    *value = false;
                }
            }
            tokio::select! {
                _ = state.cancellation.cancelled() => break,
                _ = state.discord.changed.notified() => {},
                event = events.recv() => { if event.is_err() { break; } },
                _ = tokio::time::sleep(Duration::from_secs(30)), if enabled => {},
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn privacy_mode_never_publishes_custom_text_or_account_counts() {
        let presence =
            json!({"statusMode":"accounts","accountCount":24,"customStatusText":"private text"});
        let public = activity(&presence, true).to_string();
        assert!(!public.contains("private text"));
        assert!(!public.contains("24"));
        assert!(
            activity(&presence, false)
                .to_string()
                .contains("Managing 24 accounts")
        );
    }
}
