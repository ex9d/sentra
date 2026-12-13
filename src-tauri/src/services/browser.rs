use super::config::ConfigStore;
use crate::error::Result;
#[cfg(feature = "desktop")]
use crate::{error::AppError, models::LaunchTarget};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
#[cfg(feature = "desktop")]
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use tokio_util::sync::CancellationToken;
use url::Url;

pub(crate) const ACCOUNT_IDENTITY_URL: &str = "https://users.roblox.com/v1/users/authenticated";
pub(crate) const PLAY_CURRENT_SIGNAL: &str = "https://www.roblox.com/_sentra/play-current";

#[derive(Default)]
pub struct BrowserLifetime {
    closing: AtomicBool,
    pub cancellation: CancellationToken,
    #[cfg(feature = "desktop")]
    play_enabled: AtomicBool,
    #[cfg(feature = "desktop")]
    play_pending: AtomicBool,
}

impl BrowserLifetime {
    pub fn begin_close(&self) -> bool {
        let first = !self.closing.swap(true, Ordering::AcqRel);
        self.cancellation.cancel();
        first
    }

    #[cfg(feature = "desktop")]
    pub(crate) fn enable_play(&self) {
        self.play_enabled.store(true, Ordering::Release);
    }

    #[cfg(feature = "desktop")]
    pub(crate) fn try_begin_play(self: &Arc<Self>) -> Option<BrowserPlayPermit> {
        if self.cancellation.is_cancelled()
            || !self.play_enabled.load(Ordering::Acquire)
            || self.play_pending.swap(true, Ordering::AcqRel)
        {
            return None;
        }
        Some(BrowserPlayPermit(self.clone()))
    }
}

#[cfg(feature = "desktop")]
pub(crate) struct BrowserPlayPermit(Arc<BrowserLifetime>);

#[cfg(feature = "desktop")]
impl BrowserPlayPermit {
    pub(crate) fn cancellation(&self) -> &CancellationToken {
        &self.0.cancellation
    }
}

#[cfg(feature = "desktop")]
impl Drop for BrowserPlayPermit {
    fn drop(&mut self) {
        self.0.play_pending.store(false, Ordering::Release);
    }
}

pub fn temporary_profile_dir(data: &Path, label: &str) -> PathBuf {
    data.join("Webviews")
        .join(format!("{label}-{}", uuid::Uuid::new_v4()))
}

pub fn account_window_label(account_id: &str) -> String {
    format!(
        "account-{}",
        hex::encode(Sha256::digest(account_id.as_bytes()))
    )
}

pub fn allowed_navigation(url: &Url) -> bool {
    url.as_str() == "about:blank"
        || (url.scheme() == "https"
            && url.port().is_none_or(|port| port == 443)
            && url.username().is_empty()
            && url.password().is_none()
            && url.as_str() != PLAY_CURRENT_SIGNAL
            && super::http::is_roblox_host(url.host_str().unwrap_or_default())
            // Identity is checked natively, never as a document (including
            // Back, typed addresses, and redirects in an auth webview).
            && !(url.host_str() == Some("users.roblox.com")
                && decode_component(url.path()).is_some_and(|path| {
                    path.trim_end_matches('/').eq_ignore_ascii_case(
                        ACCOUNT_IDENTITY_URL.trim_start_matches("https://users.roblox.com"),
                    )
                })))
}

fn decode_component(encoded: &str) -> Option<String> {
    // Use form decoding for one field only, not a second parse of its contents.
    let field = format!("value={encoded}");
    let mut fields = url::form_urlencoded::parse(field.as_bytes());
    let (_, decoded) = fields.next()?;
    fields.next().is_none().then(|| decoded.into_owned())
}

#[cfg(feature = "desktop")]
pub(crate) fn can_offer_play(page: &Url) -> bool {
    allowed_navigation(page)
        && matches!(
            page.host_str(),
            Some("www.roblox.com" | "roblox.com" | "web.roblox.com" | "m.roblox.com")
        )
        && decode_component(page.path()).is_some_and(|path| {
            !path.split('/').any(|part| {
                ["login", "newlogin", "signup"]
                    .iter()
                    .any(|auth| part.eq_ignore_ascii_case(auth))
            })
        })
}

#[cfg(feature = "desktop")]
pub(crate) fn current_public_experience(page: &Url) -> Option<LaunchTarget> {
    if !can_offer_play(page)
        || page.query().is_some_and(|query| !query.is_empty())
        || page.fragment().is_some_and(|fragment| !fragment.is_empty())
    {
        return None;
    }
    // Only ordinary experience details pages. Never silently replace a
    // private server, invitation, or game-instance destination with public Play.
    let path = page.path().strip_prefix('/')?;
    let (first, rest) = path.split_once('/')?;
    let experience = if first.eq_ignore_ascii_case("games") {
        rest
    } else {
        let locale = first.as_bytes();
        let alpha = |parts: &[u8]| parts.iter().all(u8::is_ascii_alphabetic);
        if !(locale.len() == 2 && alpha(locale)
            || locale.len() == 5 && locale[2] == b'-' && alpha(&locale[..2]) && alpha(&locale[3..]))
        {
            return None;
        }
        let (games, rest) = rest.split_once('/')?;
        if !games.eq_ignore_ascii_case("games") {
            return None;
        }
        rest
    };
    let mut segments = experience
        .strip_suffix('/')
        .unwrap_or(experience)
        .split('/');
    let id = segments.next()?;
    if id.starts_with('0') || !id.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    if segments.next().is_some_and(str::is_empty) || segments.next().is_some() {
        return None;
    }
    let target = LaunchTarget::Place {
        place_id: id.parse().ok()?,
        launch_data: None,
    };
    super::launcher::validate_target(&target).ok()?;
    Some(target)
}

#[cfg(feature = "desktop")]
pub(crate) fn browser_play_target(url: &Url) -> Option<LaunchTarget> {
    use std::collections::HashMap;

    if url.as_str().len() > 16_384 || url.fragment().is_some() {
        return None;
    }
    let place_launcher;
    let query = match url.scheme() {
        "roblox-player" if url.cannot_be_a_base() && url.query().is_none() => {
            let mut mode = None;
            let mut destination = None;
            for field in url.path().strip_prefix("1+")?.split('+') {
                match field.split_once(':') {
                    Some(("launchmode", value)) if mode.replace(value).is_none() => (),
                    Some(("placelauncherurl", value)) if destination.replace(value).is_none() => (),
                    Some(("launchmode" | "placelauncherurl", _)) => return None,
                    // The browser's ticket, tracker, and other client flags
                    // are deliberately discarded. Only the destination is used.
                    _ => (),
                }
            }
            if mode != Some("play") {
                return None;
            }
            place_launcher = Url::parse(&decode_component(destination?)?).ok()?;
            if !allowed_navigation(&place_launcher)
                || !matches!(
                    place_launcher.host_str(),
                    Some("www.roblox.com" | "roblox.com" | "assetgame.roblox.com")
                )
                || !place_launcher
                    .path()
                    .eq_ignore_ascii_case("/Game/PlaceLauncher.ashx")
                || place_launcher.fragment().is_some()
            {
                return None;
            }
            place_launcher.query()?
        }
        "roblox"
            if url.host_str() == Some("experiences")
                && url.path() == "/start"
                && url.username().is_empty()
                && url.password().is_none()
                && url.port().is_none() =>
        {
            url.query()?
        }
        _ => return None,
    };
    // The app URI uses literal plus characters, unlike a PlaceLauncher web
    // query. Decode each format once without changing the requested launch data.
    let query = if url.scheme() == "roblox" {
        std::borrow::Cow::Owned(query.replace('+', "%2B"))
    } else {
        std::borrow::Cow::Borrowed(query)
    };
    let mut fields = HashMap::new();
    for (key, value) in url::form_urlencoded::parse(query.as_bytes()) {
        if fields.insert(key.to_ascii_lowercase(), value).is_some() {
            return None;
        }
    }
    let field = |key| {
        fields
            .get(key)
            .map(|value| value.as_ref())
            .filter(|value| !value.is_empty())
    };
    let place_id = field("placeid")?.parse::<i64>().ok()?;
    let linked = field("linkcode").or_else(|| field("privateserverlinkcode"));
    let access = field("accesscode");
    let job = field("gameid").or_else(|| field("gameinstanceid"));
    let launch_data = field("launchdata");
    if fields.contains_key("userid")
        || (fields.contains_key("linkcode") && fields.contains_key("privateserverlinkcode"))
        || (fields.contains_key("gameid") && fields.contains_key("gameinstanceid"))
        || [
            "jobid",
            "privateserveraccesscode",
            "reservedserveraccesscode",
        ]
        .iter()
        .any(|key| field(key).is_some())
    {
        return None;
    }
    let target = match (field("request"), job, linked, access, launch_data) {
        (Some("RequestGame") | None, None, None, None, data) => LaunchTarget::Place {
            place_id,
            launch_data: data.map(str::to_owned),
        },
        (Some("RequestGameJob") | None, Some(job_id), None, None, None) => LaunchTarget::Server {
            place_id,
            job_id: job_id.to_ascii_lowercase(),
        },
        (Some("RequestPrivateGame") | None, None, Some(link_code), None, None) => {
            LaunchTarget::PrivateLink {
                place_id,
                link_code: link_code.into(),
            }
        }
        (Some("RequestPrivateGame") | None, None, None, Some(access_code), None) => {
            LaunchTarget::PrivateAccess {
                place_id,
                access_code: access_code.to_ascii_lowercase(),
            }
        }
        _ => return None,
    };
    if url.scheme() == "roblox-player" && field("request").is_none() {
        return None;
    }
    super::launcher::validate_target(&target).ok()?;
    Some(target)
}

#[cfg(feature = "desktop")]
pub(crate) fn verify_identity_response(
    response: &super::http::HttpResponse,
    user_id: u64,
) -> Result<()> {
    if authenticated_user_id(response)? != user_id {
        return Err(AppError::Authentication(
            "The saved sign-in belongs to a different account. The saved account was not changed."
                .into(),
        ));
    }
    Ok(())
}

#[cfg(feature = "desktop")]
pub(crate) fn authenticated_user_id(response: &super::http::HttpResponse) -> Result<u64> {
    if response.status == 403
        || response
            .headers
            .keys()
            .any(|name| super::http::is_challenge_header(name))
    {
        return Err(AppError::Authentication(
            "Roblox requires additional verification. Sign in through Add Account, then try again."
                .into(),
        ));
    }
    if response.status == 401 {
        return Err(AppError::Authentication(
            "Roblox rejected this saved sign-in. Sign in to the account again in Sentra.".into(),
        ));
    }
    if response.status != 200 {
        return Err(AppError::Network(
            "Roblox could not verify the saved sign-in right now. Try again shortly.".into(),
        ));
    }
    #[derive(serde::Deserialize)]
    struct Identity {
        id: u64,
    }
    serde_json::from_str::<Identity>(&response.body)
        .ok()
        .map(|identity| identity.id)
        .filter(|id| *id > 0)
        .ok_or_else(|| {
            AppError::Network(
                "Roblox did not return an account identity. Try again shortly.".into(),
            )
        })
}

#[cfg(all(feature = "desktop", target_os = "macos"))]
pub fn macos_user_agent() -> Option<String> {
    use objc2_foundation::{NSBundle, NSString, ns_string};

    let safari = NSBundle::bundleWithPath(ns_string!("/Applications/Safari.app"))?;
    let version = safari
        .objectForInfoDictionaryKey(ns_string!("CFBundleShortVersionString"))?
        .downcast::<NSString>()
        .ok()?
        .to_string();
    if version.len() > 32
        || !version
            .split('.')
            .all(|part| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit()))
    {
        return None;
    }
    // macOS freezes the OS and WebKit tokens in Safari's user agent. Read the
    // installed Safari release so the browser version follows system updates.
    Some(format!(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/{version} Safari/605.1.15"
    ))
}

pub fn is_security_cookie(name: &str, value: &str, domain: Option<&str>) -> bool {
    name == ".ROBLOSECURITY"
        && !value.is_empty()
        && domain.is_some_and(|domain| {
            domain
                .trim_start_matches('.')
                .eq_ignore_ascii_case("roblox.com")
        })
}

#[cfg(feature = "desktop")]
pub(crate) fn isolated_account_cookie(
    cookies: impl IntoIterator<Item = tauri::webview::Cookie<'static>>,
) -> Option<tauri::webview::Cookie<'static>> {
    let mut candidates = cookies
        .into_iter()
        .filter(|cookie| cookie.name() == ".ROBLOSECURITY");
    let cookie = candidates.next()?;
    // A same-name host or path cookie could override the parent-domain one.
    // Refuse ambiguity instead of verifying a cookie the page might not use.
    (candidates.next().is_none()
        && is_security_cookie(cookie.name(), cookie.value(), cookie.domain())
        && cookie.path() == Some("/")
        && cookie.secure() == Some(true)
        && cookie.http_only() == Some(true))
    .then_some(cookie)
}

#[cfg(all(feature = "desktop", any(target_os = "macos", windows)))]
pub async fn install_account_cookie(
    window: &tauri::WebviewWindow,
    value: zeroize::Zeroizing<String>,
) -> Result<()> {
    use crate::error::AppError;
    use std::time::Duration;

    let (sender, receiver) = tokio::sync::oneshot::channel();
    window
        .with_webview(move |webview| install_native_cookie(webview, value, sender))
        .map_err(|_| AppError::Internal("The account browser is unavailable".into()))?;
    tokio::time::timeout(Duration::from_secs(5), receiver)
        .await
        .map_err(|_| AppError::Authentication("Browser sign-in setup timed out".into()))?
        .map_err(|_| AppError::Authentication("Browser sign-in setup stopped".into()))?
}

#[cfg(all(feature = "desktop", target_os = "macos"))]
fn install_native_cookie(
    webview: tauri::webview::PlatformWebview,
    value: zeroize::Zeroizing<String>,
    sender: tokio::sync::oneshot::Sender<Result<()>>,
) {
    use crate::error::AppError;
    use objc2::runtime::AnyObject;
    use objc2_foundation::{
        NSDictionary, NSHTTPCookie, NSHTTPCookieDomain, NSHTTPCookieName, NSHTTPCookiePath,
        NSHTTPCookiePropertyKey, NSHTTPCookieSecure, NSHTTPCookieValue, NSString, ns_string,
    };
    use objc2_web_kit::WKWebView;
    use std::cell::RefCell;

    if sender.is_closed() {
        return;
    }
    let value = NSString::from_str(value.as_str());
    // Wry passes Cookie::domain() to Foundation, which drops the leading dot.
    // Set the native domain literally so the cookie reaches www.roblox.com.
    let result = unsafe {
        let view = webview.inner().cast::<WKWebView>().as_ref();
        let properties = NSDictionary::<NSHTTPCookiePropertyKey, AnyObject>::from_slices(
            &[
                NSHTTPCookieName,
                NSHTTPCookieValue,
                NSHTTPCookieDomain,
                NSHTTPCookiePath,
                NSHTTPCookieSecure,
                ns_string!("HttpOnly"),
                ns_string!("SameSite"),
            ],
            &[
                ns_string!(".ROBLOSECURITY"),
                &*value,
                ns_string!(".roblox.com"),
                ns_string!("/"),
                ns_string!("TRUE"),
                ns_string!("TRUE"),
                ns_string!("lax"),
            ],
        );
        view.zip(NSHTTPCookie::cookieWithProperties(&properties))
    };
    let Some((view, cookie)) = result else {
        let _ = sender.send(Err(AppError::Authentication(
            "The browser could not prepare the saved sign-in".into(),
        )));
        return;
    };
    if cookie.domain().to_string() != ".roblox.com" || !cookie.isSecure() || !cookie.isHTTPOnly() {
        let _ = sender.send(Err(AppError::Authentication(
            "The browser rejected the saved sign-in cookie settings".into(),
        )));
        return;
    }
    let sender = RefCell::new(Some(sender));
    let finished = block2::RcBlock::new(move || {
        if let Some(sender) = sender.borrow_mut().take() {
            let _ = sender.send(Ok(()));
        }
    });
    // `with_webview` supplies the live view on its UI thread. The callback
    // completes asynchronously so the UI loop stays free to store the cookie.
    unsafe {
        view.configuration()
            .websiteDataStore()
            .httpCookieStore()
            .setCookie_completionHandler(&cookie, Some(&finished));
    }
}

#[cfg(all(feature = "desktop", windows))]
fn install_native_cookie(
    webview: tauri::webview::PlatformWebview,
    value: zeroize::Zeroizing<String>,
    sender: tokio::sync::oneshot::Sender<Result<()>>,
) {
    use crate::error::AppError;
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        COREWEBVIEW2_COOKIE_SAME_SITE_KIND_LAX, ICoreWebView2_2,
    };
    use windows_core::{Interface, PCWSTR, w};

    if sender.is_closed() {
        return;
    }
    let value = zeroize::Zeroizing::new(value.encode_utf16().chain([0]).collect::<Vec<_>>());
    // Use WebView2's domain string directly to preserve its leading dot.
    let result = unsafe {
        (|| {
            let view: ICoreWebView2_2 = webview.controller().CoreWebView2()?.cast()?;
            let manager = view.CookieManager()?;
            let cookie = manager.CreateCookie(
                w!(".ROBLOSECURITY"),
                PCWSTR(value.as_ptr()),
                w!(".roblox.com"),
                w!("/"),
            )?;
            cookie.SetIsSecure(true)?;
            cookie.SetIsHttpOnly(true)?;
            cookie.SetSameSite(COREWEBVIEW2_COOKIE_SAME_SITE_KIND_LAX)?;
            manager.AddOrUpdateCookie(&cookie)
        })()
    }
    .map_err(|_| {
        AppError::Authentication("The browser could not prepare the saved sign-in".into())
    });
    let _ = sender.send(result);
}

#[cfg(all(feature = "desktop", not(any(target_os = "macos", windows))))]
pub async fn install_account_cookie(
    window: &tauri::WebviewWindow,
    value: zeroize::Zeroizing<String>,
) -> Result<()> {
    use crate::error::AppError;
    use tauri::webview::cookie::{Cookie, SameSite};

    window
        .set_cookie(
            Cookie::build((".ROBLOSECURITY", value.to_string()))
                .domain(".roblox.com")
                .path("/")
                .secure(true)
                .http_only(true)
                .same_site(SameSite::Lax)
                .build(),
        )
        .map_err(|_| {
            AppError::Authentication("The browser could not prepare the saved sign-in".into())
        })
}

pub fn account_user_id(account: &Value) -> Option<u64> {
    account["userId"]
        .as_u64()
        .or_else(|| account["userId"].as_str()?.parse().ok())
        .filter(|identifier| *identifier > 0)
}

pub fn rotate_cookie_if_current(
    store: &mut ConfigStore,
    reference: &str,
    expected: &str,
    cookie: &str,
) -> Result<bool> {
    let saved = store.credential(reference)?;
    if saved.as_str() == cookie {
        return Ok(true);
    }
    if saved.as_str() != expected {
        return Ok(false);
    }
    store.rotate_cookie(reference, cookie)?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::paths::AppPaths;
    use serde_json::json;

    #[test]
    fn closing_a_window_cancels_its_workers_once_without_affecting_a_reopened_window() {
        let old = BrowserLifetime::default();
        let reopened = BrowserLifetime::default();
        assert!(old.begin_close());
        assert!(!old.begin_close());
        assert!(old.cancellation.is_cancelled());
        assert!(!reopened.cancellation.is_cancelled());
        assert!(reopened.begin_close());
    }

    #[test]
    fn reopening_a_stable_window_label_never_reuses_the_old_profile_directory() {
        let label = account_window_label("fixture");
        let old = temporary_profile_dir(Path::new("/fixture/data"), &label);
        let reopened = temporary_profile_dir(Path::new("/fixture/data"), &label);
        assert_ne!(old, reopened);
        assert_eq!(old.parent(), reopened.parent());
        assert!(
            old.file_name()
                .unwrap()
                .to_string_lossy()
                .starts_with(&label)
        );
    }

    #[test]
    fn browser_navigation_stays_on_secure_roblox_origins() {
        for allowed in [
            "about:blank",
            "https://www.roblox.com/home",
            "https://auth.roblox.com/",
        ] {
            assert!(allowed_navigation(&Url::parse(allowed).unwrap()));
        }
        for denied in [
            "https://roblox.com.evil.test",
            "http://www.roblox.com",
            "https://:secret@www.roblox.com",
            "https://www.roblox.com:8443",
            "file:///tmp/page.html",
            ACCOUNT_IDENTITY_URL,
            PLAY_CURRENT_SIGNAL,
            "https://users.roblox.com/v1/users/authenticated?sentraCheck=fixture#back",
            "https://users.roblox.com/v1%2Fusers/%61uthenticated/",
            "roblox-player:1+launchmode:play",
        ] {
            assert!(!allowed_navigation(&Url::parse(denied).unwrap()));
        }
    }

    #[cfg(feature = "desktop")]
    #[test]
    fn only_normal_roblox_web_pages_may_offer_a_play_confirmation() {
        assert!(can_offer_play(
            &Url::parse("https://www.roblox.com/games/42/fixture").unwrap()
        ));
        for denied in [
            "about:blank",
            ACCOUNT_IDENTITY_URL,
            "https://auth.roblox.com/",
            "https://www.roblox.com/login?returnUrl=%2Fhome",
            "https://www.roblox.com/en-us/%6cogin/step",
            "https://www.roblox.com/NewLogIn/",
            "https://www.roblox.com/signup/",
        ] {
            assert!(!can_offer_play(&Url::parse(denied).unwrap()), "{denied}");
        }
    }

    #[cfg(feature = "desktop")]
    #[test]
    fn toolbar_play_does_not_substitute_a_public_join_for_a_special_destination() {
        for page in [
            "https://www.roblox.com/games/42",
            "https://roblox.com/es/games/42/fixture",
            "https://www.roblox.com/en-us/games/42/fixture/",
        ] {
            assert_eq!(
                current_public_experience(&Url::parse(page).unwrap()),
                Some(LaunchTarget::Place {
                    place_id: 42,
                    launch_data: None
                }),
            );
        }
        for page in [
            "https://www.roblox.com/home",
            "https://www.roblox.com/games/42/fixture?privateServerLinkCode=123",
            "https://www.roblox.com/games/42/fixture#private",
            "https://www.roblox.com/games/42/fixture/servers",
            "https://www.roblox.com/games/42//",
            "https://www.roblox.com/games/9007199254740992/fixture",
            "https://www.roblox.com/unknown/games/42/fixture",
            "https://auth.roblox.com/games/42/fixture",
        ] {
            assert!(
                current_public_experience(&Url::parse(page).unwrap()).is_none(),
                "{page}"
            );
        }
    }

    #[cfg(feature = "desktop")]
    fn mock_player_url(launcher: &str) -> Url {
        let launcher: String = url::form_urlencoded::byte_serialize(launcher.as_bytes()).collect();
        Url::parse(&format!("roblox-player:1+launchmode:play+gameinfo:discard-me+browsertrackerid:discard-me+placelauncherurl:{launcher}+channel:discard-me")).unwrap()
    }

    #[cfg(feature = "desktop")]
    #[test]
    fn play_accepts_only_the_validated_destination_not_the_pages_ticket_or_flags() {
        let target = mock_player_url(
            "https://assetgame.roblox.com/game/PlaceLauncher.ashx?request=RequestGame&browserTrackerId=1&placeId=42&launchData=a%2Bb",
        );
        assert_eq!(
            browser_play_target(&target),
            Some(LaunchTarget::Place {
                place_id: 42,
                launch_data: Some("a+b".into())
            })
        );
        let job = "a0000000-b000-4000-8000-000000000000";
        let target = mock_player_url(&format!(
            "https://roblox.com/Game/PlaceLauncher.ashx?request=RequestGameJob&placeId=42&gameId={}",
            job.to_ascii_uppercase()
        ));
        assert_eq!(
            browser_play_target(&target),
            Some(LaunchTarget::Server {
                place_id: 42,
                job_id: job.into()
            })
        );
        let target = Url::parse(
            "roblox://experiences/start?placeId=42&privateServerLinkCode=33221&gameinfo=discard-me",
        )
        .unwrap();
        assert_eq!(
            browser_play_target(&target),
            Some(LaunchTarget::PrivateLink {
                place_id: 42,
                link_code: "33221".into()
            })
        );
        let target = Url::parse(&format!(
            "roblox://experiences/start?placeId=42&accessCode={job}"
        ))
        .unwrap();
        assert_eq!(
            browser_play_target(&target),
            Some(LaunchTarget::PrivateAccess {
                place_id: 42,
                access_code: job.into()
            })
        );
        let target =
            Url::parse("roblox://experiences/start?placeId=42&launchData=a+b%2Bc").unwrap();
        assert_eq!(
            browser_play_target(&target),
            Some(LaunchTarget::Place {
                place_id: 42,
                launch_data: Some("a+b+c".into())
            })
        );
    }

    #[cfg(feature = "desktop")]
    #[test]
    fn play_refuses_identity_flags_ambiguous_destinations_and_unrelated_schemes() {
        for url in [
            "roblox-studio:1+launchmode:play",
            "roblox://experiences/start?placeId=42&placeid=43",
            "roblox://experiences/start?placeId=42&userId=",
            "roblox://experiences/start?placeId=-42",
            "roblox://experiences/start?placeId=42&gameInstanceId=not-a-server",
            "roblox://experiences/start?placeId=42&gameId=not-a-server",
            "roblox://experiences/start?placeId=42&gameId=1&gameInstanceId=2",
            "roblox://experiences/start?placeId=42&privateServerAccessCode=not-a-server",
            "roblox://experiences/start?placeId=42&linkCode=12&privateServerLinkCode=12",
            "roblox://experiences/start?placeId=42&linkCode=12&accessCode=34",
            "roblox://experiences/start?placeId=42#extra",
            "roblox://navigation/share_links?placeId=42",
            "https://www.roblox.com/games/42/fixture",
        ] {
            assert!(
                browser_play_target(&Url::parse(url).unwrap()).is_none(),
                "{url}"
            );
        }
        for launcher in [
            "https://evil.test/Game/PlaceLauncher.ashx?request=RequestGame&placeId=42",
            "https://www.roblox.com.evil.test/Game/PlaceLauncher.ashx?request=RequestGame&placeId=42",
            "https://www.roblox.com/unknown?request=RequestGame&placeId=42",
            "http://www.roblox.com/Game/PlaceLauncher.ashx?request=RequestGame&placeId=42",
            "https://www.roblox.com/Game/PlaceLauncher.ashx?request=RequestFollowUser&userId=12&placeId=42",
            "https://www.roblox.com/Game/PlaceLauncher.ashx?request=RequestGame&placeId=42&gameInstanceId=a0000000-b000-4000-8000-000000000000",
            "https://www.roblox.com/Game/PlaceLauncher.ashx?placeId=42",
        ] {
            assert!(
                browser_play_target(&mock_player_url(launcher)).is_none(),
                "{launcher}"
            );
        }
        let valid = mock_player_url(
            "https://www.roblox.com/Game/PlaceLauncher.ashx?request=RequestGame&placeId=42",
        );
        let duplicate_mode = Url::parse(&format!("{}+launchmode:play", valid)).unwrap();
        assert!(browser_play_target(&duplicate_mode).is_none());
    }

    #[cfg(feature = "desktop")]
    #[test]
    fn a_verified_window_has_only_one_pending_play_until_its_permit_is_released() {
        let lifetime = Arc::new(BrowserLifetime::default());
        assert!(lifetime.try_begin_play().is_none());
        lifetime.enable_play();
        let first = lifetime.try_begin_play().unwrap();
        assert!(lifetime.try_begin_play().is_none());
        drop(first);
        let second = lifetime.try_begin_play().unwrap();
        lifetime.begin_close();
        assert!(second.cancellation().is_cancelled());
        drop(second);
        assert!(lifetime.try_begin_play().is_none());
    }

    #[test]
    fn browser_sessions_accept_parent_domain_cookies_without_accepting_lookalikes() {
        for domain in [".roblox.com", "roblox.com", ".ROBLOX.COM"] {
            assert!(is_security_cookie(
                ".ROBLOSECURITY",
                "fixture",
                Some(domain)
            ));
        }
        for domain in [
            None,
            Some("roblox.com.evil.test"),
            Some("evilroblox.com"),
            Some("www.roblox.com"),
        ] {
            assert!(!is_security_cookie(".ROBLOSECURITY", "fixture", domain));
        }
        assert!(!is_security_cookie(
            ".ROBLOSECURITY",
            "",
            Some(".roblox.com")
        ));
        assert!(!is_security_cookie("other", "fixture", Some(".roblox.com")));
    }

    #[test]
    fn browser_windows_reuse_a_stable_nonidentifying_label() {
        assert_eq!(account_window_label("one"), account_window_label("one"));
        assert_ne!(account_window_label("one"), account_window_label("two"));
        assert!(!account_window_label("a/path/with/secret").contains('/'));
    }

    #[cfg(feature = "desktop")]
    #[test]
    fn account_browser_requires_one_secure_parent_cookie_with_no_shadow() {
        use tauri::webview::cookie::Cookie;

        let parent = Cookie::build((".ROBLOSECURITY", "expected"))
            .domain(".roblox.com")
            .path("/")
            .http_only(true)
            .secure(true)
            .build();
        let other = Cookie::new("not-a-sign-in", "unrelated");
        assert_eq!(
            isolated_account_cookie([parent.clone(), other])
                .unwrap()
                .value(),
            "expected"
        );
        for shadow in [
            Cookie::build((".ROBLOSECURITY", "unexpected"))
                .domain("www.roblox.com")
                .build(),
            Cookie::build((".ROBLOSECURITY", "unexpected"))
                .domain(".roblox.com")
                .path("/games")
                .build(),
        ] {
            assert!(isolated_account_cookie([parent.clone(), shadow]).is_none());
        }
        assert!(isolated_account_cookie([Cookie::new(".ROBLOSECURITY", "expected")]).is_none());
    }

    #[cfg(feature = "desktop")]
    #[test]
    fn identity_verification_does_not_show_the_account_returned_by_roblox() {
        let mut response = super::super::http::HttpResponse {
            status: 200,
            status_text: String::new(),
            headers: Default::default(),
            body: json!({"id":8456723,"name":"PrivateUsername","displayName":"Private Nickname"})
                .to_string(),
        };
        assert!(verify_identity_response(&response, 8456723).is_ok());
        let mismatch = verify_identity_response(&response, 1)
            .unwrap_err()
            .to_string();
        assert!(mismatch.contains("different account"));
        for data in ["8456723", "PrivateUsername", "Private Nickname"] {
            assert!(!mismatch.contains(data));
        }
        response
            .headers
            .insert("rblx-challenge-id".into(), "fixture".into());
        assert!(matches!(
            verify_identity_response(&response, 8456723),
            Err(AppError::Authentication(_))
        ));
        response.headers.clear();
        for status in [302, 401, 403, 429, 503] {
            response.status = status;
            assert!(verify_identity_response(&response, 8456723).is_err());
        }
        response.status = 200;
        for body in ["<html>", "{\"id\":0}", "{\"id\":\"8456723\"}", "{}"] {
            response.body = body.into();
            assert!(verify_identity_response(&response, 8456723).is_err());
        }
    }

    #[test]
    fn only_saved_nonzero_roblox_ids_are_used_for_browser_binding() {
        assert_eq!(account_user_id(&json!({"userId":"123"})), Some(123));
        assert_eq!(account_user_id(&json!({"userId":123})), Some(123));
        for invalid in [
            json!({"id":"123"}),
            json!({"userId":"0"}),
            json!({"userId":-1}),
            json!({"userId":"wrong"}),
        ] {
            assert_eq!(account_user_id(&invalid), None);
        }
    }

    #[test]
    fn older_browser_and_http_rotations_cannot_overwrite_a_fresher_sign_in() {
        let directory = tempfile::tempdir().unwrap();
        let mut store = ConfigStore::open(AppPaths {
            data: directory.path().into(),
            roblox_logs: directory.path().join("logs"),
            legacy_configs: vec![],
            isolated: true,
        })
        .unwrap();
        let account = "sentra-account:fixture";
        store
            .save_accounts(vec![json!({"id":"fixture","cookie":"old"})])
            .unwrap();
        let pending_import = store.remember_cookie("old").unwrap();
        for reference in [account, &pending_import] {
            assert!(rotate_cookie_if_current(&mut store, reference, "old", "refreshed").unwrap());
            assert!(!rotate_cookie_if_current(&mut store, reference, "old", "late").unwrap());
            assert_eq!(store.credential(reference).unwrap().as_str(), "refreshed");
            assert!(rotate_cookie_if_current(&mut store, reference, "old", "refreshed").unwrap());
        }
    }
}
