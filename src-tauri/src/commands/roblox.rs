use super::blocking;
use crate::error::{AppError, Result};
use crate::models::{LaunchTarget, ParsedInput};
use crate::services::browser;
use crate::services::http::{HttpRequest, HttpResponse};
use crate::services::launcher;
use crate::services::monitor::{LaunchRequest, Session, SessionStatus};
use crate::services::processes::ProcessInfo;
use crate::state::AppState;
use serde_json::{Value, json};
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tokio_util::sync::CancellationToken;
use zeroize::Zeroizing;

#[tauri::command]
pub async fn roblox_http(
    state: State<'_, Arc<AppState>>,
    request: HttpRequest,
) -> Result<HttpResponse> {
    state.with_store(|store| store.require_unlocked())?;
    let cookie = request
        .credential
        .as_ref()
        .map(|reference| state.with_store(|store| store.credential(reference)))
        .transpose()?;
    let rotation = request
        .credential
        .as_ref()
        .filter(|reference| {
            reference.starts_with("sentra-account:") || reference.starts_with("sentra-session:")
        })
        .zip(cookie.as_ref())
        .map(|(reference, cookie)| (reference.clone(), cookie.clone()));
    let mut response = tokio::select! {
        _ = state.cancellation.cancelled() => Err(AppError::Cancelled),
        response = state.http.execute(request, cookie, true) => response,
    }?;
    let header = response
        .headers
        .remove("set-cookie")
        .map(zeroize::Zeroizing::new);
    if let (Some((reference, expected)), Some(header)) = (rotation, header)
        && let Some(cookie) = crate::services::http::security_cookie(&header)
    {
        let cookie = zeroize::Zeroizing::new(cookie.to_owned());
        blocking(state.inner().clone(), move |state| {
            state.with_store(|store| {
                browser::rotate_cookie_if_current(store, &reference, &expected, &cookie)?;
                Ok(())
            })
        })
        .await?;
    }
    response.headers.remove("rbx-authentication-ticket");
    Ok(response)
}

#[tauri::command]
pub async fn quick_login_complete(
    state: State<'_, Arc<AppState>>,
    code: String,
    private_key: String,
) -> Result<String> {
    state.with_store(|store| store.require_unlocked())?;
    if state.paths.isolated {
        return Err(AppError::PermissionDenied(
            "Real account login is disabled in isolated test mode".into(),
        ));
    }
    if code.is_empty() || code.len() > 64 || private_key.is_empty() || private_key.len() > 4096 {
        return Err(AppError::InvalidInput(
            "Invalid quick-login challenge".into(),
        ));
    }
    let private_key = zeroize::Zeroizing::new(private_key);
    let mut request = HttpRequest::get("https://auth.roblox.com/v2/login");
    request.method = "POST".into();
    request.csrf = true;
    request
        .headers
        .insert("content-type".into(), "application/json".into());
    request.body =
        Some(json!({"ctype":"AuthToken","cvalue":code,"password":&*private_key}).to_string());
    let response = state.http.execute(request, None, true).await?;
    if !(200..300).contains(&response.status) {
        return Err(AppError::Authentication(format!(
            "Quick login was not completed (HTTP {}). Approve the code in Roblox and try again.",
            response.status
        )));
    }
    let cookie = response
        .headers
        .get("set-cookie")
        .and_then(|header| crate::services::http::security_cookie(header))
        .ok_or_else(|| {
            AppError::Authentication(
                "Roblox did not return a sign-in cookie. Complete sign-in in the browser instead."
                    .into(),
            )
        })?;
    state.with_store(|store| store.remember_cookie(cookie))
}

#[tauri::command]
pub async fn target_parse(input: String) -> Result<ParsedInput> {
    Ok(crate::services::target::parse(&input))
}

#[tauri::command]
pub async fn roblox_launch(
    state: State<'_, Arc<AppState>>,
    request: LaunchRequest,
) -> Result<Session> {
    launcher::launch(state.inner().clone(), request).await
}

#[tauri::command]
pub async fn roblox_launch_input(
    state: State<'_, Arc<AppState>>,
    account_id: String,
    input: String,
    install_path: Option<String>,
) -> Result<Session> {
    let request = launcher::from_input(&state, &input, &account_id, install_path).await?;
    launcher::launch(state.inner().clone(), request).await
}

#[tauri::command]
pub async fn batch_launch(
    state: State<'_, Arc<AppState>>,
    account_ids: Vec<String>,
    input: String,
    delay_ms: Option<u64>,
) -> Result<String> {
    if account_ids.is_empty()
        || account_ids.len() > 30
        || account_ids
            .iter()
            .collect::<std::collections::HashSet<_>>()
            .len()
            != account_ids.len()
    {
        return Err(AppError::InvalidInput(
            "Choose between one and thirty distinct accounts".into(),
        ));
    }
    let accounts = state.with_store(|store| store.accounts())?;
    if account_ids
        .iter()
        .any(|identifier| !accounts.iter().any(|account| account["id"] == *identifier))
    {
        return Err(AppError::InvalidInput(
            "The batch includes an unknown account".into(),
        ));
    }
    let request = launcher::from_input(&state, &input, &account_ids[0], None).await?;
    let identifier = uuid::Uuid::new_v4().to_string();
    let cancellation = state.cancellation.child_token();
    {
        let mut batches = state
            .batches
            .lock()
            .map_err(|_| AppError::Internal("Batch state unavailable".into()))?;
        if !batches.is_empty() {
            return Err(AppError::InvalidInput(
                "A launch batch is already running".into(),
            ));
        }
        batches.insert(identifier.clone(), cancellation.clone());
    }
    let state = state.inner().clone();
    let batch_id = identifier.clone();
    tokio::spawn(async move {
        let mut completed = 0;
        for account_id in &account_ids {
            if cancellation.is_cancelled() || state.cancellation.is_cancelled() {
                break;
            }
            state.events.emit("batch-progress", json!({"id":batch_id,"accountId":account_id,"stage":"launching","completed":completed,"total":account_ids.len()}));
            let mut request = request.clone();
            request.account_id = account_id.clone();
            let result =
                launcher::launch_cancellable(state.clone(), request, cancellation.child_token())
                    .await;
            completed += 1;
            state.events.emit("batch-progress", json!({"id":batch_id,"accountId":account_id,"stage":if result.is_ok() {"launched"} else {"failed"},"completed":completed,"total":account_ids.len(),"error":result.err().map(|error|error.to_string())}));
            tokio::select! { _ = cancellation.cancelled() => break, _ = state.cancellation.cancelled() => break, _ = tokio::time::sleep(Duration::from_millis(delay_ms.unwrap_or(1500).clamp(500,30000))) => {} }
        }
        state.events.emit("batch-progress", json!({"id":batch_id,"stage":if cancellation.is_cancelled() {"cancelled"} else {"finished"},"completed":completed,"total":account_ids.len()}));
        if let Ok(mut batches) = state.batches.lock() {
            batches.remove(&batch_id);
        }
    });
    Ok(identifier)
}

#[tauri::command]
pub async fn batch_cancel(state: State<'_, Arc<AppState>>, id: String) -> Result<()> {
    let batches = state
        .batches
        .lock()
        .map_err(|_| AppError::Internal("Batch state unavailable".into()))?;
    batches
        .get(&id)
        .ok_or_else(|| AppError::InvalidInput("That batch has already finished".into()))?
        .cancel();
    Ok(())
}

#[tauri::command]
pub async fn sessions_get(state: State<'_, Arc<AppState>>) -> Result<Vec<Session>> {
    Ok(state
        .monitor
        .lock()
        .map_err(|_| AppError::Internal("Monitor state unavailable".into()))?
        .sessions
        .clone())
}

#[tauri::command]
pub async fn session_action(
    state: State<'_, Arc<AppState>>,
    id: String,
    action: String,
) -> Result<()> {
    state.with_store(|store| store.require_unlocked())?;
    if action == "restart" {
        if state
            .restarts
            .lock()
            .map_err(|_| AppError::Internal("Restart state unavailable".into()))?
            .contains_key(&id)
        {
            return Err(AppError::InvalidInput(
                "This client's previous restart is still finishing. Try again shortly.".into(),
            ));
        }
        {
            let mut monitor = state
                .monitor
                .lock()
                .map_err(|_| AppError::Internal("Monitor state unavailable".into()))?;
            let session = monitor
                .sessions
                .iter_mut()
                .find(|session| session.id == id)
                .ok_or_else(|| AppError::InvalidInput("Session was not found".into()))?;
            if session.status == SessionStatus::Stopping {
                return Err(AppError::InvalidInput(
                    "Wait for this client to finish stopping before restarting it".into(),
                ));
            }
            if session.status == SessionStatus::Restarting {
                return Err(AppError::InvalidInput(
                    "This client is already restarting".into(),
                ));
            }
            session.status = SessionStatus::Restarting;
            session.restart_attempts = 0;
            session.retry_at = None;
            monitor.emit_events(&state.events);
            state.events.emit("sessions-changed", &monitor.sessions);
        }
        let state = state.inner().clone();
        tokio::spawn(async move {
            launcher::restart(state, id, launcher::RestartReason::Manual).await;
        });
        return Ok(());
    }
    if ["antiAfkEnable", "antiAfkDisable"].contains(&action.as_str()) {
        {
            let mut monitor = state
                .monitor
                .lock()
                .map_err(|_| AppError::Internal("Monitor state unavailable".into()))?;
            let current = monitor
                .sessions
                .iter_mut()
                .find(|session| session.id == id)
                .ok_or_else(|| AppError::InvalidInput("Session was not found".into()))?;
            current.anti_afk_enabled = action == "antiAfkEnable";
            state.events.emit("sessions-changed", &monitor.sessions);
        }
        return blocking(state.inner().clone(), |state| {
            crate::services::monitor::persist(&state)
        })
        .await;
    }
    if !["stop", "untrack"].contains(&action.as_str()) {
        return Err(AppError::InvalidInput("Unknown session action".into()));
    }
    let stopping = {
        let mut monitor = state
            .monitor
            .lock()
            .map_err(|_| AppError::Internal("Monitor state unavailable".into()))?;
        let index = monitor
            .sessions
            .iter()
            .position(|session| session.id == id)
            .ok_or_else(|| AppError::InvalidInput("Session was not found".into()))?;
        let restarts = state
            .restarts
            .lock()
            .map_err(|_| AppError::Internal("Restart state unavailable".into()))?;
        let stopping = if action == "untrack" {
            monitor.sessions.remove(index);
            None
        } else {
            let session = &mut monitor.sessions[index];
            if session.status == SessionStatus::Stopping {
                return Err(AppError::InvalidInput(
                    "This client is already stopping".into(),
                ));
            }
            session.status = SessionStatus::Stopping;
            session.retry_at = None;
            session.last_error = None;
            Some(session.process.clone())
        };
        if let Some(restart) = restarts.get(&id) {
            restart.cancel();
        }
        monitor.emit_events(&state.events);
        state.events.emit("sessions-changed", &monitor.sessions);
        stopping
    };
    let state = state.inner().clone();
    let Some(process) = stopping else {
        return blocking(state, |state| crate::services::monitor::persist(&state)).await;
    };
    let expected = process.clone();
    let stopping_id = id.clone();
    let signalled = blocking(state.clone(), move |state| {
        crate::services::monitor::persist_or_report(&state);
        let monitor = state
            .monitor
            .lock()
            .map_err(|_| AppError::Internal("Monitor state unavailable".into()))?;
        if state.cancellation.is_cancelled()
            || !monitor
                .sessions
                .iter()
                .any(|session| is_stopping_session(session, &stopping_id, &expected))
        {
            return Err(AppError::Cancelled);
        }
        let mut processes = state
            .processes
            .lock()
            .map_err(|_| AppError::Internal("Process state unavailable".into()))?;
        if processes.snapshot().iter().any(|current| {
            current.pid == expected.pid
                && current.started_at == expected.started_at
                && current.executable == expected.executable
        }) {
            processes.terminate(&expected)?;
        }
        Ok(())
    })
    .await;
    let result = match signalled {
        Ok(()) => launcher::wait_for_exit(&state, &process, &state.cancellation).await,
        Err(error) => Err(error),
    };
    blocking(state, move |state| {
        if let Err(error) = finish_stop(&state, &id, &process, result) {
            crate::services::monitor::persist_or_report(&state);
            return Err(error);
        }
        crate::services::monitor::persist(&state)
    })
    .await
}

fn is_stopping_session(session: &Session, id: &str, process: &ProcessInfo) -> bool {
    session.id == id
        && session.status == SessionStatus::Stopping
        && session.process.pid == process.pid
        && session.process.started_at == process.started_at
        && session.process.executable == process.executable
}

fn finish_stop(
    state: &AppState,
    id: &str,
    process: &ProcessInfo,
    result: Result<()>,
) -> Result<()> {
    if let Ok(mut monitor) = state.monitor.lock()
        && let Some(session) = monitor
            .sessions
            .iter_mut()
            .find(|session| is_stopping_session(session, id, process))
    {
        if let Err(error) = &result {
            // Keep the client actionable without scheduling an automatic restart.
            session.status = SessionStatus::Failed;
            let message = format!("Could not close Roblox: {error}");
            session.last_error = Some(message.clone());
            let username = session.username.clone();
            monitor.record("error", id, &username, &message);
        } else {
            session.status = SessionStatus::Stopped;
        }
        monitor.emit_events(&state.events);
        state.events.emit("sessions-changed", &monitor.sessions);
    }
    result
}

#[tauri::command]
pub async fn account_health(
    state: State<'_, Arc<AppState>>,
    account_ids: Vec<String>,
) -> Result<Vec<Value>> {
    if account_ids.len() > 100 {
        return Err(AppError::InvalidInput(
            "Check at most 100 accounts at a time".into(),
        ));
    }
    let mut results = Vec::new();
    for account_id in account_ids {
        let cookie =
            state.with_store(|store| store.credential(&format!("sentra-account:{account_id}")))?;
        let response = state
            .http
            .execute(
                HttpRequest::get("https://users.roblox.com/v1/users/authenticated"),
                Some(cookie),
                false,
            )
            .await;
        let expected = state.with_store(|store| {
            Ok(store
                .accounts()?
                .into_iter()
                .find(|account| account["id"] == account_id)
                .and_then(|account| {
                    account["userId"]
                        .as_str()
                        .and_then(|value| value.parse::<u64>().ok())
                }))
        })?;
        let status = match &response {
            Ok(response)
                if response.status == 200
                    && response
                        .json()
                        .ok()
                        .and_then(|data| data["id"].as_u64())
                        .filter(|identifier| *identifier > 0)
                        == expected
                    && expected.is_some() =>
            {
                "valid"
            }
            Ok(response) if response.status == 401 => "invalid",
            Ok(response) if response.status == 429 => "rateLimited",
            _ => "unavailable",
        };
        let checked_at = chrono::Utc::now().timestamp_millis();
        let identifier = account_id.clone();
        let status_copy = status.to_owned();
        blocking(state.inner().clone(), move |state| {
            state.with_store(|store| {
                store.update(|document| {
                    if let Some(account) =
                        document["accounts"].as_array_mut().and_then(|accounts| {
                            accounts
                                .iter_mut()
                                .find(|account| account["id"] == identifier)
                        })
                    {
                        if ["valid", "invalid"].contains(&status_copy.as_str()) {
                            account["cookieInvalid"] = json!(status_copy == "invalid");
                        }
                        account["lastHealthCheck"] =
                            json!({"status":status_copy,"checkedAt":checked_at});
                    }
                    Ok(())
                })
            })
        })
        .await?;
        results.push(json!({"accountId":account_id,"status":status,"checkedAt":checked_at}));
    }
    state.events.emit("accounts-changed", ());
    Ok(results)
}

#[tauri::command]
pub async fn roblox_login(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    flow: Option<String>,
) -> Result<String> {
    state.with_store(|store| store.require_unlocked())?;
    if state.paths.isolated {
        return Err(AppError::PermissionDenied(
            "Real account login is disabled in isolated test mode".into(),
        ));
    }
    let (url, title) = match flow.as_deref().unwrap_or("login") {
        "login" => ("https://www.roblox.com/login", "Sign in to Roblox"),
        "signup" => (crate::services::signup::URL, "Create a Roblox account"),
        _ => return Err(AppError::InvalidInput("Unknown authentication flow".into())),
    };
    let label = format!("login-{}", uuid::Uuid::new_v4());
    let signup = if flow.as_deref() == Some("signup") {
        require_browser_access(&state)?;
        let config = state.with_store(|store| store.read("generatorConfig"))?;
        // Roblox validates the username in the same system WebView as signup.
        Some(crate::services::signup::generate(&config)?)
    } else {
        None
    };
    let signup_script = signup
        .as_ref()
        .map(crate::services::signup::Prepared::script);
    let password_state = Arc::new(std::sync::atomic::AtomicU8::new(0));
    let (window, lifetime) = auth_window(
        &app,
        &label,
        title,
        BrowserWindowRole::SignIn {
            prefill: signup_script.as_ref().map(|script| script.as_str()),
            password_state: signup.as_ref().map(|_| password_state.clone()),
        },
    )
    .await?;
    if let Err(error) = require_browser_access(&state) {
        let _ = window.close();
        return Err(error);
    }
    if let Err(error) = window.navigate(url.parse().unwrap()) {
        let _ = window.close();
        return Err(native_error(error));
    }
    if let Err(error) = window.show() {
        let _ = window.close();
        return Err(native_error(error));
    }
    let result = tokio::time::timeout(Duration::from_secs(300), async {
        loop {
            tokio::select! { _ = state.cancellation.cancelled() => return Err(AppError::Cancelled), _ = lifetime.cancellation.cancelled() => return Err(AppError::Cancelled), _ = tokio::time::sleep(Duration::from_millis(500)) => {} }
            if let Some(cookie) = browser_security_cookie(&window)? {
                return state.with_store(|store| {
                    let reference = store.remember_cookie(cookie.value())?;
                    if password_state.load(std::sync::atomic::Ordering::Acquire) == 1 && let Some(signup) = &signup {
                        store.remember_signup_password(&reference, &signup.password, &signup.username)?;
                    }
                    Ok(reference)
                });
            }
        }
    }).await.unwrap_or_else(|_| Err(AppError::Authentication("Sign-in timed out. Open the sign-in window again.".into())));
    let _ = window.close();
    result
}

#[tauri::command]
pub async fn roblox_browser(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    account_id: String,
    url: Option<String>,
) -> Result<()> {
    if state.paths.isolated {
        return Err(AppError::PermissionDenied(
            "Account browser windows are disabled in isolated test mode".into(),
        ));
    }
    // A reused label must not expose or navigate a window while its first
    // caller is still preparing the isolated account cookie.
    let _opening = begin_browser_open(&state).await?;
    let navigate_existing = url.is_some();
    let url = url.unwrap_or_else(|| "https://www.roblox.com/home".into());
    let parsed = crate::services::http::validate_url(&url)?;
    if !browser::allowed_navigation(&parsed) {
        return Err(AppError::PermissionDenied(
            "This address cannot be opened in the account browser".into(),
        ));
    }
    let mut account_changes = state.events.subscribe();
    let reference = format!("sentra-account:{account_id}");
    let (cookie, user_id) = browser_saved_sign_in(&state, &account_id)?;
    let label = browser::account_window_label(&account_id);
    if let Some(window) = app.get_webview_window(&label) {
        let lifetime = state
            .browser_windows
            .lock()
            .map_err(|_| AppError::Internal("Browser state is unavailable".into()))?
            .get(&label)
            .cloned()
            .ok_or(AppError::Cancelled)?;
        let result = async {
            verify_browser_sign_in(
                &state,
                &window,
                &lifetime.cancellation,
                &account_id,
                user_id,
                &cookie,
            )
            .await?;
            if navigate_existing || !window.url().is_ok_and(|url| browser::can_offer_play(&url)) {
                window.navigate(parsed).map_err(native_error)?;
            }
            show_account_browser(&window)
        }
        .await;
        if result.is_err() {
            let _ = window.close();
        }
        return result;
    }
    let mut last_cookie = cookie.clone();
    let play_handler = account_play_handler(&app, &label, account_id.clone(), user_id);
    let (window, lifetime) = auth_window(
        &app,
        &label,
        "Roblox account browser",
        BrowserWindowRole::Account(play_handler),
    )
    .await?;
    if let Err(error) = require_browser_access(&state) {
        let _ = window.close();
        return Err(error);
    }
    let expected_cookie = cookie.clone();
    let prepare = async {
        browser::install_account_cookie(&window, cookie).await?;
        wait_for_browser_cookie(Duration::from_secs(5), || {
            require_current_browser_credential(&state, &account_id, user_id, &expected_cookie)?;
            Ok(account_browser_cookie(&window)?
                .is_some_and(|cookie| cookie.value() == expected_cookie.as_str()))
        })
        .await?;
        verify_browser_sign_in(
            &state,
            &window,
            &lifetime.cancellation,
            &account_id,
            user_id,
            &expected_cookie,
        )
        .await?;
        window.navigate(parsed).map_err(native_error)?;
        show_account_browser(&window)?;
        lifetime.enable_play();
        Ok(())
    };
    let prepare = tokio::select! {
        biased;
        _ = state.cancellation.cancelled() => Err(AppError::Cancelled),
        _ = lifetime.cancellation.cancelled() => Err(AppError::Cancelled),
        result = prepare => result,
    };
    if let Err(error) = prepare {
        let _ = window.close();
        return Err(error);
    }
    let state = state.inner().clone();
    tokio::spawn(async move {
        let mut next_cookie_check = std::time::Instant::now();
        let poll_interval = Duration::from_secs(2);
        let mut poll =
            tokio::time::interval_at(tokio::time::Instant::now() + poll_interval, poll_interval);
        poll.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            tokio::select! {
                _ = state.cancellation.cancelled() => break,
                _ = lifetime.cancellation.cancelled() => break,
                _ = poll.tick() => {},
                event = account_changes.recv() => {
                    use tokio::sync::broadcast::error::RecvError;
                    match event {
                        Ok(event) if event.name != "accounts-changed" => continue,
                        Err(RecvError::Closed) => break,
                        _ => {},
                    }
                    match browser_saved_sign_in(&state, &account_id) {
                        Ok((cookie, current_user_id)) if cookie.as_str() == last_cookie.as_str() && current_user_id == user_id => continue,
                        Ok(_) => {
                            state.events.emit("browser-credential-updated", ());
                        },
                        Err(_) => {},
                    }
                    let _ = window.close();
                    break;
                }
            }
            if state.storage_status().state != "ready" {
                break;
            }
            if let Ok(Some(cookie)) = account_browser_cookie(&window) {
                if cookie.value() == last_cookie.as_str() {
                    continue;
                }
                if std::time::Instant::now() < next_cookie_check {
                    continue;
                }
                next_cookie_check = std::time::Instant::now() + Duration::from_secs(30);
                let reference = reference.clone();
                let cookie = zeroize::Zeroizing::new(cookie.value().to_owned());
                let response = tokio::select! {
                    _ = state.cancellation.cancelled() => break,
                    _ = lifetime.cancellation.cancelled() => break,
                    response = tokio::time::timeout(Duration::from_secs(8), state.http.browser_identity(cookie.clone())) => response,
                };
                let Ok(Ok(response)) = response else {
                    continue;
                };
                let Ok(authenticated_user_id) = browser::authenticated_user_id(&response) else {
                    continue;
                };
                if require_browser_cookie(&window, &cookie).is_err() {
                    continue;
                }
                let updated_cookie = cookie.clone();
                let expected_cookie = last_cookie.clone();
                let account_id = account_id.clone();
                let lifetime = lifetime.clone();
                let result = blocking(state.clone(), move |state| {
                    if lifetime.cancellation.is_cancelled() {
                        return Err(AppError::Cancelled);
                    }
                    state.with_store(|store| {
                        let account = store
                            .accounts()?
                            .into_iter()
                            .find(|account| account["id"] == account_id)
                            .ok_or_else(|| {
                                AppError::InvalidInput("Account no longer exists".into())
                            })?;
                        if authenticated_user_id != user_id {
                            return Ok(BrowserCookieUpdate::AccountMismatch);
                        }
                        if browser::account_user_id(&account) != Some(user_id) {
                            return Ok(BrowserCookieUpdate::Superseded);
                        }
                        if browser::rotate_cookie_if_current(
                            store,
                            &reference,
                            &expected_cookie,
                            &cookie,
                        )? {
                            Ok(BrowserCookieUpdate::Saved)
                        } else {
                            Ok(BrowserCookieUpdate::Superseded)
                        }
                    })
                })
                .await;
                match result {
                    Ok(BrowserCookieUpdate::Saved) => last_cookie = updated_cookie,
                    Ok(BrowserCookieUpdate::AccountMismatch) => {
                        state.events.emit("browser-account-mismatch", json!({"message":"The browser switched accounts. The original saved account was not changed."}));
                        let _ = window.close();
                        break;
                    }
                    Ok(BrowserCookieUpdate::Superseded) => {
                        state.events.emit("browser-credential-updated", json!({"message":"The saved sign-in changed while the browser was open. Reopen the browser to use it."}));
                        let _ = window.close();
                        break;
                    }
                    Err(_) => {
                        let _ = window.close();
                        break;
                    }
                }
            }
        }
    });
    Ok(())
}

fn show_account_browser(window: &tauri::WebviewWindow) -> Result<()> {
    let _ = window.unminimize();
    window.show().map_err(native_error)?;
    let _ = window.set_focus();
    Ok(())
}

enum BrowserCookieUpdate {
    Saved,
    AccountMismatch,
    Superseded,
}

async fn verify_browser_sign_in(
    state: &AppState,
    window: &tauri::WebviewWindow,
    cancellation: &CancellationToken,
    account_id: &str,
    expected_user_id: u64,
    expected_cookie: &Zeroizing<String>,
) -> Result<()> {
    // Verify exactly the cookie installed in this window. The response is
    // private native data: the WebView never loads the account JSON, not even
    // while hidden or on the Back stack.
    verify_bound_browser_sign_in(
        &state.cancellation,
        cancellation,
        expected_user_id,
        || {
            require_browser_cookie(window, expected_cookie)?;
            require_current_browser_credential(state, account_id, expected_user_id, expected_cookie)
        },
        state.http.browser_identity(expected_cookie.clone()),
    )
    .await
}

async fn verify_bound_browser_sign_in(
    shutdown: &CancellationToken,
    window_closed: &CancellationToken,
    expected_user_id: u64,
    check_binding: impl Fn() -> Result<()>,
    verify: impl Future<Output = Result<HttpResponse>>,
) -> Result<()> {
    if window_closed.is_cancelled() || shutdown.is_cancelled() {
        return Err(AppError::Cancelled);
    }
    check_binding()?;
    let response = tokio::select! {
        biased;
        _ = shutdown.cancelled() => return Err(AppError::Cancelled),
        _ = window_closed.cancelled() => return Err(AppError::Cancelled),
        result = tokio::time::timeout(Duration::from_secs(8), verify) => result,
    }
    .map_err(|_| AppError::Network("Roblox sign-in verification timed out. Try again.".into()))??;
    browser::verify_identity_response(&response, expected_user_id)?;
    check_binding()?;
    if window_closed.is_cancelled() || shutdown.is_cancelled() {
        return Err(AppError::Cancelled);
    }
    Ok(())
}

fn browser_saved_sign_in(state: &AppState, account_id: &str) -> Result<(Zeroizing<String>, u64)> {
    require_browser_access(state)?;
    state.with_store(|store| {
        let cookie = store.credential(&format!("sentra-account:{account_id}"))?;
        let user_id = store
            .accounts()?
            .iter()
            .find(|account| account["id"] == account_id)
            .and_then(browser::account_user_id)
            .ok_or_else(|| {
                AppError::InvalidInput("The saved account has no Roblox user ID".into())
            })?;
        Ok((cookie, user_id))
    })
}

fn require_current_browser_credential(
    state: &AppState,
    account_id: &str,
    expected_user_id: u64,
    expected: &str,
) -> Result<()> {
    let (cookie, user_id) = browser_saved_sign_in(state, account_id)?;
    if cookie.as_str() != expected || user_id != expected_user_id {
        return Err(AppError::Authentication(
            "This account's saved sign-in changed. Reopen the browser to use the updated sign-in."
                .into(),
        ));
    }
    Ok(())
}

fn require_browser_cookie(window: &tauri::WebviewWindow, expected: &str) -> Result<()> {
    if account_browser_cookie(window)?.is_some_and(|cookie| cookie.value() == expected) {
        Ok(())
    } else {
        Err(AppError::Authentication(
            "The browser sign-in changed. Reopen the account browser and try again.".into(),
        ))
    }
}

enum BrowserPlayDestination {
    CurrentExperience,
    Link(LaunchTarget),
}

type BrowserPlayHandler =
    Arc<dyn Fn(BrowserPlayDestination, browser::BrowserPlayPermit) + Send + Sync>;

fn account_play_handler(
    app: &AppHandle,
    label: &str,
    account_id: String,
    user_id: u64,
) -> BrowserPlayHandler {
    let app = app.clone();
    let label = label.to_owned();
    Arc::new(move |destination, permit| {
        let (app, label, account_id) = (app.clone(), label.clone(), account_id.clone());
        tauri::async_runtime::spawn(async move {
            let state = app.state::<Arc<AppState>>().inner().clone();
            let cancellation = permit.cancellation();
            if state.paths.isolated || cancellation.is_cancelled() {
                return;
            }
            let Some(window) = app.get_webview_window(&label) else {
                return;
            };
            let result = tokio::select! {
                biased;
                _ = state.cancellation.cancelled() => return,
                _ = cancellation.cancelled() => return,
                result = play_from_account_browser(&app, &state, &window, account_id, user_id, destination, cancellation) => result,
            };
            if let Err(error) = result
                && !matches!(error, AppError::Cancelled)
                && !cancellation.is_cancelled()
            {
                let message = match error {
                    AppError::Storage(_) | AppError::RecoveryRequired(_) | AppError::Internal(_) =>
                        "Sentra could not prepare Roblox. Reopen the browser and check the selected installation.".into(),
                    other => other.to_string(),
                };
                app.dialog()
                    .message(message)
                    .title("Could not open Roblox")
                    .kind(MessageDialogKind::Error)
                    .parent(&window)
                    .show(|_| {});
            }
        });
    })
}

async fn play_from_account_browser(
    app: &AppHandle,
    state: &Arc<AppState>,
    window: &tauri::WebviewWindow,
    account_id: String,
    user_id: u64,
    destination: BrowserPlayDestination,
    cancellation: &CancellationToken,
) -> Result<()> {
    require_browser_access(state)?;
    let current = window.url().map_err(native_error)?;
    if !browser::can_offer_play(&current)
        || !window.is_visible().map_err(native_error)?
        || !window.is_focused().map_err(native_error)?
    {
        return Err(AppError::Cancelled);
    }
    let target = match destination {
        BrowserPlayDestination::CurrentExperience => {
            browser::current_public_experience(&current).ok_or(AppError::Cancelled)?
        }
        BrowserPlayDestination::Link(target) => target,
    };
    let place_id = match target {
        LaunchTarget::Place { place_id, .. }
        | LaunchTarget::Server { place_id, .. }
        | LaunchTarget::PrivateLink { place_id, .. }
        | LaunchTarget::PrivateAccess { place_id, .. } => place_id,
        _ => return Err(AppError::Cancelled),
    };
    let (cookie, saved_user_id) = browser_saved_sign_in(state, &account_id)?;
    if user_id != saved_user_id {
        return Err(AppError::Authentication(
            "The browser account changed. Reopen the account browser and try again.".into(),
        ));
    }
    let recheck_window = || {
        if cancellation.is_cancelled()
            || window.url().map_err(native_error)? != current
            || !window.is_visible().map_err(native_error)?
        {
            return Err(AppError::Cancelled);
        }
        require_browser_cookie(window, &cookie)
    };

    confirm_browser_play(
        || {
            verify_bound_browser_sign_in(
                &state.cancellation,
                cancellation,
                user_id,
                || {
                    recheck_window()?;
                    require_current_browser_credential(state, &account_id, user_id, &cookie)
                },
                state.http.browser_identity(cookie.clone()),
            )
        },
        async {
            // WKWebView can report URLs created without a click. Web content
            // must never open a process without native confirmation.
            if !window.is_focused().map_err(native_error)? {
                return Err(AppError::Cancelled);
            }
            let (send, receive) = tokio::sync::oneshot::channel();
            app.dialog()
                .message(format!(
                    "Open Roblox place {place_id} using the account signed in to this browser?"
                ))
                .title("Open Roblox")
                .buttons(MessageDialogButtons::OkCancelCustom(
                    "Open Roblox".into(),
                    "Cancel".into(),
                ))
                .parent(window)
                .show(move |confirmed| {
                    let _ = send.send(confirmed);
                });
            if !receive.await.unwrap_or(false) {
                return Err(AppError::Cancelled);
            }
            Ok(())
        },
    )
    .await?;
    launcher::launch_from_browser(
        state.clone(),
        LaunchRequest {
            account_id,
            target,
            install_path: None,
        },
        cancellation.clone(),
        launcher::BrowserLaunchBinding {
            user_id,
            cookie: cookie.clone(),
            recheck_window: &recheck_window,
        },
    )
    .await?;
    Ok(())
}

async fn confirm_browser_play<F: Future<Output = Result<()>>>(
    mut verify: impl FnMut() -> F,
    confirm: impl Future<Output = Result<()>>,
) -> Result<()> {
    verify().await?;
    confirm.await?;
    verify().await
}

fn account_browser_cookie(
    window: &tauri::WebviewWindow,
) -> Result<Option<tauri::webview::Cookie<'static>>> {
    Ok(browser::isolated_account_cookie(
        window.cookies().map_err(native_error)?,
    ))
}

fn browser_security_cookie(
    window: &tauri::WebviewWindow,
) -> Result<Option<tauri::webview::Cookie<'static>>> {
    // Wry's WKWebView cookies_for_url compares domains literally, so a
    // .roblox.com cookie is wrongly excluded for https://www.roblox.com.
    // These views have isolated stores; read that store and validate the
    // credential's exact name and parent domain ourselves on every platform.
    Ok(window
        .cookies()
        .map_err(native_error)?
        .into_iter()
        .find(|cookie| browser::is_security_cookie(cookie.name(), cookie.value(), cookie.domain())))
}

#[cfg(feature = "ipc-tests")]
pub async fn browser_cookie_smoke(app: AppHandle) -> Result<()> {
    if !app.state::<Arc<AppState>>().paths.isolated {
        return Err(AppError::PermissionDenied(
            "Browser smoke checks require isolated test mode".into(),
        ));
    }
    let mut windows = Vec::new();
    let (request_play, mut play_requests) = tokio::sync::mpsc::unbounded_channel();
    let result = async {
        for index in 0..2 {
            let password_state = Arc::new(std::sync::atomic::AtomicU8::new(0));
            let role = if index == 0 {
                BrowserWindowRole::SignIn { prefill: None, password_state: Some(password_state.clone()) }
            } else {
                let request_play = request_play.clone();
                BrowserWindowRole::Account(Arc::new(move |destination, permit| {
                    let _ = request_play.send((destination, permit));
                }))
            };
            let (window, lifetime) = auth_window(&app, &format!("account-smoke-{index}"), "Sentra browser check", role).await?;
            windows.push(window.clone());
            // Tauri skips an initial about:blank load; Wry queues eval until
            // the first committed navigation. Explicitly load this offline page.
            window.navigate("about:blank".parse().unwrap()).map_err(native_error)?;
            let value = format!("synthetic-browser-fixture-{index}");
            browser::install_account_cookie(&window, zeroize::Zeroizing::new(value.clone())).await?;
            wait_for_browser_cookie(Duration::from_secs(5), || {
                Ok(account_browser_cookie(&window)?.is_some_and(|cookie| cookie.value() == value))
            }).await?;
            window.show().map_err(native_error)?;
            window.set_focus().map_err(native_error)?;
            if !window.is_visible().map_err(native_error)? {
                return Err(AppError::Internal("The prepared browser was not visible".into()));
            }
            if index == 0 {
                for (signal, expected) in [("submitted", 1), ("edited", 2)] {
                    window.eval(format!("(() => {{ const frame = document.createElement('iframe'); frame.hidden = true; frame.src = 'https://www.roblox.com/_sentra/signup/{signal}'; document.body.append(frame); }})()")).map_err(native_error)?;
                    wait_for_browser_cookie(Duration::from_secs(5), || Ok(password_state.load(std::sync::atomic::Ordering::Acquire) == expected)).await
                        .map_err(|error| AppError::Internal(format!("Signup {signal} signal was not captured: {error}")))?;
                }
            } else {
                lifetime.enable_play();
                // No real deep link or auth request. Capture only the internal
                // signal through normal WebView navigation policy.
                window.eval(format!("window.location.assign({:?});", browser::PLAY_CURRENT_SIGNAL)).map_err(native_error)?;
            }
        }
        let (BrowserPlayDestination::CurrentExperience, permit) =
            tokio::time::timeout(Duration::from_secs(5), play_requests.recv()).await.ok().flatten()
                .ok_or_else(|| AppError::Internal("The browser did not intercept the toolbar Play signal".into()))?
        else { return Err(AppError::Internal("Unexpected Play destination".into())); };
        for (index, window) in windows.iter().enumerate() {
            if window.url().map_err(native_error)?.as_str() != "about:blank" {
                return Err(AppError::Internal("Internal browser signals must not navigate".into()));
            }
            if !account_browser_cookie(window)?.is_some_and(|cookie| cookie.value() == format!("synthetic-browser-fixture-{index}")) {
                return Err(AppError::Internal("Account browser cookie stores were not isolated".into()));
            }
        }
        windows[1].close().map_err(native_error)?;
        tokio::time::timeout(Duration::from_secs(5), permit.cancellation().cancelled()).await
            .map_err(|_| AppError::Internal("Closing the browser did not cancel its pending Play request".into()))?;
        Ok(())
    }.await;
    for window in windows {
        let _ = window.close();
    }
    result
}

async fn wait_for_browser_cookie(
    timeout: Duration,
    mut ready: impl FnMut() -> Result<bool>,
) -> Result<()> {
    let deadline = tokio::time::Instant::now() + timeout;
    loop {
        if ready()? {
            return Ok(());
        }
        let remaining = deadline.saturating_duration_since(tokio::time::Instant::now());
        if remaining.is_zero() {
            return Err(AppError::Authentication(
                "The browser could not load this account's session. Reopen it to try again.".into(),
            ));
        }
        tokio::time::sleep(remaining.min(Duration::from_millis(50))).await;
    }
}

async fn begin_browser_open(state: &AppState) -> Result<tokio::sync::MutexGuard<'_, ()>> {
    let guard = tokio::select! {
        biased;
        _ = state.cancellation.cancelled() => return Err(AppError::Cancelled),
        guard = state.browser_gate.lock() => guard,
    };
    require_browser_access(state)?;
    Ok(guard)
}

fn require_browser_access(state: &AppState) -> Result<()> {
    if state.cancellation.is_cancelled() {
        return Err(AppError::Cancelled);
    }
    // A vault lock may have happened while the native window was being built.
    // Recheck after creation, before cookies or the first real navigation.
    state.with_store(|store| store.require_unlocked())
}

enum BrowserWindowRole<'a> {
    SignIn {
        prefill: Option<&'a str>,
        password_state: Option<Arc<std::sync::atomic::AtomicU8>>,
    },
    Account(BrowserPlayHandler),
}

fn offer_browser_play(
    url: &url::Url,
    lifetime: &Arc<browser::BrowserLifetime>,
    handler: Option<&BrowserPlayHandler>,
) {
    let destination = if url.as_str() == browser::PLAY_CURRENT_SIGNAL {
        Some(BrowserPlayDestination::CurrentExperience)
    } else {
        browser::browser_play_target(url).map(BrowserPlayDestination::Link)
    };
    if let Some(handler) = handler
        && let Some(destination) = destination
        && let Some(permit) = lifetime.try_begin_play()
    {
        handler(destination, permit);
    }
}

async fn auth_window(
    app: &AppHandle,
    label: &str,
    title: &str,
    role: BrowserWindowRole<'_>,
) -> Result<(
    tauri::WebviewWindow,
    Arc<crate::services::browser::BrowserLifetime>,
)> {
    if app
        .webview_windows()
        .keys()
        .filter(|label| label.starts_with("account-") || label.starts_with("login-"))
        .count()
        >= 8
    {
        return Err(AppError::InvalidInput(
            "Close a Roblox browser window before opening another".into(),
        ));
    }
    let (prefill, password_state, play) = match role {
        BrowserWindowRole::SignIn {
            prefill,
            password_state,
        } => (prefill, password_state, None),
        BrowserWindowRole::Account(play) => (None, None, Some(play)),
    };
    let lifetime = Arc::new(browser::BrowserLifetime::default());
    let navigation_lifetime = lifetime.clone();
    let popup_lifetime = lifetime.clone();
    let popup_play = play.clone();
    let toolbar = format!(
        "(() => {{\n{}\nmountSentraBrowserToolbar({});\n}})();",
        include_str!("../assets/browser-toolbar.js"),
        play.is_some()
    );
    #[cfg(windows)]
    let frame_state = password_state.clone();
    let builder = WebviewWindowBuilder::new(
        app,
        label,
        WebviewUrl::External("about:blank".parse().unwrap()),
    )
    .title(title)
    .inner_size(1100.0, 800.0)
    .visible(false)
    .incognito(true)
    .devtools(false)
    .general_autofill_enabled(false)
    .initialization_script(toolbar)
    .on_navigation(move |url| {
        if let Some(state) = &password_state {
            if crate::services::signup::password_signal(url, state) {
                return false;
            }
            if url.path().starts_with("/login") {
                state.store(2, std::sync::atomic::Ordering::Release);
            }
        }
        if browser::allowed_navigation(url) {
            return true;
        }
        offer_browser_play(url, &navigation_lifetime, play.as_ref());
        false
    })
    .on_new_window(move |url, _| {
        offer_browser_play(&url, &popup_lifetime, popup_play.as_ref());
        tauri::webview::NewWindowResponse::Deny
    });
    #[cfg(target_os = "macos")]
    let builder = match browser::macos_user_agent() {
        Some(agent) => builder.user_agent(&agent),
        None => builder,
    };
    let builder = if let Some(script) = prefill {
        builder.initialization_script(script)
    } else {
        builder
    };
    #[cfg(windows)]
    let directory = crate::services::browser::temporary_profile_dir(
        &app.state::<Arc<AppState>>().paths.data,
        label,
    );
    #[cfg(windows)]
    let builder = builder.data_directory(directory.clone());
    let window = builder.build().map_err(native_error)?;
    let state = app.state::<Arc<AppState>>().inner().clone();
    state
        .browser_windows
        .lock()
        .map_err(|_| AppError::Internal("Browser state is unavailable".into()))?
        .insert(label.to_owned(), lifetime.clone());
    let closing = lifetime.clone();
    let window_label = label.to_owned();
    let original_window = window.clone();
    window.on_window_event(move |event| {
        if let tauri::WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            if closing.begin_close() {
                // Browser calls can block waiting for the UI thread. Never make
                // them in its CloseRequested callback or look up a reused label.
                let window = original_window.clone();
                tauri::async_runtime::spawn(async move {
                    let clearing = window.clone();
                    let cleanup = tauri::async_runtime::spawn_blocking(move || {
                        clearing.clear_all_browsing_data()
                    });
                    let _ = tokio::time::timeout(Duration::from_secs(5), cleanup).await;
                    let _ = window.destroy();
                });
            }
        }
        if matches!(event, tauri::WindowEvent::Destroyed) {
            closing.begin_close();
            if let Ok(mut windows) = state.browser_windows.lock()
                && windows
                    .get(&window_label)
                    .is_some_and(|active| Arc::ptr_eq(active, &closing))
            {
                windows.remove(&window_label);
            }
        }
        #[cfg(windows)]
        if matches!(event, tauri::WindowEvent::Destroyed) {
            let directory = directory.clone();
            tauri::async_runtime::spawn(async move {
                for _attempt in 0..5 {
                    tokio::time::sleep(Duration::from_secs(1)).await;
                    if tokio::fs::remove_dir_all(&directory).await.is_ok() {
                        break;
                    }
                }
            });
        }
    });
    #[cfg(windows)]
    if let Some(state) = frame_state {
        let (sender, receiver) = tokio::sync::oneshot::channel();
        let installed = match window.with_webview(move |webview| {
            let _ = sender.send(crate::services::signup_frames::install(
                webview.controller(),
                state,
            ));
        }) {
            Ok(()) => tokio::time::timeout(Duration::from_secs(5), receiver)
                .await
                .map_err(|_| AppError::Internal("Signup browser initialization timed out".into()))
                .and_then(|result| {
                    result.map_err(|_| {
                        AppError::Internal("Signup browser initialization stopped".into())
                    })
                })
                .and_then(|result| result),
            Err(error) => Err(native_error(error)),
        };
        if let Err(error) = installed {
            let _ = window.close();
            return Err(error);
        }
    }
    Ok((window, lifetime))
}

fn native_error(error: tauri::Error) -> AppError {
    AppError::Internal(error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::monitor::{MonitorConfig, tests::session_fixture};
    use crate::services::paths::AppPaths;

    fn stop_state() -> (tempfile::TempDir, Arc<AppState>, Session) {
        let directory = tempfile::tempdir().unwrap();
        let state = AppState::new(AppPaths {
            data: directory.path().into(),
            roblox_logs: directory.path().join("logs"),
            legacy_configs: vec![],
            isolated: true,
        })
        .unwrap();
        let mut session = session_fixture("fixture");
        session.status = SessionStatus::Stopping;
        state.monitor.lock().unwrap().sessions.push(session.clone());
        (directory, state, session)
    }

    fn identity_fixture(id: u64) -> HttpResponse {
        HttpResponse {
            status: 200,
            status_text: String::new(),
            headers: Default::default(),
            body: json!({"id":id,"name":"fixture-user","displayName":"fixture-nickname"})
                .to_string(),
        }
    }

    #[tokio::test]
    async fn play_validates_the_identity_before_showing_confirmation_and_after_acceptance() {
        use std::cell::RefCell;

        for (first, second, accept, expected_calls) in [
            (43, 42, true, &[43][..]),
            (42, 43, true, &[42, 0, 43][..]),
            (42, 42, false, &[42, 0][..]),
            (42, 42, true, &[42, 0, 42][..]),
        ] {
            let calls = RefCell::new(Vec::new());
            let result = confirm_browser_play(
                || async {
                    let id = if calls.borrow().is_empty() {
                        first
                    } else {
                        second
                    };
                    calls.borrow_mut().push(id);
                    browser::verify_identity_response(&identity_fixture(id), 42)
                },
                async {
                    // 0 records when the native dialog would be shown.
                    calls.borrow_mut().push(0);
                    if accept {
                        Ok(())
                    } else {
                        Err(AppError::Cancelled)
                    }
                },
            )
            .await;
            assert_eq!(result.is_ok(), first == 42 && second == 42 && accept);
            assert_eq!(&*calls.borrow(), expected_calls);
        }
    }

    #[tokio::test]
    async fn native_browser_verification_rechecks_the_saved_and_isolated_cookie_before_use() {
        use std::cell::Cell;

        let (_directory, state, _) = stop_state();
        state.initialize();
        let rows = |id: u64, cookie: &str| {
            vec![json!({"id":"fixture","userId":id.to_string(),"cookie":cookie})]
        };
        for change in ["none", "webview", "saved", "user_id", "mismatch", "closed"] {
            state
                .with_store(|store| store.save_accounts(rows(42, "original")))
                .unwrap();
            let window = CancellationToken::new();
            let installed = Cell::new("original");
            let reads = Cell::new(0);
            let result =
                verify_bound_browser_sign_in(
                    &state.cancellation,
                    &window,
                    42,
                    || {
                        reads.set(reads.get() + 1);
                        if installed.get() != "original" {
                            return Err(AppError::Authentication("Browser cookie changed".into()));
                        }
                        require_current_browser_credential(&state, "fixture", 42, "original")
                    },
                    async {
                        assert_eq!(reads.get(), 1);
                        match change {
                            "webview" => installed.set("updated"),
                            "saved" => state
                                .with_store(|store| store.save_accounts(rows(42, "updated")))?,
                            "user_id" => state
                                .with_store(|store| store.save_accounts(rows(43, "original")))?,
                            "closed" => window.cancel(),
                            _ => (),
                        }
                        Ok(identity_fixture(if change == "mismatch" { 43 } else { 42 }))
                    },
                )
                .await;
            match change {
                "none" => assert!(result.is_ok()),
                "closed" => assert!(matches!(result, Err(AppError::Cancelled))),
                _ => assert!(
                    matches!(result, Err(AppError::Authentication(_))),
                    "accepted {change}"
                ),
            }
            if matches!(change, "none" | "webview" | "saved" | "user_id") {
                assert_eq!(reads.get(), 2);
            }
        }
    }

    #[tokio::test]
    async fn closing_the_browser_cancels_an_in_flight_identity_request() {
        let window = CancellationToken::new();
        let shutdown = CancellationToken::new();
        let verification = verify_bound_browser_sign_in(&shutdown, &window, 42, || Ok(()), async {
            window.cancel();
            std::future::pending().await
        });
        assert!(matches!(
            tokio::time::timeout(Duration::from_secs(1), verification)
                .await
                .unwrap(),
            Err(AppError::Cancelled)
        ));
    }

    #[test]
    fn browser_access_is_rechecked_after_a_vault_lock_or_shutdown_during_window_creation() {
        let (_directory, state, _) = stop_state();
        state.initialize();
        require_browser_access(&state).unwrap();
        state
            .with_store(|store| {
                store.lock();
                Ok(())
            })
            .unwrap();
        assert!(matches!(
            require_browser_access(&state),
            Err(AppError::Locked)
        ));
        state.cancellation.cancel();
        assert!(matches!(
            require_browser_access(&state),
            Err(AppError::Cancelled)
        ));
    }

    #[tokio::test]
    async fn browser_preparation_waits_for_cookie_readback_before_navigation() {
        let mut reads = 0;
        wait_for_browser_cookie(Duration::from_secs(1), || {
            reads += 1;
            Ok(reads == 3)
        })
        .await
        .unwrap();
        assert_eq!(reads, 3);
    }

    #[tokio::test]
    async fn duplicate_browser_opens_wait_for_preparation_and_recheck_access_when_unblocked() {
        for change in ["ready", "locked", "shutdown"] {
            let (_directory, state, _) = stop_state();
            state.initialize();
            let first = begin_browser_open(&state).await.unwrap();
            let second = begin_browser_open(&state);
            tokio::pin!(second);
            tokio::select! {
                biased;
                _ = &mut second => panic!("a duplicate open bypassed cookie preparation"),
                _ = tokio::task::yield_now() => {},
            }
            if change == "locked" {
                state
                    .with_store(|store| {
                        store.lock();
                        Ok(())
                    })
                    .unwrap();
            }
            if change == "shutdown" {
                state.cancellation.cancel();
            }
            drop(first);
            match change {
                "ready" => assert!(second.await.is_ok()),
                "locked" => assert!(matches!(second.await, Err(AppError::Locked))),
                "shutdown" => assert!(matches!(second.await, Err(AppError::Cancelled))),
                _ => unreachable!(),
            }
        }
    }

    #[tokio::test]
    async fn browser_preparation_times_out_or_stops_on_readback_and_access_errors() {
        assert!(matches!(
            wait_for_browser_cookie(Duration::ZERO, || Ok(false)).await,
            Err(AppError::Authentication(_))
        ));
        for error in [
            AppError::Cancelled,
            AppError::Locked,
            AppError::Internal("Readback failed".into()),
        ] {
            let mut error = Some(error);
            let mut reads = 0;
            assert!(
                wait_for_browser_cookie(Duration::from_secs(1), || {
                    reads += 1;
                    Err(error.take().unwrap())
                })
                .await
                .is_err()
            );
            assert_eq!(reads, 1);
        }
    }

    #[test]
    fn refused_stop_is_visible_and_never_reactivates_automatic_restarts() {
        let (directory, state, session) = stop_state();
        let mut events = state.events.subscribe();
        let result = finish_stop(
            &state,
            &session.id,
            &session.process,
            Err(AppError::PermissionDenied("OS refused termination".into())),
        );
        assert!(matches!(result, Err(AppError::PermissionDenied(_))));
        let mut monitor = state.monitor.lock().unwrap();
        assert_eq!(monitor.sessions[0].status, SessionStatus::Failed);
        assert_eq!(monitor.sessions[0].retry_at, None);
        assert!(
            monitor.sessions[0]
                .last_error
                .as_deref()
                .unwrap()
                .contains("OS refused termination")
        );
        assert!(
            monitor
                .tick(
                    directory.path(),
                    &[],
                    &MonitorConfig {
                        auto_restart: true,
                        ..MonitorConfig::default()
                    },
                    100_000
                )
                .is_empty()
        );
        assert_eq!(monitor.sessions[0].status, SessionStatus::Failed);
        assert_eq!(events.try_recv().unwrap().name, "watcher-event");
        assert_eq!(events.try_recv().unwrap().name, "sessions-changed");
    }

    #[test]
    fn a_late_stop_error_cannot_overwrite_a_new_restart_or_new_process_identity() {
        for replaced in [false, true] {
            let (_directory, state, session) = stop_state();
            {
                let mut monitor = state.monitor.lock().unwrap();
                if replaced {
                    monitor.sessions[0].process.started_at += 1;
                } else {
                    monitor.sessions[0].status = SessionStatus::Restarting;
                }
            }
            assert!(
                finish_stop(
                    &state,
                    &session.id,
                    &session.process,
                    Err(AppError::PermissionDenied("Late refusal".into()))
                )
                .is_err()
            );
            let monitor = state.monitor.lock().unwrap();
            assert_eq!(
                monitor.sessions[0].status,
                if replaced {
                    SessionStatus::Stopping
                } else {
                    SessionStatus::Restarting
                }
            );
            assert_eq!(monitor.sessions[0].last_error, None);
            assert!(monitor.events.is_empty());
        }
    }

    #[test]
    fn an_untracked_session_is_never_reintroduced_by_a_late_stop_error() {
        let (_directory, state, session) = stop_state();
        state.monitor.lock().unwrap().sessions.clear();
        assert!(
            finish_stop(
                &state,
                &session.id,
                &session.process,
                Err(AppError::PermissionDenied("Late refusal".into()))
            )
            .is_err()
        );
        assert!(state.monitor.lock().unwrap().sessions.is_empty());
    }

    #[test]
    fn a_successful_stop_keeps_the_session_stopped_without_an_error() {
        let (_directory, state, session) = stop_state();
        finish_stop(&state, &session.id, &session.process, Ok(())).unwrap();
        let monitor = state.monitor.lock().unwrap();
        assert_eq!(monitor.sessions[0].status, SessionStatus::Stopped);
        assert_eq!(monitor.sessions[0].last_error, None);
        assert!(monitor.events.is_empty());
    }
}
