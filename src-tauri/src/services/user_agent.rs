use serde_json::{Value, json};

pub const USER_AGENTS: [&str; 4] = [
    "Mozilla/5.0 Sentra/2.0 Roblox Desktop Manager",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:132.0) Gecko/20100101 Firefox/132.0",
];

pub fn snapshot(settings: &Value, now: i64) -> Value {
    let settings = &settings["userAgentSettings"];
    let selected =
        settings["currentUserAgentIndex"].as_u64().unwrap_or(0) % USER_AGENTS.len() as u64;
    let automatic = settings["autoSwapUserAgent"].as_bool().unwrap_or(false);
    let interval = settings["autoSwapIntervalMinutes"]
        .as_u64()
        .unwrap_or(30)
        .clamp(1, 1440);
    let started = settings["selectedAt"].as_i64().unwrap_or(now);
    let elapsed = now.saturating_sub(started).max(0) as u64;
    let index = ((selected
        + if automatic {
            elapsed / (interval * 60_000)
        } else {
            0
        })
        % USER_AGENTS.len() as u64) as usize;
    json!({"currentUserAgent":USER_AGENTS[index],"currentIndex":index,"autoSwapEnabled":automatic,"autoSwapIntervalMinutes":interval,"agents":USER_AGENTS})
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rotation_is_bounded_and_needs_no_background_timer() {
        let settings = json!({"userAgentSettings":{"currentUserAgentIndex":1,"autoSwapUserAgent":true,"autoSwapIntervalMinutes":2,"selectedAt":1000}});
        assert_eq!(snapshot(&settings, 1000)["currentIndex"], 1);
        assert_eq!(snapshot(&settings, 121000)["currentIndex"], 2);
        assert_eq!(snapshot(&settings, 481000)["currentIndex"], 1);
        assert_eq!(snapshot(&settings, 0)["currentIndex"], 1);
    }

    #[test]
    fn invalid_saved_values_cannot_create_arbitrary_headers() {
        let settings = json!({"userAgentSettings":{"currentUserAgentIndex":99999,"autoSwapIntervalMinutes":0,"currentUserAgent":"unsafe\r\nheader"}});
        let state = snapshot(&settings, 0);
        assert_eq!(state["autoSwapIntervalMinutes"], 1);
        assert!(USER_AGENTS.contains(&state["currentUserAgent"].as_str().unwrap()));
    }
}
