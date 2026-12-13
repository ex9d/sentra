use super::config::ConfigStore;
use super::http::{HttpRequest, HttpResponse};
use super::logwatch::LogFacts;
use super::monitor::{LaunchRequest, Session, SessionStatus};
use super::processes::ProcessInfo;
use crate::error::{AppError, Result};
use crate::models::{LaunchTarget, ParsedInput};
use crate::state::AppState;
use serde_json::{Value, json};
use std::fmt::Write as _;
#[cfg(windows)]
use std::process::Stdio;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio_util::sync::CancellationToken;
use zeroize::Zeroizing;

const CLIENT_ASSERTION_TIMEOUT: Duration = Duration::from_secs(4);
const LAUNCH_TICKET_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Clone, Copy)]
pub(crate) enum LaunchStage {
    Queued,
    CheckingInstallation,
    ResolvingDestination,
    RequestingTicket,
    OpeningClient,
    ConfirmingProcess,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Join {
    Game {
        place_id: i64,
        launch_data: Option<String>,
    },
    Job {
        place_id: i64,
        job_id: String,
    },
    Private {
        place_id: i64,
        link_code: Option<String>,
        access_code: Option<String>,
    },
    Follow {
        user_id: i64,
    },
}

impl Join {
    pub fn place_id(&self) -> i64 {
        match self {
            Self::Game { place_id, .. }
            | Self::Job { place_id, .. }
            | Self::Private { place_id, .. } => *place_id,
            Self::Follow { .. } => 0,
        }
    }
}

pub async fn from_input(
    state: &AppState,
    input: &str,
    account_id: &str,
    install_path: Option<String>,
) -> Result<LaunchRequest> {
    let target = match super::target::parse(input) {
        ParsedInput::Target { target } => target,
        ParsedInput::Username { name } => {
            let mut request = HttpRequest::get("https://users.roblox.com/v1/usernames/users");
            request.method = "POST".into();
            request
                .headers
                .insert("content-type".into(), "application/json".into());
            request.body = Some(json!({"usernames":[name],"excludeBannedUsers":true}).to_string());
            let response = state.http.execute(request, None, false).await?.json()?;
            let user_id = response
                .pointer("/data/0/id")
                .and_then(Value::as_i64)
                .ok_or_else(|| {
                    AppError::InvalidInput("That Roblox username was not found".into())
                })?;
            LaunchTarget::FollowUser { user_id }
        }
        ParsedInput::JobIdOnly { .. } => {
            return Err(AppError::InvalidInput(
                "A server ID also needs a place ID. Paste a game link with gameInstanceId.".into(),
            ));
        }
        ParsedInput::Invalid { reason } | ParsedInput::Unsupported { reason } => {
            return Err(AppError::InvalidInput(reason));
        }
    };
    Ok(LaunchRequest {
        account_id: account_id.into(),
        target,
        install_path,
    })
}

async fn authenticated_json(
    state: &AppState,
    account_id: &str,
    url: &str,
    body: Option<Value>,
) -> Result<Value> {
    let cookie =
        state.with_store(|store| store.credential(&format!("sentra-account:{account_id}")))?;
    let mut request = HttpRequest::get(url);
    if let Some(body) = body {
        request.method = "POST".into();
        request.body = Some(body.to_string());
        request
            .headers
            .insert("content-type".into(), "application/json".into());
        request.csrf = true;
    }
    state
        .http
        .execute(request, Some(cookie), true)
        .await?
        .json()
}

async fn root_place(state: &AppState, universe_id: i64) -> Result<i64> {
    let response = state
        .http
        .execute(
            HttpRequest::get(format!(
                "https://games.roblox.com/v1/games?universeIds={universe_id}"
            )),
            None,
            false,
        )
        .await?
        .json()?;
    response
        .pointer("/data/0/rootPlaceId")
        .and_then(Value::as_i64)
        .filter(|identifier| *identifier > 0)
        .ok_or_else(|| {
            AppError::InvalidInput("The experience has no accessible start place".into())
        })
}

pub(crate) async fn resolve(state: &AppState, request: &LaunchRequest) -> Result<Join> {
    validate_target(&request.target)?;
    let result = match &request.target {
        LaunchTarget::Place {
            place_id,
            launch_data,
        } => Join::Game {
            place_id: *place_id,
            launch_data: launch_data.clone(),
        },
        LaunchTarget::Server { place_id, job_id } => Join::Job {
            place_id: *place_id,
            job_id: job_id.clone(),
        },
        LaunchTarget::PrivateLink {
            place_id,
            link_code,
        } => Join::Private {
            place_id: *place_id,
            link_code: Some(link_code.clone()),
            access_code: None,
        },
        LaunchTarget::PrivateAccess {
            place_id,
            access_code,
        } => Join::Private {
            place_id: *place_id,
            link_code: None,
            access_code: Some(access_code.clone()),
        },
        LaunchTarget::FollowUser { user_id } => Join::Follow { user_id: *user_id },
        LaunchTarget::Universe { universe_id } => Join::Game {
            place_id: root_place(state, *universe_id).await?,
            launch_data: None,
        },
        LaunchTarget::ShareLink { code, link_type } => {
            let response = authenticated_json(
                state,
                &request.account_id,
                "https://apis.roblox.com/sharelinks/v1/resolve-link",
                Some(json!({"linkId":code,"linkType":link_type})),
            )
            .await?;
            let (kind, target) = [
                "privateServerInviteData",
                "experienceInviteData",
                "notificationExperienceInviteData",
                "screenshotInviteData",
                "experienceDetailsInviteData",
                "experienceAffiliateData",
                "experienceEventData",
                "profileLinkResolutionResponseData",
            ]
            .into_iter()
            .find_map(|kind| {
                response
                    .get(kind)
                    .filter(|value| value.is_object())
                    .map(|target| (kind, target))
            })
            .ok_or_else(|| {
                AppError::InvalidInput(
                    "This share link does not point to an experience or player".into(),
                )
            })?;
            if target["status"]
                .as_str()
                .is_some_and(|status| status.eq_ignore_ascii_case("Invalid"))
            {
                return Err(AppError::InvalidInput(
                    "This share link is no longer valid".into(),
                ));
            }
            if kind == "profileLinkResolutionResponseData" {
                Join::Follow {
                    user_id: positive_field(target, "userId")?,
                }
            } else {
                let place_id = match target["placeId"]
                    .as_i64()
                    .filter(|identifier| *identifier > 0)
                {
                    Some(place_id) => place_id,
                    None => root_place(state, positive_field(target, "universeId")?).await?,
                };
                if kind == "privateServerInviteData" {
                    Join::Private {
                        place_id,
                        link_code: Some(safe_code(
                            target["linkCode"].as_str().unwrap_or_default(),
                        )?),
                        access_code: None,
                    }
                } else if matches!(
                    kind,
                    "experienceInviteData" | "notificationExperienceInviteData"
                ) && target["status"]
                    .as_str()
                    .is_none_or(|status| status.eq_ignore_ascii_case("Valid"))
                    && target["instanceId"]
                        .as_str()
                        .is_some_and(super::target::is_uuid)
                {
                    Join::Job {
                        place_id,
                        job_id: target["instanceId"].as_str().unwrap().into(),
                    }
                } else {
                    Join::Game {
                        place_id,
                        launch_data: target["launchData"]
                            .as_str()
                            .or_else(|| {
                                target
                                    .pointer("/joinData/launchData")
                                    .and_then(Value::as_str)
                            })
                            .map(Into::into),
                    }
                }
            }
        }
        LaunchTarget::ShareLinkV2 { code } => {
            let response = authenticated_json(
                state,
                &request.account_id,
                "https://apis.roblox.com/deeplinks/v2/resolve",
                Some(json!({"linkId":code})),
            )
            .await?;
            if response["linkType"] != "Experience" || response["status"] == "Invalid" {
                return Err(AppError::InvalidInput(
                    "This share link cannot launch an experience".into(),
                ));
            }
            Join::Game {
                place_id: positive_field(&response, "targetId")?,
                launch_data: response["customData"].as_str().map(Into::into),
            }
        }
    };
    if let Join::Game {
        launch_data: Some(data),
        ..
    } = &result
        && data.len() > 200
    {
        return Err(AppError::InvalidInput(
            "Roblox launch data must not exceed 200 bytes".into(),
        ));
    }
    Ok(result)
}

pub async fn launch(state: Arc<AppState>, request: LaunchRequest) -> Result<Session> {
    let cancellation = state.cancellation.child_token();
    launch_cancellable(state, request, cancellation).await
}

pub async fn launch_cancellable(
    state: Arc<AppState>,
    request: LaunchRequest,
    cancellation: CancellationToken,
) -> Result<Session> {
    launch_with_progress(state, request, cancellation, None, |_| {}).await
}

pub(crate) async fn launch_with_progress(
    state: Arc<AppState>,
    request: LaunchRequest,
    cancellation: CancellationToken,
    resolved_join: Option<Join>,
    progress: impl Fn(LaunchStage),
) -> Result<Session> {
    launch_inner(state, request, cancellation, resolved_join, None, progress).await
}

pub(crate) struct BrowserLaunchBinding<'a> {
    pub(crate) user_id: u64,
    pub(crate) cookie: Zeroizing<String>,
    pub(crate) recheck_window: &'a (dyn Fn() -> Result<()> + Sync),
}

#[cfg(feature = "desktop")]
pub(crate) async fn launch_from_browser(
    state: Arc<AppState>,
    request: LaunchRequest,
    cancellation: CancellationToken,
    binding: BrowserLaunchBinding<'_>,
) -> Result<Session> {
    launch_inner(state, request, cancellation, None, Some(&binding), |_| {}).await
}

async fn launch_inner(
    state: Arc<AppState>,
    request: LaunchRequest,
    cancellation: CancellationToken,
    resolved_join: Option<Join>,
    browser: Option<&BrowserLaunchBinding<'_>>,
    progress: impl Fn(LaunchStage),
) -> Result<Session> {
    progress(LaunchStage::Queued);
    let _launch = tokio::select! {
        biased;
        _ = cancellation.cancelled() => return Err(AppError::Cancelled),
        _ = state.cancellation.cancelled() => return Err(AppError::Cancelled),
        guard = state.launch_gate.lock() => guard,
    };
    if state.paths.isolated {
        return Err(AppError::PermissionDenied(
            "Live Roblox launches are disabled in isolated test mode".into(),
        ));
    }
    state.with_store(|store| store.require_unlocked())?;
    let account = state
        .with_store(|store| {
            Ok(store
                .accounts()?
                .into_iter()
                .find(|account| account["id"] == request.account_id))
        })?
        .ok_or_else(|| AppError::InvalidInput("Choose a stored Roblox account".into()))?;
    let before = process_snapshot(&state)?;
    {
        let monitor = state
            .monitor
            .lock()
            .map_err(|_| AppError::Internal("Monitor state unavailable".into()))?;
        ensure_account_available(&request.account_id, &monitor.sessions, &before)?;
    }
    let settings = state.with_store(|store| Ok(store.settings()))?;
    let multiple = settings["allowMultipleInstances"]
        .as_bool()
        .unwrap_or(false);
    check_single_instance(multiple, &before)?;
    if multiple {
        state
            .multi_instance
            .lock()
            .map_err(|_| AppError::Internal("Multi-instance state unavailable".into()))?
            .enable(
                settings["multiInstanceMethod"].as_str().unwrap_or("mutex"),
                &before,
            )?;
    }
    progress(LaunchStage::CheckingInstallation);
    let installation = {
        let mut installations = state
            .installations
            .lock()
            .map_err(|_| AppError::Internal("Installation state unavailable".into()))?;
        if let Some(path) = request
            .install_path
            .as_deref()
            .or_else(|| settings["defaultInstallationPath"].as_str())
        {
            installations.resolve(path)?
        } else {
            installations
                .discover(&state.paths.data)
                .into_iter()
                .find(|installation| installation.binary_type.ends_with("Player"))
                .ok_or_else(|| {
                    AppError::InvalidInput(
                        "Install Roblox or select its application folder first".into(),
                    )
                })?
        }
    };
    if !installation.binary_type.ends_with("Player") {
        return Err(AppError::InvalidInput(
            "Select a Roblox Player installation to launch an account; Studio is not a game client"
                .into(),
        ));
    }
    let profile = state.with_store(|store| store.read("robloxSettings"))?;
    state
        .installations
        .lock()
        .map_err(|_| AppError::Internal("Installation state unavailable".into()))?
        .sync_profile(&installation.path, &profile)?;
    let (join, ticket, cookie) = tokio::select! {
        biased;
        _ = cancellation.cancelled() => return Err(AppError::Cancelled),
        _ = state.cancellation.cancelled() => return Err(AppError::Cancelled),
        prepared = async {
            let join = if let Some(join) = resolved_join {
                join
            } else {
                progress(LaunchStage::ResolvingDestination);
                resolve(&state, &request).await?
            };
            progress(LaunchStage::RequestingTicket);
            let cookie = launch_cookie(&state, &request.account_id, browser)?;
            let ticket = prepare_ticket(&state, &cookie).await?;
            Ok::<_, AppError>((join, ticket, cookie))
        } => prepared?,
    };
    // The network steps may take long enough for a manually opened client to
    // appear. Use a fresh snapshot before handing the URL to the system.
    let before = process_snapshot(&state)?;
    check_single_instance(multiple, &before)?;
    if cancellation.is_cancelled() || state.cancellation.is_cancelled() {
        return Err(AppError::Cancelled);
    }
    let tracker_id =
        1_000_000_000_000_000 + (uuid::Uuid::new_v4().as_u128() % 8_000_000_000_000_000) as i64;
    let started_at = chrono::Utc::now().timestamp_millis();
    super::client_settings::apply(&state.paths.data, &profile)?;
    let uri = player_uri(&ticket, started_at, tracker_id, &join, uuid::Uuid::new_v4());
    progress(LaunchStage::OpeningClient);
    let deadline = tokio::time::Instant::now() + Duration::from_secs(20);
    let existing_pids = before.iter().map(|process| process.pid).collect();
    let mut client = tokio::select! {
        biased;
        _ = cancellation.cancelled() => return Err(AppError::Cancelled),
        _ = state.cancellation.cancelled() => return Err(AppError::Cancelled),
        result = tokio::time::timeout_at(deadline, async {
            if launch_cookie(&state, &request.account_id, browser)?.as_str() != cookie.as_str() {
                return Err(AppError::Authentication(
                    "The saved sign-in changed during launch. Try again.".into(),
                ));
            }
            if cancellation.is_cancelled() || state.cancellation.is_cancelled() {
                return Err(AppError::Cancelled);
            }
            start_client(&installation.path, &installation.exe_path, &uri, multiple, existing_pids).await
        }) => result.map_err(|_| launch_unconfirmed())??,
    };
    if before.iter().any(|process| process.pid == client.pid) {
        return Err(AppError::InvalidInput(
            "Roblox opened an existing client. Close it before trying again.".into(),
        ));
    }
    progress(LaunchStage::ConfirmingProcess);
    let process = loop {
        if cancellation.is_cancelled() || state.cancellation.is_cancelled() {
            client.cancel()?;
            return Err(AppError::Cancelled);
        }
        if !client.is_alive()? {
            return Err(AppError::Network(
                "The Roblox client exited before it could be tracked.".into(),
            ));
        }
        if let Some(process) = find_started_process(
            process_snapshot(&state)?,
            client.pid,
            &installation.exe_path,
            (started_at.max(0) as u64) / 1000,
        ) && client.is_alive()?
        {
            break process;
        }
        tokio::select! {
            biased;
            _ = cancellation.cancelled() => {},
            _ = state.cancellation.cancelled() => {},
            _ = tokio::time::sleep_until(deadline) => return Err(launch_unconfirmed()),
            _ = tokio::time::sleep(Duration::from_millis(250)) => {},
        }
    };
    if cancellation.is_cancelled() || state.cancellation.is_cancelled() {
        client.cancel()?;
        return Err(AppError::Cancelled);
    }
    let session = Session {
        id: uuid::Uuid::new_v4().to_string(),
        account_id: request.account_id.clone(),
        username: account["username"].as_str().unwrap_or_default().into(),
        user_id: account["userId"].as_str().unwrap_or_default().into(),
        place_id: join.place_id(),
        job_id: None,
        process,
        tracker_id,
        log_file: None,
        started_at,
        status: SessionStatus::Starting,
        restart_count: 0,
        restart_attempts: 0,
        last_error: None,
        retry_at: None,
        anti_afk_enabled: true,
        last_anti_afk_at: None,
        request,
        offset: 0,
        facts: LogFacts::default(),
        history_job: None,
        teleport_started_at: None,
    };
    {
        let mut monitor = state
            .monitor
            .lock()
            .map_err(|_| AppError::Internal("Monitor state unavailable".into()))?;
        monitor.add(session.clone());
        // Ownership now belongs to the registered session. Before this point,
        // cancellation or a dropped launch future must close only this newly
        // opened process, including a late macOS launch callback.
        client.owned = false;
        monitor.emit_events(&state.events);
        state.events.emit("sessions-changed", &monitor.sessions);
    }
    // The client is already running and tracked. Treating a cache write error as
    // a failed launch could make a batch or auto-restart launch a second client.
    super::monitor::persist_or_report(&state);
    Ok(session)
}

fn launch_cookie(
    state: &AppState,
    account_id: &str,
    browser: Option<&BrowserLaunchBinding<'_>>,
) -> Result<Zeroizing<String>> {
    if let Some(browser) = browser {
        // Recheck the isolated WebView before using and before handing off the
        // ticket. Do not hold the vault mutex while waiting on the UI thread.
        (browser.recheck_window)()?;
    }
    state.with_store(|store| {
        let cookie = store.credential(&format!("sentra-account:{account_id}"))?;
        if let Some(browser) = browser {
            let user_id = store
                .accounts()?
                .iter()
                .find(|account| account["id"] == account_id)
                .and_then(super::browser::account_user_id);
            if user_id != Some(browser.user_id) || cookie.as_str() != browser.cookie.as_str() {
                return Err(AppError::Authentication(
                    "The browser sign-in changed. Reopen the account browser and try again.".into(),
                ));
            }
        }
        Ok(cookie)
    })
}

async fn prepare_ticket(state: &AppState, cookie: &Zeroizing<String>) -> Result<Zeroizing<String>> {
    // The assertion and CSRF exchange must refer to the same saved credential.
    request_launch_ticket(
        state.http.launch_assertion(cookie.clone()),
        async |assertion| state.http.launch_ticket(assertion, cookie.clone()).await,
    )
    .await
}

async fn request_launch_ticket(
    assertion: impl Future<Output = Result<Value>>,
    exchange: impl AsyncFnOnce(Value) -> Result<HttpResponse>,
) -> Result<Zeroizing<String>> {
    // The assertion is optional. Give it a short budget before taking the
    // same fallback used on failure, leaving time for the required exchange.
    let assertion = match tokio::time::timeout(CLIENT_ASSERTION_TIMEOUT, assertion).await {
        Ok(Ok(assertion)) => assertion,
        Ok(Err(error @ AppError::Authentication(_))) => return Err(error),
        _ => json!({}),
    };
    // Bound the whole exchange, including the HTTP queue and CSRF round trip.
    let mut response = tokio::time::timeout(LAUNCH_TICKET_TIMEOUT, exchange(assertion))
        .await
        .map_err(|_| {
            AppError::Network(
                "Roblox's sign-in service did not respond in time. Check your connection and try again."
                    .into(),
            )
        })?
        .map_err(|error| match error {
            AppError::Network(detail) => {
                AppError::Network(format!("Could not get a Roblox launch ticket. {detail}"))
            }
            other => other,
        })?;
    match response.status {
        200..=299 => response
            .headers
            .remove("rbx-authentication-ticket")
            .filter(|ticket| {
                (1..=16_384).contains(&ticket.len())
                    && ticket.bytes().all(|byte| byte.is_ascii_graphic() && byte != b',')
            })
            .map(Zeroizing::new)
            .ok_or_else(|| {
                AppError::Authentication("Roblox did not return a launch ticket".into())
            }),
        429 | 500..=599 => Err(AppError::Network(format!(
            "Roblox's sign-in service could not issue a launch ticket (HTTP {}). Try again later.",
            response.status
        ))),
        401 => Err(AppError::Authentication(
            "Roblox rejected the saved sign-in. Sign in to this account again in Sentra.".into(),
        )),
        403 => Err(AppError::Authentication(
            "Roblox refused the launch ticket (HTTP 403). Sign in again or complete Roblox's security challenge.".into(),
        )),
        _ => Err(AppError::Network(format!(
            "Roblox did not issue a launch ticket (HTTP {}). Try again shortly.", response.status
        ))),
    }
}

fn process_snapshot(state: &AppState) -> Result<Vec<ProcessInfo>> {
    Ok(state
        .processes
        .lock()
        .map_err(|_| AppError::Internal("Process state unavailable".into()))?
        .snapshot())
}

fn check_single_instance(multiple: bool, processes: &[ProcessInfo]) -> Result<()> {
    if !multiple && !processes.is_empty() {
        return Err(AppError::InvalidInput(
            "Roblox is already running. Enable multi-instance or close the existing client first."
                .into(),
        ));
    }
    Ok(())
}

fn launch_unconfirmed() -> AppError {
    AppError::Network("Sentra could not confirm which Roblox client opened. Check your Roblox windows before retrying.".into())
}

fn find_started_process(
    processes: Vec<ProcessInfo>,
    pid: u32,
    executable: &str,
    started_at: u64,
) -> Option<ProcessInfo> {
    processes.into_iter().find(|process| {
        process.pid == pid
            && process.executable == executable
            && process.started_at > 0
            && process.started_at >= started_at
    })
}

fn ensure_account_available(
    account_id: &str,
    sessions: &[Session],
    processes: &[super::processes::ProcessInfo],
) -> Result<()> {
    // launch_gate is held from this fresh snapshot through session registration,
    // so a queued launch observes the previous launch's newly tracked client.
    if sessions.iter().any(|session| {
        session.account_id == account_id
            && session.process.started_at > 0
            && !session.process.executable.is_empty()
            && processes.iter().any(|process| {
                process.pid == session.process.pid
                    && process.started_at == session.process.started_at
                    && process.executable == session.process.executable
            })
    }) {
        return Err(AppError::InvalidInput(
            "This account already has a running Roblox client. Close this account's Roblox window, then start it again from Sentra.".into(),
        ));
    }
    Ok(())
}

struct StartedClient {
    pid: u32,
    owned: bool,
    #[cfg(target_os = "macos")]
    application: objc2::rc::Retained<objc2_app_kit::NSRunningApplication>,
    #[cfg(windows)]
    child: std::process::Child,
}

impl Drop for StartedClient {
    fn drop(&mut self) {
        if self.owned {
            let _ = self.cancel();
        }
    }
}

impl StartedClient {
    fn is_alive(&mut self) -> Result<bool> {
        #[cfg(target_os = "macos")]
        {
            use objc2_app_kit::NSRunningApplication;
            Ok(!self.application.isTerminated()
                && NSRunningApplication::runningApplicationWithProcessIdentifier(self.pid as i32)
                    .is_some_and(|current| current == self.application))
        }
        #[cfg(windows)]
        {
            Ok(self.child.try_wait()?.is_none())
        }
        #[cfg(not(any(target_os = "macos", windows)))]
        Ok(false)
    }

    fn cancel(&mut self) -> Result<()> {
        if !self.is_alive()? {
            return Ok(());
        }
        #[cfg(target_os = "macos")]
        if self.application.terminate() {
            return Ok(());
        }
        #[cfg(windows)]
        if self.child.kill().is_ok() {
            return Ok(());
        }
        Err(AppError::PermissionDenied(
            "The operating system refused to close the cancelled Roblox launch".into(),
        ))
    }
}

async fn start_client(
    bundle: &str,
    executable: &str,
    uri: &str,
    multiple: bool,
    existing_pids: Vec<u32>,
) -> Result<StartedClient> {
    #[cfg(target_os = "macos")]
    {
        let _ = executable;
        open_macos_client(bundle, uri, multiple, existing_pids)?
            .await
            .map_err(|_| launch_unconfirmed())?
    }
    #[cfg(windows)]
    {
        let _ = (bundle, multiple, existing_pids);
        let child = std::process::Command::new(executable)
            .arg(uri)
            .current_dir(std::path::Path::new(executable).parent().unwrap())
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()?;
        Ok(StartedClient {
            pid: child.id(),
            owned: true,
            child,
        })
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    {
        let _ = (bundle, executable, uri, multiple, existing_pids);
        Err(AppError::Unsupported(
            "Roblox launching is supported on macOS and Windows".into(),
        ))
    }
}

#[cfg(target_os = "macos")]
fn open_macos_client(
    bundle: &str,
    uri: &str,
    multiple: bool,
    existing_pids: Vec<u32>,
) -> Result<tokio::sync::oneshot::Receiver<Result<StartedClient>>> {
    use block2::RcBlock;
    use objc2::rc::{Retained, autoreleasepool};
    use objc2_app_kit::{NSRunningApplication, NSWorkspace, NSWorkspaceOpenConfiguration};
    use objc2_foundation::{NSArray, NSError, NSString, NSURL};
    use std::sync::Mutex;

    // Keep AppKit objects local to this call. The completion block runs on a
    // concurrent queue and sends only the retained, thread-safe app instance.
    autoreleasepool(|_| {
        let url = NSURL::URLWithString(&NSString::from_str(uri))
            .ok_or_else(|| AppError::InvalidInput("Invalid Roblox launch link".into()))?;
        let bundle = NSURL::fileURLWithPath(&NSString::from_str(bundle));
        let configuration = NSWorkspaceOpenConfiguration::configuration();
        configuration.setCreatesNewApplicationInstance(multiple);
        configuration.setAllowsRunningApplicationSubstitution(false);
        let (sender, receiver) = tokio::sync::oneshot::channel();
        let sender = Mutex::new(Some(sender));
        let completion =
            RcBlock::new(move |app: *mut NSRunningApplication, error: *mut NSError| {
                let result = if error.is_null() {
                    // A non-null app argument is valid for the duration of this callback.
                    unsafe { Retained::retain(app) }
                        .and_then(|application| {
                            let pid = u32::try_from(application.processIdentifier()).ok()?;
                            (pid > 0).then(|| StartedClient {
                                pid,
                                owned: !existing_pids.contains(&pid),
                                application,
                            })
                        })
                        .ok_or_else(launch_unconfirmed)
                } else {
                    // Native error details can contain the launch URL and its ticket.
                    Err(AppError::PermissionDenied(
                        "macOS could not open Roblox".into(),
                    ))
                };
                if let Ok(mut sender) = sender.lock()
                    && let Some(sender) = sender.take()
                {
                    let _ = sender.send(result);
                }
            });
        NSWorkspace::sharedWorkspace()
            .openURLs_withApplicationAtURL_configuration_completionHandler(
                &NSArray::from_retained_slice(std::slice::from_ref(&url)),
                &bundle,
                &configuration,
                Some(&completion),
            );
        Ok(receiver)
    })
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RestartReason {
    Manual,
    Recovery,
    Timed,
}

#[derive(Clone)]
pub struct RestartTask {
    pub cancellation: CancellationToken,
    pub reason: RestartReason,
}
impl RestartTask {
    pub fn cancel(&self) {
        self.cancellation.cancel();
    }

    fn require_allowed(&self, state: &AppState, store: &ConfigStore) -> Result<()> {
        store.require_unlocked()?;
        let watcher = store.read("watcherConfig")?;
        if self.reason != RestartReason::Manual
            && (watcher["enabled"].as_bool() == Some(false)
                || (self.reason == RestartReason::Recovery
                    && watcher["autoRestart"].as_bool() != Some(true))
                || (self.reason == RestartReason::Timed
                    && store.settings()["timeoutRelaunchEnabled"].as_bool() != Some(true)))
        {
            return Err(AppError::Cancelled);
        }
        if self.cancellation.is_cancelled() || state.cancellation.is_cancelled() {
            return Err(AppError::Cancelled);
        }
        Ok(())
    }
}

pub fn cancel_disallowed_restarts(state: &AppState) {
    let allowed = state.with_store(|store| {
        store.require_unlocked()?;
        let watcher = store.read("watcherConfig")?;
        Ok((
            watcher["enabled"].as_bool() != Some(false),
            watcher["autoRestart"].as_bool() == Some(true),
            store.settings()["timeoutRelaunchEnabled"].as_bool() == Some(true),
        ))
    });
    if let Ok(restarts) = state.restarts.lock() {
        for task in restarts.values() {
            let valid = allowed
                .as_ref()
                .is_ok_and(|(enabled, recover, timed)| match task.reason {
                    RestartReason::Manual => true,
                    RestartReason::Recovery => *enabled && *recover,
                    RestartReason::Timed => *enabled && *timed,
                });
            if !valid || state.cancellation.is_cancelled() {
                task.cancel();
            }
        }
    }
}

/// Keep monitor/vault guards through the OS action so a queued restart cannot
/// bypass stop/untrack, vault lock or a newly disabled automatic setting.
fn before_restart<T>(
    state: &AppState,
    previous: &Session,
    task: &RestartTask,
    action: impl FnOnce() -> Result<T>,
) -> Result<T> {
    let monitor = state
        .monitor
        .lock()
        .map_err(|_| AppError::Internal("Monitor state unavailable".into()))?;
    if !monitor
        .sessions
        .iter()
        .any(|session| is_current_restart(session, previous))
    {
        return Err(AppError::Cancelled);
    }
    state.with_store(|store| {
        task.require_allowed(state, store)?;
        action()
    })
}

fn is_current_restart(session: &Session, previous: &Session) -> bool {
    session.id == previous.id
        && session.status == SessionStatus::Restarting
        && session.process.pid == previous.process.pid
        && session.process.started_at == previous.process.started_at
        && session.process.executable == previous.process.executable
}

fn abandon_restart(state: &AppState, previous: &Session) {
    if let Ok(mut monitor) = state.monitor.lock() {
        if let Some(session) = monitor
            .sessions
            .iter_mut()
            .find(|session| is_current_restart(session, previous))
        {
            let alive = state
                .processes
                .lock()
                .is_ok_and(|mut processes| processes.verify(&session.process).is_ok());
            session.status = if alive {
                if session.facts.in_game {
                    SessionStatus::Running
                } else {
                    SessionStatus::Starting
                }
            } else {
                SessionStatus::Stopped
            };
            session.retry_at = None;
        }
        monitor.emit_events(&state.events);
        state.events.emit("sessions-changed", &monitor.sessions);
    }
}

pub async fn restart(state: Arc<AppState>, identifier: String, reason: RestartReason) {
    let previous = state.monitor.lock().ok().and_then(|monitor| {
        monitor
            .sessions
            .iter()
            .find(|session| session.id == identifier && session.status == SessionStatus::Restarting)
            .cloned()
    });
    let Some(previous) = previous else {
        return;
    };
    let task = RestartTask {
        cancellation: state.cancellation.child_token(),
        reason,
    };
    if let Ok(mut restarts) = state.restarts.lock() {
        if restarts.contains_key(&identifier) {
            return;
        }
        restarts.insert(identifier.clone(), task.clone());
    } else {
        return;
    }
    if !state.monitor.lock().is_ok_and(|monitor| {
        monitor
            .sessions
            .iter()
            .any(|session| is_current_restart(session, &previous))
    }) {
        task.cancel();
    }
    if task.cancellation.is_cancelled() {
        abandon_restart(&state, &previous);
        if let Ok(mut restarts) = state.restarts.lock() {
            restarts.remove(&identifier);
        }
        return;
    }
    let terminated = if state.paths.isolated {
        Err(AppError::Cancelled)
    } else {
        before_restart(&state, &previous, &task, || {
            let mut processes = state
                .processes
                .lock()
                .map_err(|_| AppError::Internal("Process state unavailable".into()))?;
            if processes.verify(&previous.process).is_ok() {
                processes.terminate(&previous.process)
            } else {
                Ok(())
            }
        })
    };
    if let Err(error) = terminated {
        if matches!(
            error,
            AppError::Cancelled | AppError::Locked | AppError::RecoveryRequired(_)
        ) {
            abandon_restart(&state, &previous);
        } else {
            let _ = finish_restart(&state, &previous, &task, Err(error));
        }
        if let Ok(mut restarts) = state.restarts.lock() {
            restarts.remove(&identifier);
        }
        return;
    }
    let result = match wait_for_exit(&state, &previous.process, &task.cancellation).await {
        Ok(()) => match before_restart(&state, &previous, &task, || Ok(())) {
            Ok(()) => {
                launch_cancellable(
                    state.clone(),
                    previous.request.clone(),
                    task.cancellation.clone(),
                )
                .await
            }
            Err(error) => Err(error),
        },
        Err(error) => Err(error),
    };
    if let Some(session) = finish_restart(&state, &previous, &task, result) {
        let closed = state
            .processes
            .lock()
            .map_err(|_| AppError::Internal("Process state unavailable".into()))
            .and_then(|mut processes| {
                if processes.snapshot().iter().any(|process| {
                    process.pid == session.process.pid
                        && process.started_at == session.process.started_at
                        && process.executable == session.process.executable
                }) {
                    processes.terminate(&session.process)
                } else {
                    Ok(())
                }
            });
        report_cancelled_close(&state, session, closed);
    }
    if let Ok(mut restarts) = state.restarts.lock() {
        restarts.remove(&identifier);
    }
    let _ = super::monitor::persist(&state);
}

fn report_cancelled_close(state: &AppState, mut session: Session, result: Result<()>) {
    if let Err(error) = result {
        let message = format!("Could not close the cancelled restart: {error}");
        tracing::warn!("{message}");
        session.status = SessionStatus::Failed;
        session.retry_at = None;
        session.last_error = Some(message.clone());
        if let Ok(mut monitor) = state.monitor.lock() {
            if !monitor
                .sessions
                .iter()
                .any(|current| current.id == session.id)
            {
                monitor.sessions.push(session.clone());
            }
            monitor.record("error", &session.id, &session.username, &message);
            monitor.emit_events(&state.events);
            state.events.emit("sessions-changed", &monitor.sessions);
        }
    }
}

pub(crate) async fn wait_for_exit(
    state: &AppState,
    process: &super::processes::ProcessInfo,
    cancellation: &CancellationToken,
) -> Result<()> {
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        if cancellation.is_cancelled() || state.cancellation.is_cancelled() {
            return Err(AppError::Cancelled);
        }
        let alive = state
            .processes
            .lock()
            .map_err(|_| AppError::Internal("Process state unavailable".into()))?
            .snapshot()
            .iter()
            .any(|current| {
                current.pid == process.pid
                    && current.started_at == process.started_at
                    && current.executable == process.executable
            });
        if !alive {
            return Ok(());
        }
        if Instant::now() >= deadline {
            return Err(AppError::PermissionDenied(
                "Roblox did not close within five seconds. Close it manually before trying again."
                    .into(),
            ));
        }
        tokio::select! {
            _ = cancellation.cancelled() => return Err(AppError::Cancelled),
            _ = state.cancellation.cancelled() => return Err(AppError::Cancelled),
            _ = tokio::time::sleep(Duration::from_millis(100)) => {},
        }
    }
}

fn finish_restart(
    state: &AppState,
    previous: &Session,
    task: &RestartTask,
    result: Result<Session>,
) -> Option<Session> {
    let mut close = None;
    if let Ok(mut monitor) = state.monitor.lock() {
        let accepted = monitor
            .sessions
            .iter_mut()
            .find(|session| is_current_restart(session, previous))
            .and_then(|session| {
                // Settings may have been saved after handoff but before their
                // cancellation callback runs. Commit the result under the same
                // vault guard used to recheck the settings.
                let outcome = state.with_store(|store| {
                    task.require_allowed(state, store)?;
                    set_restart_outcome(session, result.as_ref().err());
                    Ok(result.is_ok().then(|| {
                        (
                            session.restart_count.saturating_add(1),
                            session.restart_attempts,
                            session.anti_afk_enabled,
                        )
                    }))
                });
                match outcome {
                    Ok(accepted) => accepted,
                    Err(_) => {
                        set_restart_outcome(session, Some(&AppError::Cancelled));
                        None
                    }
                }
            });
        if let Ok(new_session) = result {
            if let Some((count, attempts, anti_afk_enabled)) = accepted {
                if let Some(session) = monitor
                    .sessions
                    .iter_mut()
                    .find(|session| session.id == new_session.id)
                {
                    session.restart_count = count;
                    session.restart_attempts = attempts;
                    session.anti_afk_enabled = anti_afk_enabled;
                }
            } else {
                // A late cancellation (including stop/untrack) must also retire
                // the replacement that launch_cancellable already registered.
                monitor
                    .sessions
                    .retain(|session| session.id != new_session.id);
                close = Some(new_session);
            }
        }
        monitor.emit_events(&state.events);
        state.events.emit("sessions-changed", &monitor.sessions);
    } else if let Ok(session) = result {
        close = Some(session);
    }
    close
}

fn set_restart_outcome(session: &mut Session, error: Option<&AppError>) {
    session.status = match error {
        None | Some(AppError::Cancelled) => SessionStatus::Stopped,
        Some(
            AppError::Authentication(_)
            | AppError::PermissionDenied(_)
            | AppError::Unsupported(_)
            | AppError::InvalidInput(_),
        ) => SessionStatus::Failed,
        Some(_) => SessionStatus::Crashed,
    };
    session.retry_at = None;
    session.last_error = error.map(ToString::to_string);
}

pub fn validate_target(target: &LaunchTarget) -> Result<()> {
    let valid_id = |identifier: i64| identifier > 0 && identifier <= 9_007_199_254_740_991;
    let valid = match target {
        LaunchTarget::Place {
            place_id,
            launch_data,
        } => valid_id(*place_id) && launch_data.as_ref().is_none_or(|data| data.len() <= 200),
        LaunchTarget::Server { place_id, job_id } => {
            valid_id(*place_id) && super::target::is_uuid(job_id)
        }
        LaunchTarget::PrivateLink {
            place_id,
            link_code,
        } => {
            valid_id(*place_id)
                && !link_code.is_empty()
                && link_code.len() <= 64
                && link_code.bytes().all(|byte| byte.is_ascii_digit())
        }
        LaunchTarget::PrivateAccess {
            place_id,
            access_code,
        } => valid_id(*place_id) && super::target::is_uuid(access_code),
        LaunchTarget::Universe { universe_id } => valid_id(*universe_id),
        LaunchTarget::FollowUser { user_id } => valid_id(*user_id),
        LaunchTarget::ShareLink { code, link_type } => {
            safe_code(code).is_ok()
                && [
                    "Server",
                    "ExperienceInvite",
                    "NotificationExperienceInvite",
                    "ScreenshotInvite",
                    "ExperienceDetails",
                    "ExperienceAffiliate",
                    "ExperienceEvent",
                    "Profile",
                ]
                .contains(&link_type.as_str())
        }
        LaunchTarget::ShareLinkV2 { code } => safe_code(code).is_ok(),
    };
    if valid {
        Ok(())
    } else {
        Err(AppError::InvalidInput("Invalid launch target".into()))
    }
}

fn positive_field(value: &Value, field: &str) -> Result<i64> {
    value[field]
        .as_i64()
        .filter(|identifier| *identifier > 0)
        .ok_or_else(|| AppError::InvalidInput(format!("The share link has no valid {field}")))
}

fn safe_code(code: &str) -> Result<String> {
    if !(1..=128).contains(&code.len())
        || !code
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"_-".contains(&byte))
    {
        return Err(AppError::InvalidInput(
            "The share link contains an invalid code".into(),
        ));
    }
    Ok(code.into())
}

pub fn player_uri(
    ticket: &str,
    timestamp: i64,
    tracker: i64,
    join: &Join,
    attempt: uuid::Uuid,
) -> Zeroizing<String> {
    let (request, mut parameters, origin) = match join {
        Join::Game {
            place_id,
            launch_data,
        } => {
            let mut parameters = vec![("placeId", place_id.to_string())];
            if let Some(data) = launch_data {
                parameters.push(("launchData", data.clone()));
            }
            parameters.push(("isPlayTogetherGame", "false".into()));
            ("RequestGame", parameters, "PlayButton")
        }
        Join::Job { place_id, job_id } => (
            "RequestGameJob",
            vec![
                ("placeId", place_id.to_string()),
                ("gameId", job_id.clone()),
                ("isPlayTogetherGame", "false".into()),
            ],
            "JoinInstance",
        ),
        Join::Private {
            place_id,
            link_code,
            access_code,
        } => {
            let mut parameters = vec![("placeId", place_id.to_string())];
            if let Some(code) = access_code {
                parameters.push(("accessCode", code.clone()));
            }
            if let Some(code) = link_code {
                parameters.push(("linkCode", code.clone()));
            }
            ("RequestPrivateGame", parameters, "PlayButton")
        }
        Join::Follow { user_id } => (
            "RequestFollowUser",
            vec![("userId", user_id.to_string())],
            "JoinUser",
        ),
    };
    parameters.extend([
        ("joinAttemptId", attempt.to_string()),
        ("joinAttemptOrigin", origin.into()),
    ]);
    let mut url = format!(
        "https://www.roblox.com/Game/PlaceLauncher.ashx?request={request}&browserTrackerId={tracker}"
    );
    for (name, value) in parameters {
        let _ = write!(url, "&{name}={}", encode(&value).replace("%20", "+"));
    }
    Zeroizing::new(format!(
        "roblox-player:1+launchmode:play+gameinfo:{}+launchtime:{timestamp}+placelauncherurl:{}+browsertrackerid:{tracker}+robloxLocale:en_us+gameLocale:en_us+LaunchExp:InApp",
        encode(ticket),
        encode(&url)
    ))
}

fn encode(value: &str) -> String {
    let mut output = String::with_capacity(value.len());
    for byte in value.bytes() {
        if byte.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&byte) {
            output.push(char::from(byte));
        } else {
            let _ = write!(output, "%{byte:02X}");
        }
    }
    output
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ticket_response(status: u16, ticket: Option<&str>) -> HttpResponse {
        HttpResponse {
            status,
            status_text: String::new(),
            headers: ticket
                .into_iter()
                .map(|ticket| ("rbx-authentication-ticket".into(), ticket.into()))
                .collect(),
            body: String::new(),
        }
    }

    #[tokio::test(start_paused = true)]
    async fn a_stalled_optional_assertion_does_not_block_the_launch_ticket() {
        let started = tokio::time::Instant::now();
        let ticket = request_launch_ticket(std::future::pending(), async |assertion| {
            assert_eq!(started.elapsed(), CLIENT_ASSERTION_TIMEOUT);
            assert_eq!(assertion, json!({}));
            Ok(ticket_response(200, Some("fixture")))
        })
        .await
        .unwrap();
        assert_eq!(*ticket, "fixture");
    }

    #[tokio::test(start_paused = true)]
    async fn a_stalled_ticket_exchange_fails_before_the_client_can_open() {
        let started = tokio::time::Instant::now();
        let result = request_launch_ticket(
            async { Ok(json!({"assertion": "fixture"})) },
            async |assertion| {
                assert_eq!(assertion, json!({"assertion": "fixture"}));
                std::future::pending().await
            },
        )
        .await;
        assert_eq!(started.elapsed(), LAUNCH_TICKET_TIMEOUT);
        assert!(
            matches!(result, Err(AppError::Network(message)) if message.contains("sign-in service did not respond"))
        );
    }

    #[tokio::test]
    async fn refuses_missing_tickets_and_distinguishes_outages_from_sign_in_refusals() {
        for (status, ticket, is_network) in [
            (200, None, false),
            (200, Some(""), false),
            (200, Some(" "), false),
            (200, Some("a,b"), false),
            (200, Some("one two"), false),
            (200, Some("ticket\n"), false),
            (200, Some("nonascii-β"), false),
            (302, Some("untrusted"), true),
            (401, Some("untrusted"), false),
            (403, None, false),
            (429, None, true),
            (503, None, true),
        ] {
            let result = request_launch_ticket(async { Ok(json!({})) }, async |_| {
                Ok(ticket_response(status, ticket))
            })
            .await;
            if is_network {
                assert!(matches!(result, Err(AppError::Network(_))));
            } else {
                assert!(matches!(result, Err(AppError::Authentication(_))));
            }
        }
    }

    #[tokio::test]
    async fn explicit_verification_at_the_assertion_endpoint_does_not_request_a_ticket() {
        assert!(matches!(
            request_launch_ticket(
                async {
                    Err(AppError::Authentication(
                        "Explicit verification required".into(),
                    ))
                },
                async |_| panic!(
                    "must not continue past Roblox's explicit verification requirement"
                ),
            )
            .await,
            Err(AppError::Authentication(_))
        ));
    }

    #[cfg(target_os = "macos")]
    #[tokio::test]
    #[ignore = "Requires a signed, disposable Sentra Launch Fixture.app; never opens Roblox"]
    async fn macos_handoff_delivers_the_exact_mock_uri_to_the_signed_fixture() {
        use objc2_foundation::{NSBundle, NSString};

        const FIXTURE_ID: &str = "local.sentra.launch-fixture.cPfXrwqI";
        const FIXTURE_URI: &str = "sentra-launch-fixture:1+launchmode:play+gameinfo:SYNTHETIC%2BVALUE+placelauncherurl:https%3A%2F%2Fexample.invalid%2F%3Frequest%3Dfixture";
        let bundle = std::path::PathBuf::from(std::env::var_os("SENTRA_LAUNCH_FIXTURE").unwrap())
            .canonicalize()
            .unwrap();
        assert_eq!(bundle.file_name().unwrap(), "Sentra Launch Fixture.app");
        let executable = bundle.join("Contents/MacOS/launch-fixture");
        let receipt = bundle.parent().unwrap().join("fixture-received.txt");
        assert!(executable.is_file() && !receipt.exists());
        let ns_bundle =
            NSBundle::bundleWithPath(&NSString::from_str(bundle.to_str().unwrap())).unwrap();
        assert_eq!(
            ns_bundle.bundleIdentifier().unwrap().to_string(),
            FIXTURE_ID
        );

        let mut client = tokio::time::timeout(
            Duration::from_secs(8),
            start_client(
                bundle.to_str().unwrap(),
                executable.to_str().unwrap(),
                FIXTURE_URI,
                true,
                Vec::new(),
            ),
        )
        .await
        .expect("fixture handoff timed out")
        .expect("fixture handoff failed");
        assert!(client.owned && client.is_alive().unwrap());
        assert_eq!(
            client.application.bundleIdentifier().unwrap().to_string(),
            FIXTURE_ID
        );
        let delivered = tokio::time::timeout(Duration::from_secs(3), async {
            loop {
                match std::fs::read_to_string(&receipt) {
                    Ok(uri) => return uri,
                    Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                        tokio::time::sleep(Duration::from_millis(20)).await;
                    }
                    Err(error) => panic!("could not read fixture receipt: {error}"),
                }
            }
        })
        .await
        .expect("fixture did not receive the URI");
        assert_eq!(delivered, FIXTURE_URI);
        assert!(client.is_alive().unwrap());
        client.cancel().unwrap();
    }

    #[test]
    fn browser_launch_rechecks_the_window_vault_cookie_and_account_identity() {
        use std::sync::atomic::{AtomicBool, Ordering};

        let (_directory, state) = restart_state();
        state.initialize();
        let window_changed = AtomicBool::new(false);
        let binding = BrowserLaunchBinding {
            user_id: 42,
            cookie: Zeroizing::new("verified".into()),
            recheck_window: &|| {
                if window_changed.load(Ordering::Relaxed) {
                    Err(AppError::Cancelled)
                } else {
                    Ok(())
                }
            },
        };
        let save = |id: u64, cookie| {
            state
                .with_store(|store| {
                    store.save_accounts(vec![
                        json!({"id":"fixture","userId":id.to_string(),"cookie":cookie}),
                    ])
                })
                .unwrap()
        };
        save(42, "verified");
        assert_eq!(
            *launch_cookie(&state, "fixture", Some(&binding)).unwrap(),
            "verified"
        );
        window_changed.store(true, Ordering::Relaxed);
        assert!(matches!(
            launch_cookie(&state, "fixture", Some(&binding)),
            Err(AppError::Cancelled)
        ));
        window_changed.store(false, Ordering::Relaxed);
        save(42, "rotated");
        assert!(matches!(
            launch_cookie(&state, "fixture", Some(&binding)),
            Err(AppError::Authentication(_))
        ));
        save(43, "verified");
        assert!(matches!(
            launch_cookie(&state, "fixture", Some(&binding)),
            Err(AppError::Authentication(_))
        ));
    }

    #[test]
    fn the_same_account_cannot_launch_again_while_its_tracked_process_is_alive() {
        use super::super::monitor::tests::session_fixture;
        for status in [
            SessionStatus::Starting,
            SessionStatus::Running,
            SessionStatus::Disconnected,
            SessionStatus::Restarting,
            SessionStatus::Failed,
            SessionStatus::Stopped,
            SessionStatus::Left,
            SessionStatus::Crashed,
        ] {
            let mut session = session_fixture("fixture");
            session.status = status;
            let processes = vec![session.process.clone()];
            assert!(matches!(
                ensure_account_available("account", &[session], &processes),
                Err(AppError::InvalidInput(_))
            ));
        }
    }

    #[test]
    fn stale_or_unverifiable_process_identities_do_not_block_launching() {
        use super::super::monitor::tests::session_fixture;
        let session = session_fixture("fixture");
        assert!(ensure_account_available("account", std::slice::from_ref(&session), &[]).is_ok());
        for changed in ["pid", "started", "executable"] {
            let mut process = session.process.clone();
            match changed {
                "pid" => process.pid += 1,
                "started" => process.started_at += 1,
                "executable" => process.executable = "/other/RobloxPlayer".into(),
                _ => unreachable!(),
            }
            assert!(
                ensure_account_available("account", std::slice::from_ref(&session), &[process])
                    .is_ok()
            );
        }
        let mut unknown = session.clone();
        unknown.process.started_at = 0;
        assert!(
            ensure_account_available(
                "account",
                std::slice::from_ref(&unknown),
                std::slice::from_ref(&unknown.process)
            )
            .is_ok()
        );
        let mut unknown = session;
        unknown.process.executable.clear();
        assert!(
            ensure_account_available(
                "account",
                std::slice::from_ref(&unknown),
                std::slice::from_ref(&unknown.process)
            )
            .is_ok()
        );
    }

    #[test]
    fn other_accounts_and_restarts_after_the_previous_client_exits_remain_available() {
        use super::super::monitor::tests::session_fixture;
        let mut session = session_fixture("fixture");
        session.status = SessionStatus::Restarting;
        assert!(
            ensure_account_available(
                "other-account",
                std::slice::from_ref(&session),
                std::slice::from_ref(&session.process)
            )
            .is_ok()
        );
        assert!(ensure_account_available("account", &[session], &[]).is_ok());
    }

    fn restart_state() -> (tempfile::TempDir, Arc<AppState>) {
        let directory = tempfile::tempdir().unwrap();
        let state = AppState::new(super::super::paths::AppPaths {
            data: directory.path().into(),
            roblox_logs: directory.path().join("logs"),
            legacy_configs: vec![],
            isolated: true,
        })
        .unwrap();
        (directory, state)
    }

    #[tokio::test]
    async fn cancelled_restarts_never_wait_for_or_launch_another_client() {
        let (_directory, state) = restart_state();
        let cancellation = CancellationToken::new();
        cancellation.cancel();
        let process = super::super::monitor::tests::session_fixture("fixture").process;
        assert!(matches!(
            wait_for_exit(&state, &process, &cancellation).await,
            Err(AppError::Cancelled)
        ));
    }

    #[test]
    fn queued_restarts_recheck_settings_vault_stop_and_identity_before_any_os_action() {
        for change in [
            "disabled",
            "timeout",
            "recovery",
            "locked",
            "stopped",
            "untracked",
            "identity",
            "cancelled",
            "shutdown",
        ] {
            let (_directory, state) = restart_state();
            state.initialize();
            state
                .with_store(|store| {
                    store.write("watcherConfig", json!({"enabled":true,"autoRestart":true}))?;
                    store.write("settings", json!({"timeoutRelaunchEnabled":true}))
                })
                .unwrap();
            let mut previous = super::super::monitor::tests::session_fixture("previous");
            previous.status = SessionStatus::Restarting;
            state
                .monitor
                .lock()
                .unwrap()
                .sessions
                .push(previous.clone());
            let cancellation = CancellationToken::new();
            let reason = if change == "recovery" {
                RestartReason::Recovery
            } else {
                RestartReason::Timed
            };
            match change {
                "disabled" => {
                    state
                        .with_store(|store| store.write("watcherConfig", json!({"enabled":false})))
                        .unwrap();
                }
                "timeout" => {
                    state
                        .with_store(|store| {
                            store.write("settings", json!({"timeoutRelaunchEnabled":false}))
                        })
                        .unwrap();
                }
                "recovery" => {
                    state
                        .with_store(|store| {
                            store.write("watcherConfig", json!({"autoRestart":false}))
                        })
                        .unwrap();
                }
                "locked" => {
                    state
                        .with_store(|store| {
                            store.lock();
                            Ok(())
                        })
                        .unwrap();
                }
                "stopped" => {
                    state.monitor.lock().unwrap().sessions[0].status = SessionStatus::Stopped;
                }
                "untracked" => {
                    state.monitor.lock().unwrap().sessions.clear();
                }
                "identity" => {
                    state.monitor.lock().unwrap().sessions[0].process.started_at += 1;
                }
                "cancelled" => cancellation.cancel(),
                "shutdown" => state.cancellation.cancel(),
                _ => unreachable!(),
            }
            let mut acted = false;
            assert!(
                before_restart(
                    &state,
                    &previous,
                    &RestartTask {
                        reason,
                        cancellation
                    },
                    || {
                        acted = true;
                        Ok(())
                    }
                )
                .is_err(),
                "accepted {change}"
            );
            assert!(!acted, "acted after {change}");
        }
    }

    #[test]
    fn changing_automatic_settings_cancels_active_automatic_restarts_but_not_manual_ones() {
        let (_directory, state) = restart_state();
        state.initialize();
        state
            .with_store(|store| store.write("watcherConfig", json!({"enabled":false})))
            .unwrap();
        let automatic = CancellationToken::new();
        let manual = CancellationToken::new();
        state.restarts.lock().unwrap().insert(
            "automatic".into(),
            RestartTask {
                cancellation: automatic.clone(),
                reason: RestartReason::Timed,
            },
        );
        state.restarts.lock().unwrap().insert(
            "manual".into(),
            RestartTask {
                cancellation: manual.clone(),
                reason: RestartReason::Manual,
            },
        );
        cancel_disallowed_restarts(&state);
        assert!(automatic.is_cancelled());
        assert!(!manual.is_cancelled());
        state
            .with_store(|store| {
                store.lock();
                Ok(())
            })
            .unwrap();
        cancel_disallowed_restarts(&state);
        assert!(manual.is_cancelled());
    }

    #[test]
    fn stopping_or_untracking_during_launch_also_closes_the_replacement() {
        use super::super::monitor::tests::session_fixture;
        for untracked in [false, true] {
            let (_directory, state) = restart_state();
            let mut previous = session_fixture("previous");
            let original = previous.clone();
            previous.status = SessionStatus::Stopped;
            let replacement = session_fixture("replacement");
            {
                let mut monitor = state.monitor.lock().unwrap();
                if !untracked {
                    monitor.sessions.push(previous);
                }
                monitor.sessions.push(replacement.clone());
            }
            let task = RestartTask {
                cancellation: CancellationToken::new(),
                reason: RestartReason::Manual,
            };
            let close = finish_restart(&state, &original, &task, Ok(replacement)).unwrap();
            assert_eq!(close.process.pid, 42);
            let monitor = state.monitor.lock().unwrap();
            assert!(
                !monitor
                    .sessions
                    .iter()
                    .any(|session| session.id == "replacement")
            );
            assert!(
                monitor
                    .sessions
                    .iter()
                    .all(|session| session.status == SessionStatus::Stopped)
            );
        }
    }

    #[test]
    fn disabling_auto_restart_after_handoff_retires_the_new_client() {
        use super::super::monitor::tests::session_fixture;
        for (disable_setting, cancel_task) in [(true, true), (true, false), (false, true)] {
            let (_directory, state) = restart_state();
            state.initialize();
            let mut previous = session_fixture("previous");
            previous.status = SessionStatus::Restarting;
            let replacement = session_fixture("replacement");
            state.monitor.lock().unwrap().sessions = vec![previous.clone(), replacement.clone()];
            let task = RestartTask {
                cancellation: CancellationToken::new(),
                reason: RestartReason::Recovery,
            };
            state
                .restarts
                .lock()
                .unwrap()
                .insert(previous.id.clone(), task.clone());
            state
                .with_store(|store| {
                    store.write("watcherConfig", json!({"autoRestart": !disable_setting}))
                })
                .unwrap();
            if cancel_task {
                if disable_setting {
                    cancel_disallowed_restarts(&state);
                } else {
                    task.cancel();
                }
            }
            assert_eq!(task.cancellation.is_cancelled(), cancel_task);
            let close = finish_restart(&state, &previous, &task, Ok(replacement)).unwrap();
            assert_eq!(close.id, "replacement");
            let monitor = state.monitor.lock().unwrap();
            assert_eq!(monitor.sessions.len(), 1);
            assert_eq!(monitor.sessions[0].status, SessionStatus::Stopped);
            assert_eq!(monitor.sessions[0].restart_count, 0);
        }
    }

    #[test]
    fn a_completed_restart_preserves_attempts_and_per_client_anti_afk_pause() {
        use super::super::monitor::tests::session_fixture;
        let (_directory, state) = restart_state();
        state.initialize();
        let mut previous = session_fixture("previous");
        previous.status = SessionStatus::Restarting;
        previous.restart_count = 4;
        previous.restart_attempts = 2;
        previous.anti_afk_enabled = false;
        let replacement = session_fixture("replacement");
        state.monitor.lock().unwrap().sessions = vec![previous.clone(), replacement.clone()];
        let task = RestartTask {
            cancellation: CancellationToken::new(),
            reason: RestartReason::Manual,
        };
        assert!(finish_restart(&state, &previous, &task, Ok(replacement)).is_none());
        let monitor = state.monitor.lock().unwrap();
        assert_eq!(monitor.sessions[0].status, SessionStatus::Stopped);
        assert_eq!(monitor.sessions[1].restart_attempts, 2);
        assert_eq!(monitor.sessions[1].restart_count, 5);
        assert!(!monitor.sessions[1].anti_afk_enabled);
    }

    #[test]
    fn an_os_refusal_to_close_a_cancelled_restart_stays_visible_without_auto_retry() {
        use super::super::monitor::tests::session_fixture;
        let (_directory, state) = restart_state();
        report_cancelled_close(
            &state,
            session_fixture("cancelled"),
            Err(AppError::PermissionDenied("OS refused termination".into())),
        );
        let monitor = state.monitor.lock().unwrap();
        assert_eq!(monitor.sessions.len(), 1);
        assert_eq!(monitor.sessions[0].id, "cancelled");
        assert_eq!(monitor.sessions[0].status, SessionStatus::Failed);
        assert_eq!(monitor.sessions[0].retry_at, None);
        assert!(
            monitor.sessions[0]
                .last_error
                .as_deref()
                .unwrap()
                .contains("OS refused termination")
        );
    }

    #[test]
    fn restart_failures_retry_outages_but_stop_on_authentication_errors_or_cancellation() {
        use super::super::monitor::tests::session_fixture;
        for (error, expected) in [
            (AppError::Network("Offline".into()), SessionStatus::Crashed),
            (
                AppError::Authentication("Sign in again".into()),
                SessionStatus::Failed,
            ),
            (
                AppError::PermissionDenied("Cannot close client".into()),
                SessionStatus::Failed,
            ),
            (AppError::Cancelled, SessionStatus::Stopped),
        ] {
            let (_directory, state) = restart_state();
            state.initialize();
            let mut previous = session_fixture("previous");
            previous.status = SessionStatus::Restarting;
            previous.restart_count = 4;
            previous.restart_attempts = 1;
            state
                .monitor
                .lock()
                .unwrap()
                .sessions
                .push(previous.clone());
            let task = RestartTask {
                cancellation: CancellationToken::new(),
                reason: RestartReason::Manual,
            };
            assert!(finish_restart(&state, &previous, &task, Err(error)).is_none());
            assert_eq!(state.monitor.lock().unwrap().sessions[0].status, expected);
            assert_eq!(state.monitor.lock().unwrap().sessions[0].restart_count, 4);
        }
    }

    #[test]
    fn launch_uri_encodes_tickets_and_nested_data_without_shell_syntax() {
        let join = Join::Game {
            place_id: 1,
            launch_data: Some("a b+c&d=e/é".into()),
        };
        let uri = player_uri("a+b c", 10, 123, &join, uuid::Uuid::nil());
        assert!(uri.contains("gameinfo:a%2Bb%20c+launchtime:10"));
        assert!(uri.contains("launchData%3Da%2Bb%252Bc%2526d%253De%252F%25C3%25A9"));
        assert!(!uri.contains(' '));
    }

    #[test]
    fn validates_targets_even_when_callers_skip_the_parser() {
        assert!(
            validate_target(&LaunchTarget::Place {
                place_id: -1,
                launch_data: None
            })
            .is_err()
        );
        assert!(
            validate_target(&LaunchTarget::Server {
                place_id: 1,
                job_id: "&injected=1".into()
            })
            .is_err()
        );
        assert!(
            validate_target(&LaunchTarget::PrivateLink {
                place_id: 1,
                link_code: "123456".into()
            })
            .is_ok()
        );
    }
}
