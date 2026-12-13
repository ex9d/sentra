use crate::error::{AppError, Result};
use base64::{Engine, engine::general_purpose::STANDARD};
use reqwest::{Client, Method, StatusCode};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, VecDeque};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::sync::Semaphore;
use url::Url;
use zeroize::Zeroizing;

const MAX_RESPONSE_BYTES: usize = 64 * 1024 * 1024;
const MAX_AUTH_JSON_BYTES: usize = 64 * 1024;
const TICKET_HEADER: &str = "rbx-authentication-ticket";
const PUBLIC_HOSTS: &[&str] = &[
    "api.rolimons.com",
    "www.rolimons.com",
    "rolimons.com",
    "clientsettingscdn.roblox.com",
    "setup.rbxcdn.com",
    "setup-ak.rbxcdn.com",
    "ipwho.is",
    "ipapi.co",
];
const ALLOWED_HEADERS: &[&str] = &[
    "accept",
    "content-type",
    "x-csrf-token",
    "origin",
    "referer",
    "roblox-challenge-id",
    "roblox-challenge-type",
    "roblox-challenge-metadata",
    "rblx-challenge-id",
    "rblx-challenge-type",
    "rblx-challenge-metadata",
    "rbx-authentication-negotiation",
    "roblox-machine-id",
];

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HttpRequest {
    pub url: String,
    #[serde(default = "default_method")]
    pub method: String,
    #[serde(default)]
    pub headers: BTreeMap<String, String>,
    pub body: Option<String>,
    pub credential: Option<String>,
    #[serde(default)]
    pub binary: bool,
    #[serde(default)]
    pub csrf: bool,
}

fn default_method() -> String {
    "GET".into()
}

impl HttpRequest {
    pub fn get(url: impl Into<String>) -> Self {
        Self {
            url: url.into(),
            method: default_method(),
            headers: BTreeMap::new(),
            body: None,
            credential: None,
            binary: false,
            csrf: false,
        }
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpResponse {
    pub status: u16,
    pub status_text: String,
    pub headers: BTreeMap<String, String>,
    pub body: String,
}

impl HttpResponse {
    pub fn json(&self) -> Result<serde_json::Value> {
        if self.status == 401 {
            return Err(AppError::Authentication(
                "Roblox rejected the saved sign-in. Sign in to this account again.".into(),
            ));
        }
        if !(200..300).contains(&self.status) {
            return Err(AppError::Network(format!(
                "Roblox returned HTTP {}",
                self.status
            )));
        }
        serde_json::from_str(&self.body)
            .map_err(|_| AppError::Network("The service returned an invalid JSON response".into()))
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkEntry {
    pub timestamp: i64,
    pub host: String,
    pub method: String,
    pub status: u16,
    pub duration_ms: u128,
}

#[derive(Clone)]
pub struct HttpClient {
    client: Client,
    permits: Arc<Semaphore>,
    launch_permit: Arc<Semaphore>,
    #[cfg(feature = "desktop")]
    browser_permits: Arc<Semaphore>,
    cooldowns: Arc<Mutex<HashMap<String, Instant>>>,
    entries: Arc<Mutex<VecDeque<NetworkEntry>>>,
    pub capture: Arc<Mutex<super::network_log::NetworkLog>>,
    user_agent_settings: Arc<Mutex<serde_json::Value>>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum RequestMode {
    Standard {
        internal: bool,
    },
    LaunchAssertion,
    LaunchTicket,
    #[cfg(feature = "desktop")]
    BrowserIdentity,
}

impl HttpClient {
    pub fn new() -> Result<Self> {
        let client = Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(30))
            .user_agent("Mozilla/5.0 Sentra/2.0 Roblox Desktop Manager")
            .build()
            .map_err(|_| AppError::Network("Could not initialize native networking".into()))?;
        Ok(Self {
            client,
            permits: Arc::new(Semaphore::new(8)),
            // Background downloads and refreshes must not hold up the user's
            // Play request (or consume its entire 15-second ticket deadline).
            launch_permit: Arc::new(Semaphore::new(1)),
            #[cfg(feature = "desktop")]
            browser_permits: Arc::new(Semaphore::new(2)),
            cooldowns: Arc::new(Mutex::new(HashMap::new())),
            entries: Arc::new(Mutex::new(VecDeque::new())),
            capture: Arc::new(Mutex::new(super::network_log::NetworkLog::default())),
            user_agent_settings: Arc::new(Mutex::new(serde_json::json!({}))),
        })
    }

    pub fn configure_user_agent(&self, settings: serde_json::Value) -> Result<()> {
        *self
            .user_agent_settings
            .lock()
            .map_err(|_| AppError::Internal("Network preferences are unavailable".into()))? =
            serde_json::json!({"userAgentSettings":settings["userAgentSettings"]});
        Ok(())
    }

    pub fn entries(&self) -> Vec<NetworkEntry> {
        self.entries
            .lock()
            .map(|entries| entries.iter().cloned().collect())
            .unwrap_or_default()
    }

    pub async fn execute(
        &self,
        request: HttpRequest,
        cookie: Option<Zeroizing<String>>,
        internal: bool,
    ) -> Result<HttpResponse> {
        self.execute_in_mode(request, cookie, RequestMode::Standard { internal })
            .await
    }

    pub(crate) async fn launch_assertion(
        &self,
        cookie: Zeroizing<String>,
    ) -> Result<serde_json::Value> {
        let response = self
            .execute_in_mode(
                HttpRequest::get("https://auth.roblox.com/v1/client-assertion/"),
                Some(cookie),
                RequestMode::LaunchAssertion,
            )
            .await?;
        // A missing or unavailable assertion is optional; an explicit Roblox
        // challenge is not. Only the transport emits Authentication here.
        response.json().map_err(|_| {
            AppError::Network("Roblox did not return an optional client assertion".into())
        })
    }

    pub(crate) async fn launch_ticket(
        &self,
        assertion: serde_json::Value,
        cookie: Zeroizing<String>,
    ) -> Result<HttpResponse> {
        let mut request = HttpRequest::get("https://auth.roblox.com/v1/authentication-ticket");
        request.method = "POST".into();
        request.csrf = true;
        request.body = Some(assertion.to_string());
        request.headers.extend([
            ("content-type".into(), "application/json".into()),
            ("origin".into(), "https://www.roblox.com".into()),
            ("referer".into(), "https://www.roblox.com/".into()),
        ]);
        self.execute_in_mode(request, Some(cookie), RequestMode::LaunchTicket)
            .await
    }

    #[cfg(feature = "desktop")]
    pub(crate) async fn browser_identity(&self, cookie: Zeroizing<String>) -> Result<HttpResponse> {
        self.execute_in_mode(
            HttpRequest::get(super::browser::ACCOUNT_IDENTITY_URL),
            Some(cookie),
            RequestMode::BrowserIdentity,
        )
        .await
    }

    async fn execute_in_mode(
        &self,
        request: HttpRequest,
        cookie: Option<Zeroizing<String>>,
        mode: RequestMode,
    ) -> Result<HttpResponse> {
        let url = validate_request(&request)?;
        if cookie.is_some() && !is_roblox_host(url.host_str().unwrap_or_default()) {
            return Err(AppError::PermissionDenied(
                "Credentials may only be sent to Roblox".into(),
            ));
        }
        self.execute_at(url, request, cookie, mode).await
    }

    // Only used with an allowlisted URL, except for loopback transport tests.
    async fn execute_at(
        &self,
        mut url: Url,
        request: HttpRequest,
        cookie: Option<Zeroizing<String>>,
        mode: RequestMode,
    ) -> Result<HttpResponse> {
        let permits = match mode {
            RequestMode::Standard { .. } => &self.permits,
            RequestMode::LaunchAssertion | RequestMode::LaunchTicket => &self.launch_permit,
            #[cfg(feature = "desktop")]
            RequestMode::BrowserIdentity => &self.browser_permits,
        };
        let _permit = permits.acquire().await.map_err(|_| AppError::Cancelled)?;
        let origin = url.origin();
        let method = Method::from_bytes(request.method.to_uppercase().as_bytes())
            .map_err(|_| AppError::InvalidInput("Invalid HTTP method".into()))?;
        let host = url.host_str().unwrap_or_default().to_owned();
        let standard = matches!(mode, RequestMode::Standard { .. });
        let internal = matches!(mode, RequestMode::Standard { internal: true });
        let cooldown = self
            .cooldowns
            .lock()
            .map_err(|_| AppError::Internal("Network state is unavailable".into()))?
            .get(&host)
            .copied();
        if let Some(until) = cooldown
            && until > Instant::now()
        {
            return Err(AppError::Network(format!(
                "This service is rate limited. Try again in {} seconds.",
                until.saturating_duration_since(Instant::now()).as_secs() + 1
            )));
        }
        let started = Instant::now();
        let mut csrf_token: Option<String> = None;
        let mut csrf_retried = false;
        for _redirect in 0..6 {
            let credentials_allowed = url.origin() == origin;
            if !credentials_allowed && method != Method::GET && method != Method::HEAD {
                return Err(AppError::PermissionDenied(
                    "Cross-origin mutation redirects are blocked".into(),
                ));
            }
            let mut outgoing = self.client.request(method.clone(), url.clone());
            let agent = {
                let settings = self.user_agent_settings.lock().map_err(|_| {
                    AppError::Internal("Network preferences are unavailable".into())
                })?;
                super::user_agent::snapshot(&settings, chrono::Utc::now().timestamp_millis())
            };
            outgoing = outgoing.header(
                reqwest::header::USER_AGENT,
                agent["currentUserAgent"]
                    .as_str()
                    .unwrap_or(super::user_agent::USER_AGENTS[0]),
            );
            for (name, value) in &request.headers {
                if credentials_allowed
                    || matches!(
                        name.to_ascii_lowercase().as_str(),
                        "accept" | "content-type"
                    )
                {
                    outgoing = outgoing.header(name, value);
                }
            }
            if credentials_allowed {
                if let Some(cookie) = &cookie {
                    outgoing = outgoing.header("Cookie", format!(".ROBLOSECURITY={}", **cookie));
                }
                if let Some(token) = &csrf_token {
                    outgoing = outgoing.header("x-csrf-token", token);
                }
            }
            if let Some(body) = &request.body {
                outgoing = outgoing.body(body.clone());
            }
            let mut response = outgoing.send().await.map_err(|error| {
                if error.is_timeout() {
                    AppError::Network("Request timed out".into())
                } else {
                    AppError::Network(
                        "Network request failed. Check the connection and try again.".into(),
                    )
                }
            })?;
            if response.status().is_redirection() && standard {
                let location = response
                    .headers()
                    .get("location")
                    .and_then(|value| value.to_str().ok())
                    .ok_or_else(|| AppError::Network("Redirect has no destination".into()))?;
                url = validate_url(
                    url.join(location)
                        .map_err(|_| AppError::Network("Invalid redirect URL".into()))?
                        .as_str(),
                )?;
                continue;
            }
            let status = response.status();
            if status == StatusCode::TOO_MANY_REQUESTS {
                let seconds = response
                    .headers()
                    .get("retry-after")
                    .and_then(|value| value.to_str().ok())
                    .and_then(|value| value.parse::<u64>().ok())
                    .unwrap_or(5)
                    .clamp(1, 120);
                self.cooldowns
                    .lock()
                    .map_err(|_| AppError::Internal("Network state is unavailable".into()))?
                    .insert(host.clone(), Instant::now() + Duration::from_secs(seconds));
            }
            // A CSRF token alone can be a normal negotiation. A challenge
            // header is an explicit verification requirement, even with 2xx.
            if !standard && has_auth_challenge(response.headers()) {
                return Err(AppError::Authentication(
                    "Roblox requires additional verification. Sign in through Add Account, then try again.".into(),
                ));
            }
            if request.csrf
                && !csrf_retried
                && credentials_allowed
                && status == StatusCode::FORBIDDEN
                && let Some(token) = response
                    .headers()
                    .get("x-csrf-token")
                    .and_then(|value| value.to_str().ok())
                    .filter(|token| standard || !token.is_empty())
            {
                csrf_token = Some(token.to_owned());
                csrf_retried = true;
                continue;
            }
            let mut headers = if mode == RequestMode::LaunchTicket {
                // A ticket is only meaningful on a successful response from
                // the fixed endpoint. Do not retain other secret headers.
                let mut tickets = response.headers().get_all(TICKET_HEADER).iter();
                let mut headers = BTreeMap::new();
                if status.is_success()
                    && let Some(ticket) = tickets.next().and_then(|ticket| ticket.to_str().ok())
                    && tickets.next().is_none()
                {
                    headers.insert(TICKET_HEADER.into(), ticket.into());
                }
                headers
            } else {
                forwarded_headers(
                    response.headers(),
                    internal,
                    credentials_allowed,
                    csrf_token.as_deref(),
                )
            };
            if internal
                && credentials_allowed
                && let Some(cookie) = response
                    .headers()
                    .get_all("set-cookie")
                    .iter()
                    .filter_map(|value| value.to_str().ok())
                    .find_map(security_cookie)
            {
                headers.insert("set-cookie".into(), format!(".ROBLOSECURITY={cookie}"));
            }
            // Roblox returns the launch ticket in the headers. A stalled or
            // broken body must not delay a freshly issued, short-lived ticket.
            let body = if standard || (status.is_success() && mode != RequestMode::LaunchTicket) {
                read_body(
                    &mut response,
                    if standard {
                        MAX_RESPONSE_BYTES
                    } else {
                        MAX_AUTH_JSON_BYTES
                    },
                )
                .await?
            } else {
                Vec::new()
            };
            let result = HttpResponse {
                status: status.as_u16(),
                status_text: status.canonical_reason().unwrap_or_default().into(),
                headers,
                body: if request.binary {
                    STANDARD.encode(body)
                } else {
                    String::from_utf8(body)
                        .map_err(|_| AppError::Network("The response was not valid UTF-8".into()))?
                },
            };
            if let Ok(mut entries) = self.entries.lock() {
                if entries.len() == 200 {
                    entries.pop_front();
                }
                let entry = NetworkEntry {
                    timestamp: chrono::Utc::now().timestamp_millis(),
                    host,
                    method: method.to_string(),
                    status: status.as_u16(),
                    duration_ms: started.elapsed().as_millis(),
                };
                if let Ok(mut capture) = self.capture.lock() {
                    capture.record(entry.clone());
                }
                entries.push_back(entry);
            }
            return Ok(result);
        }
        Err(AppError::Network("Too many redirects".into()))
    }
}

async fn read_body(response: &mut reqwest::Response, limit: usize) -> Result<Vec<u8>> {
    let too_large = || AppError::Network("Response exceeds the download limit".into());
    if response
        .content_length()
        .is_some_and(|length| length > limit as u64)
    {
        return Err(too_large());
    }
    let mut body = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| AppError::Network("Response download was interrupted".into()))?
    {
        if body.len() + chunk.len() > limit {
            return Err(too_large());
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

pub(crate) fn is_challenge_header(name: &str) -> bool {
    matches!(
        name,
        "roblox-challenge-id"
            | "roblox-challenge-type"
            | "roblox-challenge-metadata"
            | "rblx-challenge-id"
            | "rblx-challenge-type"
            | "rblx-challenge-metadata"
    )
}

fn has_auth_challenge(headers: &reqwest::header::HeaderMap) -> bool {
    headers
        .keys()
        .any(|name| is_challenge_header(name.as_str()))
}

fn forwarded_headers(
    response: &reqwest::header::HeaderMap,
    internal: bool,
    credentials_allowed: bool,
    negotiated_csrf: Option<&str>,
) -> BTreeMap<String, String> {
    let mut headers: BTreeMap<String, String> = response
        .iter()
        .filter_map(|(name, value)| {
            let name = name.as_str();
            if matches!(name, "content-type" | "x-csrf-token" | "retry-after")
                || is_challenge_header(name)
                || (internal && credentials_allowed && name == TICKET_HEADER)
            {
                value
                    .to_str()
                    .ok()
                    .map(|value| (name.to_owned(), value.to_owned()))
            } else {
                None
            }
        })
        .collect();
    // A successful retry need not repeat the token required by settings/challenge flows.
    if credentials_allowed && let Some(token) = negotiated_csrf {
        headers
            .entry("x-csrf-token".into())
            .or_insert_with(|| token.to_owned());
    }
    headers
}

pub fn security_cookie(header: &str) -> Option<&str> {
    header
        .split(';')
        .next()?
        .trim()
        .strip_prefix(".ROBLOSECURITY=")
        .filter(|value| {
            !value.is_empty() && value.len() <= 32_768 && !value.contains(['\r', '\n', '\0'])
        })
}

pub fn is_roblox_host(host: &str) -> bool {
    host == "roblox.com" || host.ends_with(".roblox.com")
}

pub fn validate_url(raw: &str) -> Result<Url> {
    if raw.len() > 16_384 {
        return Err(AppError::InvalidInput("URL is too long".into()));
    }
    let url = Url::parse(raw).map_err(|_| AppError::InvalidInput("Invalid URL".into()))?;
    let host = url.host_str().unwrap_or_default();
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some_and(|port| port != 443)
        || !(is_roblox_host(host) || host.ends_with(".rbxcdn.com") || PUBLIC_HOSTS.contains(&host))
    {
        return Err(AppError::PermissionDenied(
            "The URL is outside Sentra's permitted services".into(),
        ));
    }
    Ok(url)
}

fn validate_request(request: &HttpRequest) -> Result<Url> {
    let url = validate_url(&request.url)?;
    if !["GET", "HEAD", "POST", "PATCH", "DELETE", "PUT"]
        .contains(&request.method.to_uppercase().as_str())
    {
        return Err(AppError::InvalidInput(
            "HTTP method is not permitted".into(),
        ));
    }
    if !is_roblox_host(url.host_str().unwrap_or_default())
        && !["GET", "HEAD"].contains(&request.method.to_uppercase().as_str())
    {
        return Err(AppError::PermissionDenied(
            "Third-party requests are read-only".into(),
        ));
    }
    if request.headers.len() > 20
        || request
            .body
            .as_ref()
            .is_some_and(|body| body.len() > 4 * 1024 * 1024)
    {
        return Err(AppError::InvalidInput("Request is too large".into()));
    }
    for (name, value) in &request.headers {
        if !ALLOWED_HEADERS.contains(&name.to_ascii_lowercase().as_str())
            || value.len() > 16_384
            || value.contains(['\r', '\n', '\0'])
        {
            return Err(AppError::PermissionDenied(
                "The request contains an invalid or unapproved header".into(),
            ));
        }
    }
    Ok(url)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::{TcpListener, TcpStream};

    async fn fixture() -> (HttpClient, TcpListener, Url) {
        let mut client = HttpClient::new().unwrap();
        client.client = Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = Url::parse(&format!(
            "http://{}/v1/authentication-ticket",
            listener.local_addr().unwrap()
        ))
        .unwrap();
        (client, listener, url)
    }

    async fn fixture_request(listener: &TcpListener) -> (TcpStream, String) {
        let (mut stream, _) = listener.accept().await.unwrap();
        let mut raw = Vec::new();
        while !raw.ends_with(b"\r\n\r\n") {
            assert!(raw.len() < 8192);
            raw.push(stream.read_u8().await.unwrap());
        }
        let head = String::from_utf8(raw).unwrap().to_ascii_lowercase();
        let length = head
            .lines()
            .find_map(|line| line.strip_prefix("content-length:"))
            .and_then(|value| value.trim().parse::<usize>().ok())
            .unwrap_or(0);
        assert!(length <= 65_536, "fixture request body is bounded");
        // Windows resets a socket that closes with unread receive data, which
        // would race the client while it reads the fixture response.
        let mut body = vec![0; length];
        stream.read_exact(&mut body).await.unwrap();
        (stream, head)
    }

    async fn ticket_at(client: &HttpClient, url: Url) -> Result<HttpResponse> {
        let mut request = HttpRequest::get(url.as_str());
        request.method = "POST".into();
        request.csrf = true;
        request.body = Some("{}".into());
        client
            .execute_at(
                url,
                request,
                Some(Zeroizing::new("synthetic-cookie".into())),
                RequestMode::LaunchTicket,
            )
            .await
    }

    #[tokio::test]
    async fn reserved_launch_permit_retries_csrf_and_reads_the_ticket_without_waiting_for_bodies() {
        let (client, listener, url) = fixture().await;
        let _busy_background = client.permits.acquire_many(8).await.unwrap();
        let server = async {
            let (mut csrf, first) = fixture_request(&listener).await;
            assert!(first.starts_with("post /v1/authentication-ticket http/1.1\r\n"));
            assert!(first.contains("cookie: .roblosecurity=synthetic-cookie\r\n"));
            assert!(!first.contains("x-csrf-token:"));
            csrf.write_all(b"HTTP/1.1 403 Forbidden\r\nX-CSRF-TOKEN: fixture-token\r\nContent-Length: 65536\r\n\r\n").await.unwrap();
            let (mut ticket, retry) = fixture_request(&listener).await;
            assert!(retry.contains("cookie: .roblosecurity=synthetic-cookie\r\n"));
            assert!(retry.contains("x-csrf-token: fixture-token\r\n"));
            ticket.write_all(b"HTTP/1.1 200 OK\r\nRBX-AUTHENTICATION-TICKET: fixture+ticket\r\nSet-Cookie: .ROBLOSECURITY=unused\r\nContent-Length: 65536\r\n\r\n").await.unwrap();
            // Neither response sends its body or EOF before the client returns.
            std::future::pending::<()>().await;
            drop((csrf, ticket));
        };
        let response = tokio::time::timeout(Duration::from_secs(3), async {
            tokio::select! {
                response = ticket_at(&client, url) => response,
                _ = server => unreachable!(),
            }
        })
        .await
        .expect("launch should not wait for the background queue or HTTP bodies")
        .unwrap();
        assert_eq!(response.status, 200);
        assert_eq!(
            response.headers,
            BTreeMap::from([(TICKET_HEADER.into(), "fixture+ticket".into())])
        );
        assert!(response.body.is_empty());
    }

    #[cfg(feature = "desktop")]
    #[tokio::test]
    async fn browser_identity_has_capacity_when_background_and_player_auth_are_busy() {
        let (client, listener, url) = fixture().await;
        let _busy_background = client.permits.acquire_many(8).await.unwrap();
        let _busy_launch = client.launch_permit.acquire().await.unwrap();
        let server = async {
            let (mut stream, _) = fixture_request(&listener).await;
            stream
                .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 9\r\n\r\n{\"id\":42}")
                .await
                .unwrap();
        };
        let request = client.execute_at(
            url.clone(),
            HttpRequest::get(url.as_str()),
            None,
            RequestMode::BrowserIdentity,
        );
        let (response, ()) = tokio::time::timeout(Duration::from_secs(3), async {
            tokio::join!(request, server)
        })
        .await
        .unwrap();
        assert_eq!(response.unwrap().json().unwrap()["id"], 42);
    }

    #[tokio::test]
    async fn ticket_transport_never_retries_challenges_follows_redirects_or_exposes_duplicate_tickets()
     {
        for (headers, status, challenged) in [
            (
                "403 Forbidden\r\nX-CSRF-TOKEN: fixture-token\r\nRBLX-CHALLENGE-TYPE: twostepverification",
                403,
                true,
            ),
            (
                "200 OK\r\nROBLOX-CHALLENGE-ID: fixture-challenge\r\nRBX-AUTHENTICATION-TICKET: useless",
                200,
                true,
            ),
            (
                "302 Found\r\nLocation: /should-not-follow\r\nRBX-AUTHENTICATION-TICKET: useless",
                302,
                false,
            ),
            (
                "200 OK\r\nRBX-AUTHENTICATION-TICKET: fixture-one\r\nRBX-AUTHENTICATION-TICKET: fixture-two",
                200,
                false,
            ),
            ("200 OK", 200, false),
        ] {
            let (client, listener, url) = fixture().await;
            let server = async {
                let (mut stream, _) = fixture_request(&listener).await;
                stream
                    .write_all(
                        format!("HTTP/1.1 {headers}\r\nContent-Length: 65536\r\n\r\n").as_bytes(),
                    )
                    .await
                    .unwrap();
                let _ = listener.accept().await.unwrap();
                panic!("fixed auth endpoint made an unexpected extra request");
            };
            let result = tokio::time::timeout(Duration::from_secs(3), async {
                tokio::select! {
                    result = ticket_at(&client, url) => result,
                    _ = server => unreachable!(),
                }
            })
            .await
            .unwrap();
            if challenged {
                assert!(
                    matches!(result, Err(AppError::Authentication(message)) if message.contains("additional verification"))
                );
            } else {
                let response = result.unwrap();
                assert_eq!(response.status, status);
                assert!(response.headers.is_empty());
                assert!(response.body.is_empty());
            }
        }
    }

    #[tokio::test]
    async fn reserved_auth_capacity_still_honors_a_server_cooldown() {
        let (client, listener, url) = fixture().await;
        let server = async {
            let (mut stream, _) = fixture_request(&listener).await;
            stream.write_all(b"HTTP/1.1 429 Too Many Requests\r\nRetry-After: 60\r\nContent-Length: 0\r\n\r\n").await.unwrap();
        };
        let (response, ()) = tokio::time::timeout(Duration::from_secs(3), async {
            tokio::join!(ticket_at(&client, url.clone()), server)
        })
        .await
        .unwrap();
        assert_eq!(response.unwrap().status, 429);
        let error = tokio::time::timeout(Duration::from_secs(1), ticket_at(&client, url))
            .await
            .unwrap();
        assert!(
            matches!(error, Err(AppError::Network(message)) if message.contains("rate limited"))
        );
    }

    #[test]
    fn negotiated_csrf_and_challenges_survive_without_exposing_browser_secrets() {
        let mut response = reqwest::header::HeaderMap::new();
        response.insert("rblx-challenge-id", "fixture-challenge".parse().unwrap());
        response.insert(
            "rblx-challenge-type",
            "twostepverification".parse().unwrap(),
        );
        response.insert(
            "set-cookie",
            ".ROBLOSECURITY=fixture-secret".parse().unwrap(),
        );
        response.insert(
            "rbx-authentication-ticket",
            "fixture-ticket".parse().unwrap(),
        );
        let headers = forwarded_headers(&response, false, true, Some("negotiated"));
        assert_eq!(headers["x-csrf-token"], "negotiated");
        assert_eq!(headers["rblx-challenge-id"], "fixture-challenge");
        assert_eq!(headers["rblx-challenge-type"], "twostepverification");
        assert!(!headers.contains_key("set-cookie"));
        assert!(!headers.contains_key("rbx-authentication-ticket"));
        response.insert("x-csrf-token", "newer-token".parse().unwrap());
        assert_eq!(
            forwarded_headers(&response, false, true, Some("negotiated"))["x-csrf-token"],
            "newer-token"
        );
        response.remove("x-csrf-token");
        let redirected = forwarded_headers(&response, true, false, Some("negotiated"));
        assert!(!redirected.contains_key("x-csrf-token"));
        assert!(!redirected.contains_key("rbx-authentication-ticket"));
    }

    #[test]
    fn refuses_local_hosts_credentials_ports_and_suffix_spoofing() {
        for url in [
            "http://users.roblox.com/v1/users/1",
            "https://127.0.0.1/",
            "https://roblox.com.evil.test/",
            "https://evilroblox.com/",
            "https://user@www.roblox.com/",
            "https://www.roblox.com:8443/",
            "file:///tmp/key",
        ] {
            assert!(validate_url(url).is_err(), "{url}");
        }
        assert!(validate_url("https://users.roblox.com/v1/users/1").is_ok());
    }

    #[test]
    fn refuses_header_injection_and_third_party_writes() {
        let mut request = HttpRequest::get("https://users.roblox.com/v1/users/1");
        request.headers.insert("Cookie".into(), "secret".into());
        assert!(validate_request(&request).is_err());
        request.headers.clear();
        request
            .headers
            .insert("accept".into(), "text/plain\r\nCookie: injected".into());
        assert!(validate_request(&request).is_err());
        request.headers.clear();
        request.url = "https://api.rolimons.com/items/v1/itemdetails".into();
        request.method = "POST".into();
        assert!(validate_request(&request).is_err());
    }
}
