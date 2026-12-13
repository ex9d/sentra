use super::blocking;
use crate::error::{AppError, Result};
use crate::state::AppState;
use serde_json::{Value, json};
use std::sync::Arc;
use tauri::State;

#[tauri::command]
pub async fn discord_command(
    state: State<'_, Arc<AppState>>,
    action: String,
    value: Option<String>,
) -> Result<Value> {
    if action == "state" {
        return state.discord.state(&state);
    }
    if action == "tab" {
        state.discord.set_tab(value)?;
        return Ok(Value::Null);
    }
    blocking(state.inner().clone(), move |state| {
        state.with_store(|store| {
            let mut settings = store.read("discord")?;
            match action.as_str() {
                "enable" => settings["enabled"] = json!(true),
                "disable" => settings["enabled"] = json!(false),
                "mode" => {
                    let mode = value
                        .as_deref()
                        .filter(|value| ["full", "playing", "accounts", "minimal"].contains(value))
                        .ok_or_else(|| {
                            AppError::InvalidInput("Invalid Discord presence mode".into())
                        })?;
                    settings["statusMode"] = json!(mode);
                }
                "text" => {
                    if value.as_ref().is_some_and(|value| {
                        value.chars().count() > 128 || value.chars().any(char::is_control)
                    }) {
                        return Err(AppError::InvalidInput(
                            "Presence text is too long or contains control characters".into(),
                        ));
                    }
                    settings["customStatusText"] = json!(value);
                }
                _ => {
                    return Err(AppError::InvalidInput(
                        "Unknown Discord presence action".into(),
                    ));
                }
            }
            store.write("discord", settings)
        })?;
        state.discord.changed.notify_one();
        if action == "enable" {
            Ok(json!(true))
        } else {
            Ok(Value::Null)
        }
    })
    .await
}
