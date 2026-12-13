use crate::error::{AppError, Result};
use windows::Win32::System::SystemInformation::GetTickCount;
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetLastInputInfo, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP,
    KEYEVENTF_SCANCODE, LASTINPUTINFO, SendInput,
};
use windows::Win32::UI::WindowsAndMessaging::{
    GetForegroundWindow, IsHungAppWindow, IsIconic, SetForegroundWindow,
};

fn last_input() -> Option<u32> {
    let mut input = LASTINPUTINFO {
        cbSize: size_of::<LASTINPUTINFO>() as u32,
        dwTime: 0,
    };
    unsafe { GetLastInputInfo(&mut input) }
        .as_bool()
        .then_some(input.dwTime)
}

pub fn idle_millis() -> Option<u64> {
    Some(u64::from(
        unsafe { GetTickCount() }.wrapping_sub(last_input()?),
    ))
}

pub fn press(pid: u32, allowed: impl Fn() -> bool) -> Result<bool> {
    let original_input = last_input();
    if !allowed() || !idle_millis().is_some_and(|millis| millis >= super::IDLE_MILLIS) {
        return Ok(false);
    }
    let window = super::super::windows::find_window(pid)?;
    if unsafe { IsIconic(window) }.as_bool() || unsafe { IsHungAppWindow(window) }.as_bool() {
        return Ok(false);
    }
    let previous = unsafe { GetForegroundWindow() };
    if !allowed() || original_input.is_none() || last_input() != original_input {
        return Ok(false);
    }
    if previous != window && !unsafe { SetForegroundWindow(window) }.as_bool() {
        return Ok(false);
    }
    let focused = || unsafe { GetForegroundWindow() } == window;
    let mut sent = false;
    let mut ours = original_input;
    if allowed() && original_input.is_some() && last_input() == original_input && focused() {
        let down = INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wScan: 0x64,
                    dwFlags: KEYEVENTF_SCANCODE,
                    ..Default::default()
                },
            },
        };
        let up = INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wScan: 0x64,
                    dwFlags: KEYEVENTF_SCANCODE | KEYEVENTF_KEYUP,
                    ..Default::default()
                },
            },
        };
        let count = unsafe { SendInput(&[down, up], size_of::<INPUT>() as i32) };
        ours = last_input();
        sent = count == 2;
        if count == 1 && focused() {
            unsafe { SendInput(&[up], size_of::<INPUT>() as i32) };
            ours = last_input();
        }
    }
    if previous != window && !previous.is_invalid() && focused() && last_input() == ours {
        unsafe {
            let _ = SetForegroundWindow(previous);
        };
    }
    if !sent && focused() && last_input() == original_input {
        return Err(AppError::PermissionDenied(
            "Windows did not allow anti-AFK input to the tracked client".into(),
        ));
    }
    Ok(sent)
}
