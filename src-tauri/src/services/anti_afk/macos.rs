use crate::error::{AppError, Result};
use core_foundation::number::CFNumber;
use core_foundation::string::CFString;
use core_graphics::event::{CGEvent, CGEventFlags};
use core_graphics::event_source::{CGEventSource, CGEventSourceStateID};
use objc2_app_kit::{NSApplicationActivationOptions, NSRunningApplication, NSWorkspace};
use std::time::Duration;

#[link(name = "ApplicationServices", kind = "framework")]
unsafe extern "C" {
    fn AXIsProcessTrusted() -> bool;
}

#[link(name = "CoreGraphics", kind = "framework")]
unsafe extern "C" {
    fn CGEventSourceSecondsSinceLastEventType(state: i32, event: u32) -> f64;
}

pub fn idle_millis() -> Option<u64> {
    let seconds = unsafe { CGEventSourceSecondsSinceLastEventType(1, u32::MAX) };
    (seconds.is_finite() && seconds >= 0.0).then_some((seconds * 1000.0) as u64)
}

fn has_visible_window(pid: u32) -> bool {
    use core_graphics::window::{
        create_description_from_array, create_window_list, kCGNullWindowID,
        kCGWindowListExcludeDesktopElements, kCGWindowListOptionOnScreenOnly,
    };
    let Some(identifiers) = create_window_list(
        kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements,
        kCGNullWindowID,
    ) else {
        return false;
    };
    let Some(windows) = create_description_from_array(identifiers) else {
        return false;
    };
    let owner_key = CFString::from_static_string("kCGWindowOwnerPID");
    let layer_key = CFString::from_static_string("kCGWindowLayer");
    windows.iter().any(|window| {
        let owner = window
            .find(&owner_key)
            .and_then(|value| value.downcast::<CFNumber>())
            .and_then(|number| number.to_i64());
        let layer = window
            .find(&layer_key)
            .and_then(|value| value.downcast::<CFNumber>())
            .and_then(|number| number.to_i64());
        owner == Some(i64::from(pid)) && layer == Some(0)
    })
}

pub fn press(pid: u32, allowed: impl Fn() -> bool) -> Result<bool> {
    if !allowed() || !idle_millis().is_some_and(|millis| millis >= super::IDLE_MILLIS) {
        return Ok(false);
    }
    if !unsafe { AXIsProcessTrusted() } {
        return Err(AppError::PermissionDenied(
            "Anti-AFK needs Sentra enabled in System Settings → Privacy & Security → Accessibility"
                .into(),
        ));
    }
    let application = NSRunningApplication::runningApplicationWithProcessIdentifier(pid as i32)
        .ok_or_else(|| AppError::InvalidInput("The tracked Roblox client has exited".into()))?;
    if application.isHidden() || !has_visible_window(pid) {
        return Ok(false);
    }
    let workspace = NSWorkspace::sharedWorkspace();
    let Some(previous) = workspace.frontmostApplication() else {
        return Ok(false);
    };
    let source = CGEventSource::new(CGEventSourceStateID::Private)
        .map_err(|_| AppError::Internal("Could not create a client input source".into()))?;
    let down = CGEvent::new_keyboard_event(source.clone(), 105, true)
        .map_err(|_| AppError::Internal("Could not create F13 input".into()))?;
    let up = CGEvent::new_keyboard_event(source, 105, false)
        .map_err(|_| AppError::Internal("Could not create F13 release".into()))?;
    down.set_flags(CGEventFlags::empty());
    up.set_flags(CGEventFlags::empty());
    if !allowed() || !idle_millis().is_some_and(|millis| millis >= super::IDLE_MILLIS) {
        return Ok(false);
    }
    if previous.processIdentifier() != pid as i32 {
        if !application.activateWithOptions(NSApplicationActivationOptions::empty()) {
            return Ok(false);
        }
        std::thread::sleep(Duration::from_millis(150));
    }
    let still_idle = || idle_millis().is_some_and(|millis| millis >= super::IDLE_MILLIS);
    let focused = || {
        workspace
            .frontmostApplication()
            .is_some_and(|front| front.processIdentifier() == pid as i32)
    };
    let sent = allowed() && still_idle() && focused();
    if sent {
        down.post_to_pid(pid as i32);
        std::thread::sleep(Duration::from_millis(40));
        up.post_to_pid(pid as i32);
    }
    if focused() && still_idle() && previous.processIdentifier() != pid as i32 {
        previous.activateWithOptions(NSApplicationActivationOptions::empty());
    }
    Ok(sent)
}
