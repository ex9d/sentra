use crate::error::{AppError, Result};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Frame {
    pub left: i32,
    pub top: i32,
    pub width: i32,
    pub height: i32,
}

#[derive(Clone, Copy, Debug, Default)]
pub struct Size {
    pub width: u32,
    pub height: u32,
}

pub fn layout(
    count: usize,
    bounds: Frame,
    pattern: &str,
    spacing: u32,
    columns: Option<u32>,
    size: Size,
) -> Result<Vec<Frame>> {
    if count > 50
        || spacing > 64
        || columns.is_some_and(|value| value == 0 || value > 16)
        || !["grid", "rows", "columns", "cascade"].contains(&pattern)
        || !(200..=16_384).contains(&bounds.width)
        || !(150..=16_384).contains(&bounds.height)
        || bounds.left.checked_add(bounds.width).is_none()
        || bounds.top.checked_add(bounds.height).is_none()
        || (size.width != 0 && !(200..=3840).contains(&size.width))
        || (size.height != 0 && !(150..=2160).contains(&size.height))
    {
        return Err(AppError::InvalidInput(
            "Invalid client-window layout".into(),
        ));
    }
    if count == 0 {
        return Ok(vec![]);
    }
    let columns = match pattern {
        "rows" => 1,
        "columns" => count,
        _ => columns
            .map(|value| value as usize)
            .unwrap_or_else(|| (count as f64).sqrt().ceil() as usize)
            .min(count),
    };
    let rows = count.div_ceil(columns);
    let gap = spacing as i32;
    let max_offset = count.saturating_sub(1).min(7) as i32 * 28;
    let cell_width = if pattern == "cascade" {
        bounds.width - gap * 2 - max_offset
    } else {
        (bounds.width - gap * (columns as i32 + 1)) / columns as i32
    };
    let cell_height = if pattern == "cascade" {
        bounds.height - gap * 2 - max_offset
    } else {
        (bounds.height - gap * (rows as i32 + 1)) / rows as i32
    };
    if cell_width < 200 || cell_height < 150 {
        return Err(AppError::InvalidInput("Too many clients for this display layout. Choose fewer clients or a different pattern.".into()));
    }
    let width = if size.width == 0 {
        cell_width
    } else {
        (size.width as i32).min(cell_width)
    };
    let height = if size.height == 0 {
        cell_height
    } else {
        (size.height as i32).min(cell_height)
    };
    Ok((0..count)
        .map(|index| {
            if pattern == "cascade" {
                let offset = (index % 8) as i32 * 28;
                Frame {
                    left: bounds.left + gap + offset,
                    top: bounds.top + gap + offset,
                    width,
                    height,
                }
            } else {
                Frame {
                    left: bounds.left + gap + (index % columns) as i32 * (cell_width + gap),
                    top: bounds.top + gap + (index / columns) as i32 * (cell_height + gap),
                    width,
                    height,
                }
            }
        })
        .collect())
}

#[cfg(target_os = "macos")]
pub fn apply(pid: u32, frame: Option<Frame>) -> Result<()> {
    let script = "on run arguments\nset targetPid to (item 1 of arguments) as integer\ntell application \"System Events\"\nset matchingProcesses to every application process whose unix id is targetPid\nif (count matchingProcesses) is 0 then error \"The client has exited\"\nset targetProcess to item 1 of matchingProcesses\nif (count arguments) is 1 then\nset frontmost of targetProcess to true\nelse\nif (count windows of targetProcess) is 0 then error \"The client has no visible window\"\nset position of window 1 of targetProcess to {(item 2 of arguments) as integer, (item 3 of arguments) as integer}\nset size of window 1 of targetProcess to {(item 4 of arguments) as integer, (item 5 of arguments) as integer}\nend if\nend tell\nend run";
    let mut arguments = vec![pid.to_string()];
    if let Some(frame) = frame {
        arguments.extend([
            frame.left.to_string(),
            frame.top.to_string(),
            frame.width.to_string(),
            frame.height.to_string(),
        ]);
    }
    run_applescript(script, &arguments)
}

#[cfg(target_os = "macos")]
fn run_applescript(script: &str, arguments: &[String]) -> Result<()> {
    let mut command = std::process::Command::new("/usr/bin/osascript");
    command.arg("-e").arg(script).arg("--").args(arguments);
    command
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());
    let mut child = command.spawn()?;
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(30);
    loop {
        if let Some(status) = child.try_wait()? {
            return if status.success() {
                Ok(())
            } else {
                Err(AppError::PermissionDenied("Allow Sentra in System Settings → Privacy & Security → Accessibility and Automation, and make sure the Roblox window is visible.".into()))
            };
        }
        if std::time::Instant::now() >= deadline {
            let _ = child.kill();
            let _ = child.wait();
            return Err(AppError::PermissionDenied("Client-window control timed out. Check Sentra's Accessibility and Automation permissions.".into()));
        }
        std::thread::sleep(std::time::Duration::from_millis(25));
    }
}

#[cfg(windows)]
pub(crate) fn find_window(pid: u32) -> Result<windows::Win32::Foundation::HWND> {
    use windows::Win32::Foundation::{HWND, LPARAM};
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetWindowThreadProcessId, IsWindowVisible,
    };
    use windows::core::BOOL;
    struct Search {
        pid: u32,
        window: Option<HWND>,
    }
    unsafe extern "system" fn visit(window: HWND, parameter: LPARAM) -> BOOL {
        let search = unsafe { &mut *(parameter.0 as *mut Search) };
        let mut owner = 0;
        unsafe {
            GetWindowThreadProcessId(window, Some(&mut owner));
        }
        if owner == search.pid && unsafe { IsWindowVisible(window) }.as_bool() {
            search.window = Some(window);
            return BOOL(0);
        }
        BOOL(1)
    }
    let mut search = Search { pid, window: None };
    unsafe {
        let _ = EnumWindows(Some(visit), LPARAM(&mut search as *mut Search as isize));
    }
    search
        .window
        .ok_or_else(|| AppError::InvalidInput("The client has no visible window".into()))
}

#[cfg(windows)]
pub fn apply(pid: u32, frame: Option<Frame>) -> Result<()> {
    use windows::Win32::UI::WindowsAndMessaging::{
        SW_RESTORE, SWP_NOACTIVATE, SWP_NOZORDER, SetForegroundWindow, SetWindowPos, ShowWindow,
    };
    let window = find_window(pid)?;
    unsafe {
        let _ = ShowWindow(window, SW_RESTORE);
        if let Some(frame) = frame {
            SetWindowPos(
                window,
                None,
                frame.left,
                frame.top,
                frame.width,
                frame.height,
                SWP_NOACTIVATE | SWP_NOZORDER,
            )
            .map_err(|_| {
                AppError::PermissionDenied("Windows could not reposition the client".into())
            })?;
        } else if !SetForegroundWindow(window).as_bool() {
            return Err(AppError::PermissionDenied(
                "Windows did not allow the client to take focus".into(),
            ));
        }
    }
    Ok(())
}

#[cfg(not(any(target_os = "macos", windows)))]
pub fn apply(_pid: u32, _frame: Option<Frame>) -> Result<()> {
    Err(AppError::Unsupported(
        "Client window management is supported on macOS and Windows".into(),
    ))
}

#[cfg(target_os = "macos")]
pub fn set_minimized(pid: u32, minimized: bool) -> Result<()> {
    let script = "on run arguments\nset targetPid to (item 1 of arguments) as integer\nset shouldMinimize to (item 2 of arguments) is \"true\"\ntell application \"System Events\"\nset matchingProcesses to every application process whose unix id is targetPid\nif (count matchingProcesses) is 0 then error \"The client has exited\"\nset targetProcess to item 1 of matchingProcesses\nif (count windows of targetProcess) is 0 then error \"The client has no window\"\nset value of attribute \"AXMinimized\" of window 1 of targetProcess to shouldMinimize\nend tell\nend run";
    run_applescript(script, &[pid.to_string(), minimized.to_string()])
}

#[cfg(windows)]
pub fn set_minimized(pid: u32, minimized: bool) -> Result<()> {
    use windows::Win32::UI::WindowsAndMessaging::{SW_MINIMIZE, SW_SHOWNOACTIVATE, ShowWindow};
    let window = find_window(pid)?;
    unsafe {
        let _ = ShowWindow(
            window,
            if minimized {
                SW_MINIMIZE
            } else {
                SW_SHOWNOACTIVATE
            },
        );
    };
    Ok(())
}

#[cfg(not(any(target_os = "macos", windows)))]
pub fn set_minimized(_pid: u32, _minimized: bool) -> Result<()> {
    Err(AppError::Unsupported(
        "Client window management is supported on macOS and Windows".into(),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tiling_is_bounded_and_respects_spacing() {
        let bounds = Frame {
            left: -1920,
            top: 30,
            width: 1920,
            height: 1050,
        };
        let frames = layout(4, bounds, "grid", 10, None, Size::default()).unwrap();
        assert_eq!(frames.len(), 4);
        for frame in frames {
            assert!(frame.left >= bounds.left);
            assert!(frame.top >= bounds.top);
            assert!(frame.left + frame.width <= bounds.left + bounds.width);
            assert!(frame.top + frame.height <= bounds.top + bounds.height);
        }
        assert!(layout(4, bounds, "shell", 10, None, Size::default()).is_err());
        assert!(layout(51, bounds, "grid", 10, None, Size::default()).is_err());
        assert!(layout(1, bounds, "grid", 10000, None, Size::default()).is_err());
    }

    #[test]
    fn custom_dimensions_and_cascades_never_leave_the_display() {
        let bounds = Frame {
            left: -1920,
            top: 30,
            width: 1920,
            height: 1050,
        };
        for pattern in ["grid", "rows", "columns", "cascade"] {
            let frames = layout(
                4,
                bounds,
                pattern,
                12,
                None,
                Size {
                    width: 320,
                    height: 200,
                },
            )
            .unwrap();
            for frame in frames {
                assert_eq!((frame.width, frame.height), (320, 200));
                assert!(frame.left >= bounds.left && frame.top >= bounds.top);
                assert!(frame.left + frame.width <= bounds.left + bounds.width);
                assert!(frame.top + frame.height <= bounds.top + bounds.height);
            }
        }
        let frames = layout(
            50,
            bounds,
            "cascade",
            12,
            None,
            Size {
                width: 3840,
                height: 2160,
            },
        )
        .unwrap();
        for frame in frames {
            assert!(frame.left + frame.width <= 0 && frame.top + frame.height <= 1080);
        }
        for size in [
            Size {
                width: 1,
                height: 0,
            },
            Size {
                width: 0,
                height: 1,
            },
            Size {
                width: u32::MAX,
                height: 0,
            },
        ] {
            assert!(layout(1, bounds, "grid", 0, None, size).is_err());
        }
    }
}
