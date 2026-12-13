use crate::error::{AppError, Result};

pub fn idle_millis() -> Option<u64> {
    None
}

pub fn press(_pid: u32, _allowed: impl Fn() -> bool) -> Result<bool> {
    Err(AppError::PermissionDenied(
        "Anti-AFK is available on macOS and Windows".into(),
    ))
}
