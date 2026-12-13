//! Deterministic adapter for Rust regression tests. No physical input, screen
//! capture, permission prompts, or game interaction is performed here.
use crate::abi::*;
use std::{
    ffi::{c_char, c_void},
    sync::{Condvar, Mutex, MutexGuard, OnceLock},
    time::Instant,
};

pub(crate) static TEST_SERIAL: Mutex<()> = Mutex::new(());
#[derive(Clone, Copy)]
struct Callback {
    callback: RecordCallback,
    opaque: usize,
}
struct State {
    focused: bool,
    focus_effective: bool,
    focus_requests: usize,
    exists: bool,
    minimized: bool,
    fail_release: bool,
    stale: bool,
    wrong_window: bool,
    permissions: bool,
    emergency: bool,
    events: Vec<SPInputEvent>,
    captures: usize,
    permission_requests: usize,
    callback: Option<Callback>,
    in_flight: usize,
    pixels: Vec<u8>,
}
impl Default for State {
    fn default() -> Self {
        Self {
            focused: true,
            focus_effective: true,
            focus_requests: 0,
            exists: true,
            minimized: false,
            fail_release: false,
            stale: false,
            wrong_window: false,
            permissions: true,
            emergency: false,
            events: Vec::new(),
            captures: 0,
            permission_requests: 0,
            callback: None,
            in_flight: 0,
            pixels: vec![128; 4 * 4 * 4],
        }
    }
}
static STATE: OnceLock<Mutex<State>> = OnceLock::new();
static CALLBACK_DRAINED: Condvar = Condvar::new();
static CLOCK: OnceLock<Instant> = OnceLock::new();
fn state() -> MutexGuard<'static, State> {
    STATE
        .get_or_init(|| Mutex::new(State::default()))
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}
pub(crate) fn reset() {
    *state() = State::default();
}
pub(crate) fn set_focus(value: bool) {
    state().focused = value;
}
pub(crate) fn set_focus_effective(value: bool) {
    state().focus_effective = value;
}
pub(crate) fn focus_requests() -> usize {
    state().focus_requests
}
pub(crate) fn set_exists(value: bool) {
    state().exists = value;
}
pub(crate) fn set_minimized(value: bool) {
    state().minimized = value;
}
pub(crate) fn set_fail_release(value: bool) {
    state().fail_release = value;
}
pub(crate) fn set_stale(value: bool) {
    state().stale = value;
}
pub(crate) fn set_wrong_window(value: bool) {
    state().wrong_window = value;
}
pub(crate) fn set_permissions(value: bool) {
    state().permissions = value;
}
pub(crate) fn set_emergency(value: bool) {
    state().emergency = value;
}
pub(crate) fn set_pixels(pixels: Vec<u8>) {
    assert_eq!(pixels.len(), 64);
    state().pixels = pixels;
}
pub(crate) fn events() -> Vec<SPInputEvent> {
    state().events.clone()
}
pub(crate) fn capture_count() -> usize {
    state().captures
}
pub(crate) fn permission_requests() -> usize {
    state().permission_requests
}
pub(crate) fn emit(event: SPInputEvent) {
    let callback = {
        let mut state = state();
        let Some(callback) = state.callback else {
            return;
        };
        state.in_flight += 1;
        callback
    };
    unsafe {
        (callback.callback)(callback.opaque as *mut c_void, &event);
    }
    let mut state = state();
    state.in_flight -= 1;
    if state.in_flight == 0 {
        CALLBACK_DRAINED.notify_all();
    }
}
unsafe fn error(output: *mut c_char, capacity: usize, message: &str) -> i32 {
    if !output.is_null() && capacity > 0 {
        let count = message.len().min(capacity - 1);
        std::ptr::copy_nonoverlapping(message.as_ptr().cast::<c_char>(), output, count);
        *output.add(count) = 0;
    }
    -1
}
pub(crate) unsafe fn sp_capabilities(request: u32, out: *mut SMCapabilities) -> i32 {
    if out.is_null() {
        return -1;
    }
    let mut state = state();
    state.permission_requests += (request != 0) as usize;
    let available = state.permissions as u32;
    *out = SMCapabilities {
        abi_version: 1,
        focused_input: available,
        recording: available,
        capture: available,
        accessibility_permission: available,
        screen_recording_permission: available,
        input_monitoring_permission: available,
        emergency_hook: available,
        ..Default::default()
    };
    crate::copy_text(&mut (*out).backend, "deterministic Rust test adapter");
    0
}
pub(crate) unsafe fn sp_inspect(
    target: SMTarget,
    out: *mut SPWindowInfo,
    err: *mut c_char,
    capacity: usize,
) -> i32 {
    if out.is_null() {
        return error(err, capacity, "Missing inspection output");
    }
    let state = state();
    *out = SPWindowInfo {
        window: if target.window == 0 {
            77
        } else {
            target.window
        },
        exists: (state.exists && target.pid > 0) as u32,
        focused: state.focused as u32,
        minimized: state.minimized as u32,
        width: 4,
        height: 4,
        ..Default::default()
    };
    0
}
pub(crate) unsafe fn sp_focus(target: SMTarget, err: *mut c_char, capacity: usize) -> i32 {
    let mut state = state();
    state.focus_requests += 1;
    if !state.exists || target.pid <= 0 || target.window != 77 {
        return error(err, capacity, "The selected focus target is unavailable");
    }
    if !state.permissions {
        return error(
            err,
            capacity,
            "Accessibility permission is required to focus",
        );
    }
    if state.focus_effective {
        state.focused = true;
        state.minimized = false;
    }
    0
}
pub(crate) unsafe fn sp_send(
    _target: SMTarget,
    event: *const SPInputEvent,
    err: *mut c_char,
    capacity: usize,
) -> i32 {
    if event.is_null() {
        return error(err, capacity, "Missing input event");
    }
    let mut state = state();
    if !state.permissions || !state.exists || !state.focused || state.minimized {
        return error(err, capacity, "Input target is unavailable");
    }
    state.events.push(*event);
    0
}
pub(crate) unsafe fn sp_release(
    _target: SMTarget,
    event: *const SPInputEvent,
    err: *mut c_char,
    capacity: usize,
) -> i32 {
    if event.is_null() {
        return error(err, capacity, "Missing release event");
    }
    if !matches!((*event).kind, 2 | 5) {
        return error(err, capacity, "Cleanup accepts only release events");
    }
    let mut state = state();
    if state.fail_release {
        return error(err, capacity, "Deterministic release failure");
    }
    state.events.push(*event);
    0
}
pub(crate) unsafe fn sp_capture(
    target: SMTarget,
    out: *mut SMFrame,
    pixels: *mut u8,
    capacity: usize,
    required: *mut usize,
    err: *mut c_char,
    err_capacity: usize,
) -> i32 {
    if out.is_null() || required.is_null() {
        return error(err, err_capacity, "Missing frame metadata");
    }
    let mut state = state();
    if !state.exists {
        return error(err, err_capacity, "Capture target is unavailable");
    }
    *required = state.pixels.len();
    *out = SMFrame {
        width: 4,
        height: 4,
        stride: 16,
        window: if state.wrong_window {
            target.window + 1
        } else {
            target.window
        },
        ..Default::default()
    };
    if pixels.is_null() {
        return 0;
    }
    if !state.permissions {
        return error(err, err_capacity, "Capture permission is required");
    }
    state.captures += 1;
    (*out).timestamp_ns = (sp_monotonic_us() - if state.stale { 3_000_000 } else { 0 }) * 1000;
    if capacity < *required {
        return error(err, err_capacity, "Capture buffer too small");
    }
    std::ptr::copy_nonoverlapping(state.pixels.as_ptr(), pixels, *required);
    0
}
pub(crate) unsafe fn sp_record_begin(
    _target: SMTarget,
    callback: RecordCallback,
    opaque: *mut c_void,
    err: *mut c_char,
    capacity: usize,
) -> i32 {
    let mut state = state();
    if !state.permissions {
        return error(err, capacity, "Recording permission is required");
    }
    if state.callback.is_some() {
        return error(err, capacity, "Recording is already active");
    }
    state.callback = Some(Callback {
        callback,
        opaque: opaque as usize,
    });
    0
}
pub(crate) unsafe fn sp_record_stop() {
    let mut current = state();
    current.callback = None;
    while current.in_flight != 0 {
        current = CALLBACK_DRAINED
            .wait(current)
            .unwrap_or_else(std::sync::PoisonError::into_inner);
    }
}
pub(crate) unsafe fn sp_emergency_requested() -> i32 {
    state().emergency as i32
}
pub(crate) unsafe fn sp_monotonic_us() -> u64 {
    10_000_000 + CLOCK.get_or_init(Instant::now).elapsed().as_micros() as u64
}
pub(crate) unsafe fn sp_shutdown() {
    sp_record_stop();
}
pub(crate) unsafe fn sp_inference_available() -> i32 {
    0
}
#[allow(clippy::too_many_arguments)]
pub(crate) unsafe fn sp_model_load(
    _path: *const c_char,
    _sha256: *const c_char,
    _width: u32,
    _height: u32,
    _classes: u32,
    _objectness: u32,
    _confidence: f32,
    _nms: f32,
    err: *mut c_char,
    capacity: usize,
) -> u64 {
    error(
        err,
        capacity,
        "Inference is unavailable in the deterministic adapter",
    );
    0
}
pub(crate) unsafe fn sp_model_destroy(_id: u64) {}
#[allow(clippy::too_many_arguments)]
pub(crate) unsafe fn sp_infer(
    _id: u64,
    _bgra: *const u8,
    _width: u32,
    _height: u32,
    _stride: u32,
    _client: u64,
    _timestamp: u64,
    _detections: *mut SMDetection,
    _capacity: usize,
    count: *mut usize,
    frame: *mut SMInferenceFrame,
    err: *mut c_char,
    err_capacity: usize,
) -> i32 {
    if !count.is_null() {
        *count = 0;
    }
    if !frame.is_null() {
        *frame = SMInferenceFrame::default();
    }
    error(
        err,
        err_capacity,
        "Inference is unavailable in the deterministic adapter",
    )
}
