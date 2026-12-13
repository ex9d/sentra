#![allow(non_snake_case)]
//! Stable C ABI for Sentra's Rust execution engine. Callers must supply valid,
//! aligned buffers for pointer arguments as documented in sentra_macro.h.
mod abi;
mod engine;
#[cfg(test)]
mod fake;
mod platform;
#[cfg(test)]
mod tests;
#[cfg(not(test))]
use abi::*;
pub use abi::{
    SMAction, SMCapabilities, SMDetection, SMFrame, SMInferenceFrame, SMStatus, SMTarget,
};
#[cfg(test)]
use fake::*;
use std::ffi::{c_char, c_int};

fn copy_text(output: &mut [c_char], message: &str) {
    if output.is_empty() {
        return;
    }
    let length = message.len().min(output.len() - 1);
    for (destination, byte) in output[..length].iter_mut().zip(message.as_bytes()) {
        *destination = *byte as c_char;
    }
    output[length] = 0;
}
unsafe fn write_error(output: *mut c_char, capacity: usize, message: &str) {
    if !output.is_null() && capacity > 0 {
        copy_text(std::slice::from_raw_parts_mut(output, capacity), message);
    }
}
fn guard<T>(work: impl FnOnce() -> platform::Result<T>) -> platform::Result<T> {
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(work))
        .unwrap_or_else(|_| Err("The native macro runtime stopped unexpectedly".into()))
}
unsafe fn result_code(
    error: *mut c_char,
    capacity: usize,
    work: impl FnOnce() -> platform::Result<()>,
) -> c_int {
    match guard(work) {
        Ok(()) => {
            write_error(error, capacity, "");
            0
        }
        Err(message) => {
            write_error(error, capacity, &message);
            -1
        }
    }
}
unsafe fn result_id(
    error: *mut c_char,
    capacity: usize,
    work: impl FnOnce() -> platform::Result<u64>,
) -> u64 {
    match guard(work) {
        Ok(id) => {
            write_error(error, capacity, "");
            id
        }
        Err(message) => {
            write_error(error, capacity, &message);
            0
        }
    }
}
#[no_mangle]
pub extern "C" fn sm_abi_version() -> u32 {
    1
}
#[no_mangle]
/// # Safety
/// A non-null `out` must point to a writable, aligned `SMCapabilities`.
pub unsafe extern "C" fn sm_capabilities(out: *mut SMCapabilities) -> c_int {
    if out.is_null() {
        return -1;
    }
    match guard(|| platform::capabilities(false)) {
        Ok(capabilities) => {
            *out = capabilities;
            0
        }
        Err(_) => -1,
    }
}
/// Explicit user action only. No other runtime path requests permissions.
/// # Safety
/// A non-null `out` must point to a writable, aligned `SMCapabilities`.
#[no_mangle]
pub unsafe extern "C" fn sm_request_permissions(out: *mut SMCapabilities) -> c_int {
    if out.is_null() {
        return -1;
    }
    match guard(|| platform::capabilities(true)) {
        Ok(capabilities) => {
            *out = capabilities;
            0
        }
        Err(_) => -1,
    }
}
#[no_mangle]
/// # Safety
/// A non-null error buffer must be writable for `capacity` bytes.
pub unsafe extern "C" fn sm_context_create(
    target: SMTarget,
    error: *mut c_char,
    capacity: usize,
) -> u64 {
    result_id(error, capacity, || engine::create(target))
}
#[no_mangle]
/// # Safety
/// A non-null error buffer must be writable for `capacity` bytes.
pub unsafe extern "C" fn sm_context_destroy(
    context: u64,
    error: *mut c_char,
    capacity: usize,
) -> c_int {
    result_code(error, capacity, || engine::destroy(context))
}
#[no_mangle]
/// Explicit user Start/focus action only. Does not request permissions or input.
/// # Safety
/// A non-null error buffer must be writable for `capacity` bytes.
pub unsafe extern "C" fn sm_focus(context: u64, error: *mut c_char, capacity: usize) -> c_int {
    result_code(error, capacity, || engine::focus(context))
}
#[no_mangle]
/// # Safety
/// `actions` must contain `count` readable, aligned actions. A non-null error
/// buffer must be writable for `capacity` bytes and must not overlap actions.
pub unsafe extern "C" fn sm_start(
    context: u64,
    actions: *const SMAction,
    count: usize,
    loops: u32,
    speed: f64,
    error: *mut c_char,
    capacity: usize,
) -> c_int {
    result_code(error, capacity, || {
        if actions.is_null() || count == 0 || count > engine::MAX_ACTIONS {
            return Err("A macro needs between 1 and 100000 actions".into());
        }
        let actions = std::slice::from_raw_parts(actions, count).to_vec();
        engine::start(context, actions, loops, speed)
    })
}
#[no_mangle]
/// # Safety
/// A non-null error buffer must be writable for `capacity` bytes.
pub unsafe extern "C" fn sm_control(
    context: u64,
    command: u32,
    error: *mut c_char,
    capacity: usize,
) -> c_int {
    result_code(error, capacity, || engine::control(context, command))
}
#[no_mangle]
pub extern "C" fn sm_emergency_stop() {
    let _ = guard(|| {
        engine::emergency_stop();
        Ok(())
    });
}
#[no_mangle]
pub extern "C" fn sm_shutdown() {
    let _ = guard(|| {
        engine::shutdown();
        Ok(())
    });
}
#[no_mangle]
/// # Safety
/// Non-null outputs must be writable and aligned for their declared types;
/// the error buffer must contain `capacity` bytes and must not overlap `out`.
pub unsafe extern "C" fn sm_status(
    context: u64,
    out: *mut SMStatus,
    error: *mut c_char,
    capacity: usize,
) -> c_int {
    result_code(error, capacity, || {
        if out.is_null() {
            return Err("Missing macro status output".into());
        }
        *out = engine::status(context)?;
        Ok(())
    })
}
#[no_mangle]
/// # Safety
/// A non-null error buffer must be writable for `capacity` bytes.
pub unsafe extern "C" fn sm_record_begin(
    context: u64,
    error: *mut c_char,
    capacity: usize,
) -> c_int {
    result_code(error, capacity, || engine::record_begin(context))
}
#[no_mangle]
/// # Safety
/// `count` must be writable and aligned. A non-null `actions` buffer must hold
/// `action_capacity` aligned actions. The optional error buffer must contain
/// `capacity` writable bytes. Output buffers must not overlap one another.
pub unsafe extern "C" fn sm_record_end(
    context: u64,
    actions: *mut SMAction,
    action_capacity: usize,
    count: *mut usize,
    error: *mut c_char,
    capacity: usize,
) -> c_int {
    result_code(error, capacity, || {
        if count.is_null() {
            return Err("Missing recording count output".into());
        }
        let recorded = engine::record_end(context)?;
        *count = recorded.len();
        if !actions.is_null() {
            if action_capacity < recorded.len() {
                return Err("The recording output buffer is too small".into());
            }
            std::ptr::copy_nonoverlapping(recorded.as_ptr(), actions, recorded.len());
        }
        Ok(())
    })
}
#[no_mangle]
/// # Safety
/// Metadata/count outputs must be writable and aligned. Non-null `pixels`
/// must hold `pixel_capacity` bytes. The optional error buffer must hold
/// `capacity` writable bytes. Output buffers must not overlap one another.
pub unsafe extern "C" fn sm_capture(
    context: u64,
    frame: *mut SMFrame,
    pixels: *mut u8,
    pixel_capacity: usize,
    required: *mut usize,
    error: *mut c_char,
    capacity: usize,
) -> c_int {
    result_code(error, capacity, || {
        if frame.is_null() || required.is_null() {
            return Err("Missing frame metadata output".into());
        }
        if pixels.is_null() {
            let (metadata, bytes) = engine::query_capture(context)?;
            *frame = metadata;
            *required = bytes;
            return Ok(());
        }
        let captured = engine::capture(context)?;
        *frame = captured.metadata;
        *required = captured.pixels.len();
        if pixel_capacity < *required {
            return Err("The capture window resized. Retry with the new frame size.".into());
        }
        std::ptr::copy_nonoverlapping(captured.pixels.as_ptr(), pixels, *required);
        Ok(())
    })
}
#[no_mangle]
/// # Safety
/// `bgra` must contain at least `(height-1)*stride + width*4` readable bytes.
/// The optional error buffer must hold `capacity` writable bytes and must not
/// overlap the input pixels.
pub unsafe extern "C" fn sm_template_create(
    bgra: *const u8,
    width: u32,
    height: u32,
    stride: u32,
    error: *mut c_char,
    capacity: usize,
) -> u64 {
    result_id(error, capacity, || {
        if bgra.is_null()
            || width == 0
            || height == 0
            || width > 2048
            || height > 2048
            || stride < width * 4
        {
            return Err("Use a BGRA image template between 1 and 2048 pixels per dimension".into());
        }
        let bytes = (height as usize - 1)
            .checked_mul(stride as usize)
            .and_then(|offset| offset.checked_add(width as usize * 4))
            .filter(|size| *size <= isize::MAX as usize)
            .ok_or("The image template buffer size is invalid")?;
        engine::template_create(
            std::slice::from_raw_parts(bgra, bytes),
            width,
            height,
            stride,
        )
    })
}
#[no_mangle]
pub extern "C" fn sm_template_destroy(template: u64) {
    let _ = guard(|| {
        engine::template_destroy(template);
        Ok(())
    });
}
#[no_mangle]
/// # Safety
/// Non-null score/frame outputs must be writable and aligned. The optional
/// error buffer must hold `capacity` writable bytes; outputs must not overlap.
pub unsafe extern "C" fn sm_template_match(
    context: u64,
    template: u64,
    x: i32,
    y: i32,
    score: *mut f64,
    frame: *mut SMFrame,
    error: *mut c_char,
    capacity: usize,
) -> c_int {
    result_code(error, capacity, || {
        if score.is_null() || frame.is_null() {
            return Err("Missing image-match output".into());
        }
        let (matched, metadata) = engine::template_match(context, template, x, y)?;
        *score = matched;
        *frame = metadata;
        Ok(())
    })
}
// ONNX remains an optional native adapter; scheduling and image ownership stay
// in Rust. Forwarders preserve the public API consumed by the app bridge.
#[no_mangle]
pub extern "C" fn sm_inference_available() -> c_int {
    guard(|| Ok(unsafe { sp_inference_available() })).unwrap_or(0)
}
#[no_mangle]
/// # Safety
/// Non-null input strings must be readable and NUL terminated. The optional
/// error buffer must hold `capacity` writable bytes and not overlap inputs.
pub unsafe extern "C" fn sm_model_load(
    path: *const c_char,
    sha256: *const c_char,
    width: u32,
    height: u32,
    classes: u32,
    objectness: u32,
    confidence: f32,
    nms: f32,
    error: *mut c_char,
    capacity: usize,
) -> u64 {
    match std::panic::catch_unwind(|| {
        sp_model_load(
            path, sha256, width, height, classes, objectness, confidence, nms, error, capacity,
        )
    }) {
        Ok(id) => id,
        Err(_) => {
            write_error(error, capacity, "The native model loader failed");
            0
        }
    }
}
#[no_mangle]
pub extern "C" fn sm_model_destroy(model: u64) {
    let _ = guard(|| {
        unsafe { sp_model_destroy(model) };
        Ok(())
    });
}
#[no_mangle]
/// # Safety
/// Pixels must contain `height*stride` readable bytes. Non-null detections
/// must hold `detection_capacity` aligned entries; count/frame must be writable
/// and aligned. The optional error buffer must hold `capacity` writable bytes.
/// Writable outputs must not overlap one another or the input image.
pub unsafe extern "C" fn sm_infer(
    model: u64,
    bgra: *const u8,
    width: u32,
    height: u32,
    stride: u32,
    client_id: u64,
    timestamp_ns: u64,
    detections: *mut SMDetection,
    detection_capacity: usize,
    count: *mut usize,
    frame: *mut SMInferenceFrame,
    error: *mut c_char,
    capacity: usize,
) -> c_int {
    match std::panic::catch_unwind(|| {
        sp_infer(
            model,
            bgra,
            width,
            height,
            stride,
            client_id,
            timestamp_ns,
            detections,
            detection_capacity,
            count,
            frame,
            error,
            capacity,
        )
    }) {
        Ok(code) => code,
        Err(_) => {
            write_error(error, capacity, "The native detector failed");
            -1
        }
    }
}
