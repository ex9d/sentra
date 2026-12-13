//! Safe, bounded adapter around the operating-system-only C ABI.
use crate::abi::*;
use std::ffi::{c_char, c_void, CStr};

#[cfg(test)]
use crate::fake::*;

pub(crate) type Result<T> = std::result::Result<T, String>;
pub(crate) fn error_result(code: i32, error: &[c_char; 512]) -> Result<()> {
    if code == 0 {
        Ok(())
    } else {
        let text = unsafe { CStr::from_ptr(error.as_ptr()) }
            .to_string_lossy()
            .into_owned();
        Err(if text.is_empty() {
            "The native operating-system adapter failed".into()
        } else {
            text
        })
    }
}
pub(crate) fn capabilities(request: bool) -> Result<SMCapabilities> {
    let mut out = SMCapabilities::default();
    if unsafe { sp_capabilities(request as u32, &mut out) } != 0 {
        return Err("The native capabilities are unavailable".into());
    }
    Ok(out)
}
pub(crate) fn inspect(target: SMTarget) -> Result<SPWindowInfo> {
    let mut out = SPWindowInfo::default();
    let mut error = [0; 512];
    error_result(
        unsafe { sp_inspect(target, &mut out, error.as_mut_ptr(), error.len()) },
        &error,
    )?;
    Ok(out)
}
pub(crate) fn focus(target: SMTarget) -> Result<()> {
    let mut error = [0; 512];
    error_result(
        unsafe { sp_focus(target, error.as_mut_ptr(), error.len()) },
        &error,
    )
}
pub(crate) fn send(target: SMTarget, event: &SPInputEvent, cleanup: bool) -> Result<()> {
    let mut error = [0; 512];
    let code = unsafe {
        if cleanup {
            sp_release(target, event, error.as_mut_ptr(), error.len())
        } else {
            sp_send(target, event, error.as_mut_ptr(), error.len())
        }
    };
    error_result(code, &error)
}
pub(crate) fn now() -> u64 {
    unsafe { sp_monotonic_us() }
}
pub(crate) fn emergency() -> bool {
    unsafe { sp_emergency_requested() != 0 }
}
pub(crate) fn shutdown() {
    unsafe { sp_shutdown() }
}
pub(crate) fn record_begin(
    target: SMTarget,
    callback: RecordCallback,
    opaque: *mut c_void,
) -> Result<()> {
    let mut error = [0; 512];
    error_result(
        unsafe { sp_record_begin(target, callback, opaque, error.as_mut_ptr(), error.len()) },
        &error,
    )
}
/// The shim drains callbacks before returning, allowing Rust to free its token.
pub(crate) fn record_stop() {
    unsafe { sp_record_stop() }
}

pub(crate) struct Captured {
    pub metadata: SMFrame,
    pub pixels: Vec<u8>,
}
pub(crate) fn query_capture(target: SMTarget) -> Result<(SMFrame, usize)> {
    let mut frame = SMFrame::default();
    let mut bytes = 0;
    let mut error = [0; 512];
    error_result(
        unsafe {
            sp_capture(
                target,
                &mut frame,
                std::ptr::null_mut(),
                0,
                &mut bytes,
                error.as_mut_ptr(),
                error.len(),
            )
        },
        &error,
    )?;
    validate_size(&frame, bytes)?;
    Ok((frame, bytes))
}
fn validate_size(frame: &SMFrame, bytes: usize) -> Result<()> {
    if frame.width == 0
        || frame.height == 0
        || frame.width > 8192
        || frame.height > 8192
        || frame.stride < frame.width * 4
        || frame.stride > 8192 * 4
        || bytes < frame.stride as usize * frame.height as usize
        || bytes > 8192 * 8192 * 4
    {
        return Err("The capture backend returned an invalid frame".into());
    }
    Ok(())
}
pub(crate) fn capture(target: SMTarget) -> Result<Captured> {
    // A resize between metadata and acquisition is retried once with the new
    // bounded allocation. The query itself does not acquire screen pixels.
    let (mut frame, mut required) = query_capture(target)?;
    let mut pixels = vec![0; required];
    for attempt in 0..2 {
        let mut error = [0; 512];
        let code = unsafe {
            sp_capture(
                target,
                &mut frame,
                pixels.as_mut_ptr(),
                pixels.len(),
                &mut required,
                error.as_mut_ptr(),
                error.len(),
            )
        };
        validate_size(&frame, required)?;
        if code == 0 {
            if required > pixels.len() {
                return Err("The capture backend exceeded its output buffer".into());
            }
            pixels.truncate(required);
            let timestamp_us = frame.timestamp_ns / 1000;
            let now = now();
            if frame.window != target.window {
                return Err("The capture frame belongs to a different window".into());
            }
            if timestamp_us == 0 || now < timestamp_us || now - timestamp_us > 2_000_000 {
                return Err("The capture frame is stale. No image decision was made.".into());
            }
            return Ok(Captured {
                metadata: frame,
                pixels,
            });
        }
        if attempt == 0 && required > pixels.len() {
            pixels.resize(required, 0);
        } else {
            error_result(code, &error)?;
        }
    }
    Err("The capture window resized. Retry with the new frame size.".into())
}
