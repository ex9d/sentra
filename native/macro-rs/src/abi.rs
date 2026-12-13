//! ABI 1, mirrored from native/macro/include/sentra_macro.h.
#[cfg(not(test))]
use std::ffi::c_int;
use std::ffi::{c_char, c_void};

#[repr(C)]
#[derive(Clone, Copy, Default, Debug, PartialEq, Eq)]
pub struct SMTarget {
    pub pid: i32,
    pub reserved: u32,
    pub window: u64,
}
#[repr(C)]
#[derive(Clone, Copy)]
pub struct SMCapabilities {
    pub abi_version: u32,
    pub focused_input: u32,
    pub recording: u32,
    pub capture: u32,
    pub accessibility_permission: u32,
    pub screen_recording_permission: u32,
    pub input_monitoring_permission: u32,
    pub background_input: u32,
    pub minimized_input: u32,
    pub physical_input_isolation: u32,
    pub emergency_hook: u32,
    pub reserved: u32,
    pub backend: [c_char; 64],
}
#[repr(C)]
#[derive(Clone, Copy, Default, Debug)]
pub struct SMAction {
    pub kind: u32,
    pub code: u32,
    pub x: i32,
    pub y: i32,
    pub delay_ms: u32,
    pub duration_ms: u32,
    pub template_id: u64,
    pub threshold: f64,
    pub skip_count: u32,
    pub reserved: u32,
}
#[repr(C)]
#[derive(Clone, Copy)]
pub struct SMStatus {
    pub context_id: u64,
    pub target: SMTarget,
    pub state: u32,
    pub action_index: u32,
    pub completed_loops: u64,
    pub dispatched_events: u64,
    pub elapsed_ms: u64,
    pub held_keys: u32,
    pub held_buttons: u32,
    pub cursor_x: i32,
    pub cursor_y: i32,
    pub focused: u32,
    pub minimized: u32,
    pub exists: u32,
    pub recording_actions: u32,
    pub width: u32,
    pub height: u32,
    pub message: [c_char; 512],
}
#[repr(C)]
#[derive(Clone, Copy, Default, Debug)]
pub struct SMFrame {
    pub width: u32,
    pub height: u32,
    pub stride: u32,
    pub reserved: u32,
    pub timestamp_ns: u64,
    pub window: u64,
}
#[repr(C)]
#[derive(Clone, Copy, Default)]
pub struct SMDetection {
    pub client_id: u64,
    pub timestamp_ns: u64,
    pub class_id: u32,
    pub confidence: f32,
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
}
#[repr(C)]
#[derive(Clone, Copy, Default)]
pub struct SMInferenceFrame {
    pub client_id: u64,
    pub timestamp_ns: u64,
    pub inference_us: u64,
    pub source_width: u32,
    pub source_height: u32,
    pub truncated: u32,
    pub reserved: u32,
}
#[repr(C)]
#[derive(Clone, Copy, Default, Debug)]
pub(crate) struct SPWindowInfo {
    pub window: u64,
    pub exists: u32,
    pub focused: u32,
    pub minimized: u32,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub reserved: u32,
}
#[repr(C)]
#[derive(Clone, Copy, Default, Debug)]
pub(crate) struct SPInputEvent {
    pub kind: u32,
    pub key: u32,
    pub x: f64,
    pub y: f64,
    pub button: u32,
    pub scroll_x: i32,
    pub scroll_y: i32,
    pub reserved: u32,
    pub timestamp_us: u64,
}
pub(crate) type RecordCallback = unsafe extern "C" fn(*mut c_void, *const SPInputEvent);
impl Default for SMCapabilities {
    fn default() -> Self {
        unsafe { std::mem::zeroed() }
    }
}
impl Default for SMStatus {
    fn default() -> Self {
        unsafe { std::mem::zeroed() }
    }
}
const _: () = assert!(std::mem::size_of::<SMTarget>() == 16);
const _: () = assert!(std::mem::size_of::<SMCapabilities>() == 112);
const _: () = assert!(std::mem::size_of::<SMAction>() == 48);
const _: () = assert!(std::mem::size_of::<SMStatus>() == 608);
const _: () = assert!(std::mem::size_of::<SMFrame>() == 32);
const _: () = assert!(std::mem::size_of::<SMDetection>() == 40);
const _: () = assert!(std::mem::size_of::<SMInferenceFrame>() == 40);
const _: () = assert!(std::mem::size_of::<SPWindowInfo>() == 40);
const _: () = assert!(std::mem::size_of::<SPInputEvent>() == 48);

#[cfg(not(test))]
#[link(name = "SentraPlatform", kind = "dylib")]
extern "C" {
    pub(crate) fn sp_capabilities(request: u32, out: *mut SMCapabilities) -> c_int;
    pub(crate) fn sp_inspect(
        target: SMTarget,
        out: *mut SPWindowInfo,
        error: *mut c_char,
        capacity: usize,
    ) -> c_int;
    pub(crate) fn sp_send(
        target: SMTarget,
        event: *const SPInputEvent,
        error: *mut c_char,
        capacity: usize,
    ) -> c_int;
    pub(crate) fn sp_focus(target: SMTarget, error: *mut c_char, capacity: usize) -> c_int;
    pub(crate) fn sp_release(
        target: SMTarget,
        event: *const SPInputEvent,
        error: *mut c_char,
        capacity: usize,
    ) -> c_int;
    pub(crate) fn sp_capture(
        target: SMTarget,
        out: *mut SMFrame,
        pixels: *mut u8,
        capacity: usize,
        required: *mut usize,
        error: *mut c_char,
        error_capacity: usize,
    ) -> c_int;
    pub(crate) fn sp_record_begin(
        target: SMTarget,
        callback: RecordCallback,
        opaque: *mut c_void,
        error: *mut c_char,
        capacity: usize,
    ) -> c_int;
    pub(crate) fn sp_record_stop();
    pub(crate) fn sp_emergency_requested() -> c_int;
    pub(crate) fn sp_monotonic_us() -> u64;
    pub(crate) fn sp_shutdown();
    pub(crate) fn sp_inference_available() -> c_int;
    pub(crate) fn sp_model_load(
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
    ) -> u64;
    pub(crate) fn sp_model_destroy(id: u64);
    pub(crate) fn sp_infer(
        id: u64,
        bgra: *const u8,
        width: u32,
        height: u32,
        stride: u32,
        client: u64,
        timestamp: u64,
        detections: *mut SMDetection,
        capacity: usize,
        count: *mut usize,
        frame: *mut SMInferenceFrame,
        error: *mut c_char,
        error_capacity: usize,
    ) -> c_int;
}
