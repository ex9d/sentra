//! Opt-in Macro log delivery. Credentials stay in the encrypted Macro store;
//! only redacted messages leave the bounded, separately owned worker queue.
use crate::error::{AppError, Result};
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::{VecDeque, hash_map::DefaultHasher},
    hash::{Hash, Hasher},
    sync::{Arc, Condvar, Mutex, OnceLock, Weak},
    time::{Duration, Instant},
};
use tokio::sync::oneshot;

const KIND: &str = "reporting";
const MAX_QUEUE: usize = 32;
const MIN_SEND_INTERVAL: Duration = Duration::from_millis(750);

#[derive(Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Level {
    #[default]
    Info,
    Warn,
    Error,
}
impl Level {
    fn label(self) -> &'static str {
        match self {
            Self::Info => "INFO",
            Self::Warn => "WARN",
            Self::Error => "ERROR",
        }
    }
    pub fn from_log(value: &Value) -> Self {
        match value.as_str() {
            Some("error") => Self::Error,
            Some("warn") => Self::Warn,
            _ => Self::Info,
        }
    }
}

#[derive(Clone, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct Config {
    enabled: bool,
    webhook_url: Option<String>,
    minimum_level: Level,
    include_account: bool,
}
impl Config {
    pub fn includes_account(&self) -> bool {
        self.include_account
    }
}
#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
struct ConfigPatch {
    enabled: Option<bool>,
    webhook_url: Option<String>,
    clear_webhook: bool,
    minimum_level: Option<Level>,
    include_account: Option<bool>,
}

fn invalid(message: &str) -> AppError {
    AppError::InvalidInput(message.into())
}

fn validated_url(value: &str) -> Result<String> {
    if value.len() > 512 {
        return Err(invalid("Enter a valid Discord webhook URL."));
    }
    let url = reqwest::Url::parse(value.trim())
        .map_err(|_| invalid("Enter a valid Discord webhook URL."))?;
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || !matches!(url.host_str(), Some("discord.com" | "discordapp.com"))
    {
        return Err(invalid(
            "Use an HTTPS Discord webhook URL without extra parameters.",
        ));
    }
    let path = url.path().strip_suffix('/').unwrap_or(url.path());
    let parts: Vec<_> = path.split('/').skip(1).collect();
    let offset = match parts.as_slice() {
        ["api", "webhooks", _, _] => 2,
        ["api", version, "webhooks", _, _]
            if version.strip_prefix('v').is_some_and(|number| {
                !number.is_empty()
                    && number.len() <= 2
                    && number.bytes().all(|byte| byte.is_ascii_digit())
            }) =>
        {
            3
        }
        _ => return Err(invalid("Enter the complete Discord webhook URL.")),
    };
    let id = parts[offset];
    let token = parts[offset + 1];
    if id.is_empty()
        || id.len() > 32
        || !id.bytes().all(|byte| byte.is_ascii_digit())
        || token.is_empty()
        || token.len() > 256
        || !token
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-' | b'.'))
    {
        return Err(invalid("Enter the complete Discord webhook URL."));
    }
    // The legacy Discord host is normalized explicitly; redirects stay disabled.
    Ok(format!("https://discord.com{path}"))
}

pub fn get(records: &[Value]) -> Result<Config> {
    let mut matching = records.iter().filter(|record| record["kind"] == KIND);
    let Some(record) = matching.next() else {
        return Ok(Config::default());
    };
    if matching.next().is_some() {
        return Err(AppError::RecoveryRequired(
            "Saved webhook settings need repair.".into(),
        ));
    }
    let mut config: Config = serde_json::from_value(record["config"].clone())
        .map_err(|_| AppError::RecoveryRequired("Saved webhook settings need repair.".into()))?;
    if let Some(url) = &config.webhook_url {
        config.webhook_url = Some(validated_url(url)?);
    }
    if config.enabled && config.webhook_url.is_none() {
        return Err(AppError::RecoveryRequired(
            "Saved webhook settings need repair.".into(),
        ));
    }
    Ok(config)
}

pub fn draft(records: &[Value], value: Value) -> Result<Config> {
    let patch: ConfigPatch =
        serde_json::from_value(value).map_err(|_| invalid("Enter valid webhook settings."))?;
    let mut config = get(records).unwrap_or_default();
    if let Some(enabled) = patch.enabled {
        config.enabled = enabled;
    }
    if let Some(level) = patch.minimum_level {
        config.minimum_level = level;
    }
    if let Some(include) = patch.include_account {
        config.include_account = include;
    }
    if patch.clear_webhook {
        if patch
            .webhook_url
            .as_ref()
            .is_some_and(|url| !url.trim().is_empty())
        {
            return Err(invalid(
                "Choose either a new webhook URL or Remove webhook.",
            ));
        }
        config.webhook_url = None;
        config.enabled = false;
    } else if let Some(url) = patch.webhook_url.filter(|url| !url.trim().is_empty()) {
        config.webhook_url = Some(validated_url(&url)?);
    }
    if config.enabled && config.webhook_url.is_none() {
        return Err(invalid("Add a webhook URL before enabling log delivery."));
    }
    Ok(config)
}

pub fn save(records: &[Value], config: &Config) -> Vec<Value> {
    let mut next = records.to_vec();
    next.retain(|record| record["kind"] != KIND);
    next.push(json!({"kind":KIND,"id":"macro-reporting","config":config}));
    next
}

fn redactors() -> Option<&'static Vec<Regex>> {
    static FILTERS: OnceLock<Option<Vec<Regex>>> = OnceLock::new();
    FILTERS.get_or_init(|| {
        [
            r"(?i)\b(?:[a-z][a-z0-9+.-]*://|roblox-player:)[^\s<>]+",
            r#"(?i)(?:\.?roblosecurity|cookie|set-cookie|authorization|password|token|secret|gameinfo|auth(?:entication)?ticket|private.?server(?:link|code)?|access.?code)["']?(?:\s*[:=]\s*|\s+)(?:"[^"]*"|'[^']*'|[^\s,;]+)"#,
            r#"_\|WARNING:[^\s"'<>]+"#,
            r"(?i)\bbearer\s+[A-Za-z0-9._~+/=-]+",
            r"[A-Za-z0-9_~./+=-]{32,}",
        ].into_iter().map(Regex::new).collect::<std::result::Result<Vec<_>, _>>().ok()
    }).as_ref()
}

fn redacted(value: &str) -> String {
    let Some(filters) = redactors() else {
        return "[redacted]".into();
    };
    let mut text: String = value
        .chars()
        .filter(|c| !c.is_control() || matches!(c, '\n' | '\t'))
        .take(8_000)
        .collect();
    for filter in filters {
        text = filter.replace_all(&text, "[redacted]").into_owned();
    }
    let mut length = 0;
    text.chars()
        .take_while(|character| {
            length += character.len_utf16();
            length <= 1_800
        })
        .collect()
}

struct Job {
    generation: u64,
    config: Config,
    content: String,
    receipt: Option<oneshot::Sender<std::result::Result<(), String>>>,
}
#[derive(Default)]
struct Inner {
    config: Config,
    generation: u64,
    queue: VecDeque<Job>,
    worker_started: bool,
    active: bool,
    active_test: bool,
    sent: u64,
    dropped: u64,
    last_error: Option<String>,
    cooldown: Option<Instant>,
    recent: VecDeque<(Instant, u64)>,
}
#[derive(Default)]
struct Shared {
    inner: Mutex<Inner>,
    changed: Condvar,
}
#[derive(Clone, Default)]
pub struct Reporter {
    shared: Arc<Shared>,
}

impl Reporter {
    pub fn configure(&self, records: &[Value]) {
        match get(records) {
            Ok(config) => self.set_config(config, None),
            Err(_) => self.set_config(
                Config::default(),
                Some("Saved webhook settings need repair.".into()),
            ),
        }
    }
    pub fn set_config(&self, config: Config, error: Option<String>) {
        let Ok(mut inner) = self.shared.inner.lock() else {
            return;
        };
        if inner.config != config {
            inner.generation = inner.generation.wrapping_add(1);
            inner.dropped = inner.dropped.saturating_add(inner.queue.len() as u64);
            inner.queue.clear();
            inner.recent.clear();
            inner.cooldown = None;
            inner.config = config;
            inner.last_error = error;
            self.shared.changed.notify_one();
        } else if error.is_some() {
            inner.last_error = error;
        }
    }
    pub fn status(&self) -> Value {
        match self.shared.inner.lock() {
            Ok(inner) => {
                json!({"queued":inner.queue.len()+usize::from(inner.active),"sent":inner.sent,"dropped":inner.dropped,"lastError":inner.last_error})
            }
            Err(_) => {
                json!({"queued":0,"sent":0,"dropped":0,"lastError":"Webhook delivery is unavailable."})
            }
        }
    }
    pub fn snapshot(&self) -> Value {
        let config = self
            .shared
            .inner
            .lock()
            .map(|inner| inner.config.clone())
            .unwrap_or_default();
        json!({"config":{"enabled":config.enabled,"hasWebhook":config.webhook_url.is_some(),"minimumLevel":config.minimum_level,"includeAccount":config.include_account},"status":self.status()})
    }
    fn ensure_worker(&self, inner: &mut Inner) -> Result<()> {
        if inner.worker_started {
            return Ok(());
        }
        let weak = Arc::downgrade(&self.shared);
        inner.worker_started = true;
        if std::thread::Builder::new()
            .name("sentra-macro-reporting".into())
            .spawn(move || {
                let recovery = weak.clone();
                if std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| worker(weak))).is_err()
                {
                    worker_failed(&recovery);
                }
            })
            .is_err()
        {
            inner.worker_started = false;
            inner.dropped = inner.dropped.saturating_add(inner.queue.len() as u64);
            inner.queue.clear();
            inner.last_error = Some("Webhook delivery could not start.".into());
            return Err(AppError::Internal(
                "Webhook delivery could not start.".into(),
            ));
        }
        Ok(())
    }
    pub fn emit(&self, event: &Value, account_label: Option<&str>) {
        let Ok(mut inner) = self.shared.inner.lock() else {
            return;
        };
        let level = Level::from_log(&event["level"]);
        if !inner.config.enabled
            || inner.config.webhook_url.is_none()
            || level < inner.config.minimum_level
        {
            return;
        }
        let task = event["task"].as_str().unwrap_or("Macro");
        let message = event["message"].as_str().unwrap_or_default();
        let config = inner.config.clone();
        let mut content = format!("Sentra Macro · {} · {}\n{}", level.label(), task, message);
        if config.include_account {
            if let Some(label) = account_label {
                content.push_str(&format!("\nAccount: {label}"));
            }
        } else {
            for value in [account_label, event["accountId"].as_str()]
                .into_iter()
                .flatten()
                .filter(|value| !value.is_empty())
            {
                content = content.replace(value, "[account]");
            }
        }
        let content = redacted(&content);
        let now = Instant::now();
        inner
            .recent
            .retain(|(at, _)| now.duration_since(*at) < Duration::from_secs(10));
        let mut hash = DefaultHasher::new();
        content.hash(&mut hash);
        let fingerprint = hash.finish();
        if inner.recent.iter().any(|(_, value)| *value == fingerprint) {
            return;
        }
        if inner.queue.len() >= MAX_QUEUE || inner.cooldown.is_some_and(|until| until > now) {
            inner.dropped = inner.dropped.saturating_add(1);
            return;
        }
        if inner.recent.len() >= 64 {
            inner.recent.pop_front();
        }
        inner.recent.push_back((now, fingerprint));
        let generation = inner.generation;
        inner.queue.push_back(Job {
            generation,
            config,
            content,
            receipt: None,
        });
        if self.ensure_worker(&mut inner).is_ok() {
            self.shared.changed.notify_one();
        }
    }
    pub async fn test(&self, config: Config, account_label: Option<String>) -> Result<Value> {
        if config.webhook_url.is_none() {
            return Err(invalid("Add a webhook URL before sending a test."));
        }
        let (sender, receiver) = oneshot::channel();
        {
            let mut inner = self
                .shared
                .inner
                .lock()
                .map_err(|_| AppError::Internal("Webhook delivery is unavailable.".into()))?;
            if inner.queue.len() >= MAX_QUEUE
                || inner.active_test
                || inner.queue.iter().any(|job| job.receipt.is_some())
            {
                return Err(AppError::Conflict(
                    "Webhook delivery is busy. Try again shortly.".into(),
                ));
            }
            if inner.cooldown.is_some_and(|until| until > Instant::now()) {
                return Err(AppError::Conflict(
                    "Discord is rate limited. Try again later.".into(),
                ));
            }
            let mut content = "Sentra Macro · Webhook test\nLog delivery is connected.".to_string();
            if config.include_account
                && let Some(label) = account_label
            {
                content.push_str(&format!("\nAccount: {label}"));
            }
            let generation = inner.generation;
            inner.queue.push_front(Job {
                generation,
                config,
                content: redacted(&content),
                receipt: Some(sender),
            });
            self.ensure_worker(&mut inner)?;
            self.shared.changed.notify_one();
        }
        match tokio::time::timeout(Duration::from_secs(45), receiver).await {
            Ok(Ok(Ok(()))) => Ok(json!({"ok":true,"status":self.status()})),
            Ok(Ok(Err(error))) => Err(AppError::Network(error)),
            _ => Err(AppError::Network(
                "Webhook test was cancelled or timed out. Try again later.".into(),
            )),
        }
    }
}

struct DeliveryError {
    message: &'static str,
    retry_after: Option<Duration>,
}
async fn retry_delay(response: &mut reqwest::Response) -> Duration {
    let header = response
        .headers()
        .get(reqwest::header::RETRY_AFTER)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.parse::<f64>().ok())
        .filter(|value| value.is_finite() && *value >= 0.0);
    let seconds = if let Some(seconds) = header {
        seconds
    } else {
        // Discord also supplies retry_after in JSON. Bound both the body and
        // chunk count, and never expose its contents in logs or UI errors.
        let mut bytes = Vec::new();
        let mut complete = false;
        for _ in 0..16 {
            match response.chunk().await {
                Ok(Some(chunk)) if bytes.len() + chunk.len() <= 4096 => {
                    bytes.extend_from_slice(&chunk)
                }
                Ok(None) => {
                    complete = true;
                    break;
                }
                _ => break,
            }
        }
        if complete {
            serde_json::from_slice::<Value>(&bytes)
                .ok()
                .and_then(|value| value["retry_after"].as_f64())
                .filter(|value| value.is_finite() && *value >= 0.0)
                .unwrap_or(1.0)
        } else {
            1.0
        }
    };
    Duration::from_secs_f64(seconds.clamp(0.25, 86_400.0))
}
fn current(shared: &Weak<Shared>, generation: u64) -> bool {
    shared
        .upgrade()
        .and_then(|shared| {
            shared
                .inner
                .lock()
                .ok()
                .map(|inner| inner.generation == generation)
        })
        .unwrap_or(false)
}
async fn deliver(
    client: &reqwest::Client,
    job: &Job,
    shared: &Weak<Shared>,
) -> std::result::Result<Duration, DeliveryError> {
    for attempt in 0..2 {
        if !current(shared, job.generation)
            || job.receipt.as_ref().is_some_and(oneshot::Sender::is_closed)
        {
            return Err(DeliveryError {
                message: "Webhook delivery was cancelled.",
                retry_after: None,
            });
        }
        let mut response = client
            .post(job.config.webhook_url.as_deref().unwrap_or_default())
            .json(&json!({"content":job.content,"allowed_mentions":{"parse":[]}}))
            .send()
            .await
            .map_err(|_| DeliveryError {
                message: "Discord could not be reached. Check the webhook and connection.",
                retry_after: None,
            })?;
        if response.status().is_success() {
            let depleted = response
                .headers()
                .get("X-RateLimit-Remaining")
                .and_then(|value| value.to_str().ok())
                .and_then(|value| value.parse::<u64>().ok())
                == Some(0);
            let delay = if depleted {
                response
                    .headers()
                    .get("X-RateLimit-Reset-After")
                    .and_then(|value| value.to_str().ok())
                    .and_then(|value| value.parse::<f64>().ok())
                    .filter(|value| value.is_finite() && *value >= 0.0)
                    .map(|seconds| Duration::from_secs_f64(seconds.clamp(0.0, 86_400.0)))
                    .unwrap_or(MIN_SEND_INTERVAL)
            } else {
                Duration::ZERO
            };
            return Ok(delay);
        }
        if response.status() == reqwest::StatusCode::TOO_MANY_REQUESTS {
            let retry_after = retry_delay(&mut response).await;
            if attempt == 0 && retry_after <= Duration::from_secs(5) {
                tokio::time::sleep(retry_after).await;
                continue;
            }
            return Err(DeliveryError {
                message: "Discord is rate limited. Try again later.",
                retry_after: Some(retry_after),
            });
        }
        let message = match response.status().as_u16() {
            401 | 403 | 404 => "Discord rejected this webhook. Check or replace its URL.",
            _ => "Discord rejected the log message. Try again later.",
        };
        return Err(DeliveryError {
            message,
            retry_after: None,
        });
    }
    Err(DeliveryError {
        message: "Discord is rate limited. Try again later.",
        retry_after: Some(Duration::from_secs(1)),
    })
}
fn worker_failed(shared: &Weak<Shared>) {
    if let Some(shared) = shared.upgrade()
        && let Ok(mut inner) = shared.inner.lock()
    {
        inner.worker_started = false;
        inner.active = false;
        inner.active_test = false;
        inner.last_error = Some("Webhook delivery could not start.".into());
        inner.dropped = inner.dropped.saturating_add(inner.queue.len() as u64);
        for job in inner.queue.drain(..) {
            if let Some(receipt) = job.receipt {
                let _ = receipt.send(Err("Webhook delivery could not start.".into()));
            }
        }
    }
}
fn worker(shared: Weak<Shared>) {
    let Ok(runtime) = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
    else {
        worker_failed(&shared);
        return;
    };
    let client = runtime.block_on(async {
        reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(5))
            .timeout(Duration::from_secs(8))
            .user_agent("Sentra Macro/2.0")
            .build()
    });
    let Ok(client) = client else {
        worker_failed(&shared);
        return;
    };
    let mut last_dispatch: Option<Instant> = None;
    let mut next_dispatch: Option<(Option<String>, Instant)> = None;
    loop {
        let job = {
            let Some(state) = shared.upgrade() else {
                return;
            };
            let Ok(mut inner) = state.inner.lock() else {
                return;
            };
            if inner.queue.is_empty() {
                let Ok((guard, _)) = state
                    .changed
                    .wait_timeout(inner, Duration::from_millis(500))
                else {
                    return;
                };
                inner = guard;
            }
            let Some(job) = inner.queue.pop_front() else {
                continue;
            };
            inner.active = true;
            inner.active_test = job.receipt.is_some();
            job
        };
        let paced = last_dispatch.and_then(|last| last.checked_add(MIN_SEND_INTERVAL));
        let limited = next_dispatch
            .as_ref()
            .filter(|(url, _)| url == &job.config.webhook_url)
            .map(|(_, at)| *at);
        let ready_at = paced.into_iter().chain(limited).max();
        runtime.block_on(async {
            while let Some(remaining) =
                ready_at.and_then(|at| at.checked_duration_since(Instant::now()))
            {
                if !current(&shared, job.generation)
                    || job.receipt.as_ref().is_some_and(oneshot::Sender::is_closed)
                {
                    break;
                }
                tokio::time::sleep(remaining.min(Duration::from_millis(250))).await;
            }
        });
        last_dispatch = Some(Instant::now());
        let result = runtime.block_on(deliver(&client, &job, &shared));
        let receipt_result = result
            .as_ref()
            .map(|_| ())
            .map_err(|error| error.message.to_string());
        if let Some(state) = shared.upgrade()
            && let Ok(mut inner) = state.inner.lock()
        {
            inner.active = false;
            inner.active_test = false;
            match result {
                Ok(delay) => {
                    next_dispatch = Instant::now()
                        .checked_add(delay)
                        .map(|at| (job.config.webhook_url.clone(), at));
                    inner.sent = inner.sent.saturating_add(1);
                    if job.generation == inner.generation {
                        inner.last_error = None;
                    }
                }
                Err(error) => {
                    inner.dropped = inner.dropped.saturating_add(1);
                    if job.generation == inner.generation {
                        inner.last_error = Some(error.message.into());
                        if let Some(delay) = error.retry_after {
                            inner.cooldown = Instant::now().checked_add(delay);
                            inner.dropped = inner.dropped.saturating_add(inner.queue.len() as u64);
                            for queued in inner.queue.drain(..) {
                                if let Some(receipt) = queued.receipt {
                                    let _ = receipt.send(Err(error.message.into()));
                                }
                            }
                        }
                    }
                }
            }
        }
        if let Some(receipt) = job.receipt {
            let _ = receipt.send(receipt_result);
        }
    }
}
