//! Account-scoped bridge to the shared C++ macro engine. OS input never carries
//! account credentials. Logical contexts do not imply background game support.
use crate::{
    error::{AppError, Result},
    services::monitor::{Session, SessionStatus},
};
use base64::{Engine, engine::general_purpose::STANDARD};
use libloading::Library;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::sync::{
    OnceLock,
    atomic::{AtomicU64, Ordering},
};
use std::{
    collections::{HashMap, HashSet},
    ffi::c_char,
    path::PathBuf,
    time::{Duration, Instant},
};
mod autonomy;
#[cfg(any(feature = "desktop", test))]
pub mod clipboard;
mod collection_tasks;
pub(super) mod hotbar;
pub mod models;
mod planter_tasks;
static EMERGENCY_PATH: OnceLock<PathBuf> = OnceLock::new();
static EMERGENCY_GENERATION: AtomicU64 = AtomicU64::new(0);
pub fn emergency_generation() -> u64 {
    EMERGENCY_GENERATION.load(Ordering::Acquire)
}
pub fn signal_emergency() {
    EMERGENCY_GENERATION.fetch_add(1, Ordering::AcqRel);
    if let Some(path) = EMERGENCY_PATH.get() {
        // A separate loader reference keeps this callable while the controller
        // is busy with capture or inference. The path is our packaged library.
        unsafe {
            if let Ok(library) = Library::new(path)
                && let Ok(stop) = library.get::<unsafe extern "C" fn()>(b"sm_emergency_stop\0")
            {
                stop();
            }
        }
    }
}

const MAX_ACTIONS: usize = 100_000;
const MAX_FRAME_BYTES: usize = 64 * 1024 * 1024;

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct Target {
    pid: i32,
    reserved: u32,
    window: u64,
}
#[repr(C)]
struct Capabilities {
    abi: u32,
    input: u32,
    recording: u32,
    capture: u32,
    accessibility: u32,
    screen: u32,
    monitoring: u32,
    background: u32,
    minimized: u32,
    isolation: u32,
    emergency: u32,
    reserved: u32,
    backend: [c_char; 64],
}
#[repr(C)]
#[derive(Clone, Copy, Default)]
struct NativeAction {
    kind: u32,
    code: u32,
    x: i32,
    y: i32,
    delay_ms: u32,
    duration_ms: u32,
    template_id: u64,
    threshold: f64,
    skip_count: u32,
    reserved: u32,
}
#[repr(C)]
#[derive(Clone, Copy)]
struct Status {
    id: u64,
    target: Target,
    state: u32,
    index: u32,
    loops: u64,
    dispatched: u64,
    elapsed: u64,
    keys: u32,
    buttons: u32,
    x: i32,
    y: i32,
    focused: u32,
    minimized: u32,
    exists: u32,
    recording_actions: u32,
    width: u32,
    height: u32,
    message: [c_char; 512],
}
impl Status {
    fn released_completion(&self) -> bool {
        self.state == 3 && self.keys == 0 && self.buttons == 0
    }

    fn unavailable(id: u64, pid: u32) -> Self {
        Self {
            id,
            target: Target {
                pid: pid.try_into().unwrap_or_default(),
                ..Target::default()
            },
            state: 6,
            index: 0,
            loops: 0,
            dispatched: 0,
            elapsed: 0,
            keys: 0,
            buttons: 0,
            x: 0,
            y: 0,
            focused: 0,
            minimized: 0,
            exists: 0,
            recording_actions: 0,
            width: 0,
            height: 0,
            message: [0; 512],
        }
    }
}
#[repr(C)]
#[derive(Default)]
struct Frame {
    width: u32,
    height: u32,
    stride: u32,
    reserved: u32,
    timestamp_ns: u64,
    window: u64,
}

fn message(buffer: &[c_char]) -> String {
    String::from_utf8_lossy(
        &buffer
            .iter()
            .take_while(|c| **c != 0)
            .map(|c| *c as u8)
            .collect::<Vec<_>>(),
    )
    .into()
}
fn checked(operation: impl FnOnce(*mut c_char, usize) -> Result<i32>) -> Result<()> {
    let mut error = [0; 512];
    let success = operation(error.as_mut_ptr(), error.len())?;
    if success == 0 {
        Ok(())
    } else {
        Err(AppError::InvalidInput(message(&error)))
    }
}

// Private to generated Gather plans. These native action kinds are never
// accepted in saved recordings or imported programs.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum ToolClickBoundary {
    Begin = 9,
    End = 10,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum GatherTiming {
    Checkpoint(u32),
    HotbarTap(u8),
}

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Action {
    pub kind: String,
    pub key: u32,
    pub x: i32,
    pub y: i32,
    pub delay_ms: u32,
    pub duration_ms: u32,
    pub template_id: u64,
    pub threshold: f64,
    pub skip_count: u32,
    pub invert: bool,
    #[serde(skip)]
    pub(super) tool_click_boundary: Option<ToolClickBoundary>,
    #[serde(skip)]
    pub(super) gather_timing: Option<GatherTiming>,
}
impl Default for Action {
    fn default() -> Self {
        Self {
            kind: "wait".into(),
            key: 0,
            x: 0,
            y: 0,
            delay_ms: 0,
            duration_ms: 0,
            template_id: 0,
            threshold: 0.9,
            skip_count: 0,
            invert: false,
            tool_click_boundary: None,
            gather_timing: None,
        }
    }
}
#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Program {
    #[serde(default = "version")]
    pub version: u32,
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    pub actions: Vec<Action>,
    #[serde(default = "speed")]
    pub speed: f64,
    #[serde(default = "once")]
    pub loops: u32,
    #[serde(default)]
    pub account_id: Option<String>,
    #[serde(flatten)]
    pub extra: HashMap<String, Value>,
}
fn version() -> u32 {
    2
}
fn speed() -> f64 {
    1.0
}
fn once() -> u32 {
    1
}
impl Program {
    pub fn validate(&self) -> Result<()> {
        if self.extra.contains_key("kind") {
            return Err(AppError::InvalidInput(
                "The macro kind field is reserved for native configuration records".into(),
            ));
        }
        if self.version != 2
            || self.id.is_empty()
            || self.id.len() > 128
            || self.name.trim().is_empty()
            || self.name.len() > 256
            || self.description.len() > 4096
            || self.actions.is_empty()
            || self.actions.len() > MAX_ACTIONS
            || !(0.1..=10.0).contains(&self.speed)
            || !self.speed.is_finite()
            || self.loops > 1_000_000
        {
            return Err(AppError::InvalidInput(
                "Invalid macro name, version, size, speed, or loop count".into(),
            ));
        }
        for (index, action) in self.actions.iter().enumerate() {
            let code = action_kind(&action.kind)?;
            if action.delay_ms > 3_600_000
                || action.duration_ms > 3_600_000
                || action.x.abs_diff(0) > 32768
                || action.y.abs_diff(0) > 32768
                || !action.threshold.is_finite()
                || !(0.0..=1.0).contains(&action.threshold)
                || (matches!(code, 1 | 2) && !(4..=231).contains(&action.key))
                || (matches!(code, 4 | 5) && !(1..=3).contains(&action.key))
                || (matches!(code, 7 | 8) && action.template_id == 0)
                || (code == 8 && action.skip_count as usize > self.actions.len() - index - 1)
            {
                return Err(AppError::InvalidInput(format!(
                    "Invalid macro action {}",
                    index + 1
                )));
            }
        }
        Ok(())
    }
}
fn action_kind(kind: &str) -> Result<u32> {
    [
        "wait",
        "keyDown",
        "keyUp",
        "mouseMove",
        "mouseDown",
        "mouseUp",
        "scroll",
        "waitImage",
        "ifImage",
    ]
    .iter()
    .position(|name| *name == kind)
    .map(|index| index as u32)
    .ok_or_else(|| AppError::InvalidInput(format!("Unknown macro action {kind}")))
}

/// Convert old recorder timestamps without silently dropping unknown events.
pub fn migrate(value: Value) -> Result<Program> {
    if value.get("actions").is_some() {
        let program: Program = serde_json::from_value(value)?;
        program.validate()?;
        return Ok(program);
    }
    let events = value["events"]
        .as_array()
        .filter(|events| !events.is_empty() && events.len() <= MAX_ACTIONS)
        .ok_or_else(|| AppError::InvalidInput("The macro has no supported action list".into()))?;
    let mut actions = Vec::new();
    let mut previous = events[0]["timestamp"].as_u64().unwrap_or(0);
    for event in events {
        let timestamp = event["timestamp"].as_u64().ok_or_else(|| {
            AppError::InvalidInput("Legacy macro has an invalid timestamp".into())
        })?;
        let delay = timestamp
            .checked_sub(previous)
            .filter(|delay| *delay <= 3_600_000)
            .ok_or_else(|| {
                AppError::InvalidInput("Legacy macro timestamps must be ordered".into())
            })?;
        previous = timestamp;
        let mut action = Action {
            delay_ms: delay as u32,
            x: event["x"]
                .as_i64()
                .unwrap_or(0)
                .try_into()
                .map_err(|_| AppError::InvalidInput("Invalid mouse coordinate".into()))?,
            y: event["y"]
                .as_i64()
                .unwrap_or(0)
                .try_into()
                .map_err(|_| AppError::InvalidInput("Invalid mouse coordinate".into()))?,
            ..Action::default()
        };
        action.kind =
            match (event["type"].as_str(), event["action"].as_str()) {
                (Some("keyboard"), Some("keydown" | "keyDown" | "down")) => "keyDown",
                (Some("keyboard"), Some("keyup" | "keyUp" | "up")) => "keyUp",
                (Some("mouse"), Some("move" | "mousemove")) => "mouseMove",
                (Some("mouse"), Some("down" | "mousedown")) => "mouseDown",
                (Some("mouse"), Some("up" | "mouseup")) => "mouseUp",
                (Some("mouse"), Some("scroll" | "wheel")) => "scroll",
                _ => return Err(AppError::InvalidInput(
                    "A legacy event cannot be migrated safely. The original macro is preserved."
                        .into(),
                )),
            }
            .into();
        if event["type"] == "keyboard" {
            action.key = hid_key(event["key"].as_str().unwrap_or_default()).ok_or_else(|| {
                AppError::InvalidInput("Legacy key is unknown. Edit it before importing.".into())
            })?;
        } else if matches!(action.kind.as_str(), "mouseDown" | "mouseUp") {
            action.key = match event["button"]
                .as_str()
                .or_else(|| event["key"].as_str())
                .unwrap_or("left")
            {
                "left" => 1,
                "right" => 2,
                "middle" => 3,
                _ => return Err(AppError::InvalidInput("Unknown legacy mouse button".into())),
            };
        }
        actions.push(action);
    }
    let mut migrated = value.clone();
    let fields = migrated
        .as_object_mut()
        .ok_or_else(|| AppError::InvalidInput("Macro must be an object".into()))?;
    fields.insert("version".into(), json!(2));
    fields.insert("actions".into(), json!(actions));
    fields.insert(
        "speed".into(),
        value.get("speed").cloned().unwrap_or(json!(1)),
    );
    fields.insert(
        "loops".into(),
        value.get("loopCount").cloned().unwrap_or(json!(1)),
    );
    let program: Program = serde_json::from_value(migrated)?;
    program.validate()?;
    Ok(program)
}
fn hid_key(key: &str) -> Option<u32> {
    let key = key.strip_prefix("Key").unwrap_or(key).to_ascii_lowercase();
    if key.len() == 1 && key.as_bytes()[0].is_ascii_lowercase() {
        return Some(4 + (key.as_bytes()[0] - b'a') as u32);
    }
    if key.len() == 1 && key.as_bytes()[0].is_ascii_digit() {
        return Some(if key == "0" {
            39
        } else {
            30 + (key.as_bytes()[0] - b'1') as u32
        });
    }
    match key.as_str() {
        "space" | " " => Some(44),
        "enter" | "return" => Some(40),
        "escape" | "esc" => Some(41),
        "tab" => Some(43),
        "backspace" => Some(42),
        "shift" | "shiftleft" => Some(225),
        "control" | "ctrl" | "controlleft" => Some(224),
        "alt" | "altleft" => Some(226),
        "meta" | "command" | "metaleft" => Some(227),
        "arrowright" => Some(79),
        "arrowleft" => Some(80),
        "arrowdown" => Some(81),
        "arrowup" => Some(82),
        _ => None,
    }
}

struct Native {
    library: Library,
}
type GatherQuery =
    unsafe extern "C" fn(u64, *mut hotbar::GatherProgress, *mut c_char, usize) -> i32;
impl Native {
    fn load(path: &std::path::Path) -> Result<Self> {
        // Load only our build/package path, never a user-supplied DLL path.
        #[cfg(not(windows))]
        let loaded = unsafe { Library::new(path) };
        #[cfg(windows)]
        let loaded = unsafe {
            libloading::os::windows::Library::load_with_flags(path, 0x00000100 | 0x00001000)
        }
        .map(Library::from);
        let library = loaded.map_err(|error| {
            AppError::Unsupported(format!("The native macro library could not load: {error}"))
        })?;
        let native = Self { library };
        let abi = unsafe {
            native
                .library
                .get::<unsafe extern "C" fn() -> u32>(b"sm_abi_version\0")
                .map_err(symbol_error)?()
        };
        if abi != 1 {
            return Err(AppError::Unsupported(
                "The native macro ABI is incompatible".into(),
            ));
        }
        Ok(native)
    }
    fn capabilities(&self) -> Result<Value> {
        let mut out: Capabilities = unsafe { std::mem::zeroed() };
        let ok = unsafe {
            self.library
                .get::<unsafe extern "C" fn(*mut Capabilities) -> i32>(b"sm_capabilities\0")
                .map_err(symbol_error)?(&mut out)
        };
        if ok != 0 {
            return Err(AppError::Internal("Native capability query failed".into()));
        }
        let mut required = Vec::new();
        if out.accessibility == 0 {
            required.push("App control");
        }
        if out.screen == 0 {
            required.push("Screen Recording");
        }
        if out.monitoring == 0 {
            required.push("Input Monitoring");
        }
        Ok(
            json!({"platform":std::env::consts::OS,"backend":message(&out.backend),"input":out.input==1&&out.emergency==1,"recording":out.recording==1,"capture":out.capture==1,"background":false,"minimized":false,"keyboardIsolation":false,"mouseIsolation":false,"permissionRequired":required,"emergencyHotkey":"Ctrl+Shift+F12","emergencyAvailable":out.emergency==1,"gameInputVerification":"notTested","minimizedCapture":"notTested"}),
        )
    }
    fn request_permissions(&self) -> Result<()> {
        let mut out: Capabilities = unsafe { std::mem::zeroed() };
        let ok = unsafe {
            self.library
                .get::<unsafe extern "C" fn(*mut Capabilities) -> i32>(b"sm_request_permissions\0")
                .map_err(symbol_error)?(&mut out)
        };
        if ok == 0 {
            Ok(())
        } else {
            Err(AppError::PermissionDenied(
                "The system could not request macro permissions".into(),
            ))
        }
    }
    fn create(&self, session: &Session) -> Result<u64> {
        let mut error = [0; 512];
        let target = Target {
            pid: session
                .process
                .pid
                .try_into()
                .map_err(|_| AppError::InvalidInput("Invalid Roblox PID".into()))?,
            ..Target::default()
        };
        let id = unsafe {
            self.library
                .get::<unsafe extern "C" fn(Target, *mut c_char, usize) -> u64>(
                    b"sm_context_create\0",
                )
                .map_err(symbol_error)?(target, error.as_mut_ptr(), error.len())
        };
        if id == 0 {
            return Err(AppError::InvalidInput(message(&error)));
        }
        Ok(id)
    }
    fn status(&self, id: u64) -> Result<Status> {
        let mut out: Status = unsafe { std::mem::zeroed() };
        checked(|error, cap| {
            Ok(unsafe {
                self.library
                    .get::<unsafe extern "C" fn(u64, *mut Status, *mut c_char, usize) -> i32>(
                        b"sm_status\0",
                    )
                    .map_err(symbol_error)?(id, &mut out, error, cap)
            })
        })?;
        Ok(out)
    }
    fn movement_time(&self, id: u64) -> Result<Option<u64>> {
        let query = unsafe {
            self.library
                .get::<unsafe extern "C" fn(u64, *mut u64, *mut c_char, usize) -> i32>(
                    b"sm_movement_time\0",
                )
        };
        // Older ABI 1 libraries remain usable with observation-based timing.
        let Ok(query) = query else {
            return Ok(None);
        };
        let mut elapsed_ms = 0;
        checked(|error, cap| Ok(unsafe { query(id, &mut elapsed_ms, error, cap) }))?;
        Ok(Some(elapsed_ms))
    }
    fn gather_query(&self) -> Result<libloading::Symbol<'_, GatherQuery>> {
        unsafe { self.library.get(b"sm_gather_progress\0") }.map_err(|_| {
            AppError::Unsupported(
                "Hotbar rules need the current Sentra native macro engine.".into(),
            )
        })
    }
    fn gather_progress(&self, id: u64) -> Result<hotbar::GatherProgress> {
        let query = self.gather_query()?;
        let mut progress = hotbar::GatherProgress::default();
        checked(|error, cap| Ok(unsafe { query(id, &mut progress, error, cap) }))?;
        Ok(progress)
    }
    fn control(&self, id: u64, command: u32) -> Result<()> {
        checked(|error, cap| {
            Ok(unsafe {
                self.library
                    .get::<unsafe extern "C" fn(u64, u32, *mut c_char, usize) -> i32>(
                        b"sm_control\0",
                    )
                    .map_err(symbol_error)?(id, command, error, cap)
            })
        })
    }
    fn focus(&self, id: u64) -> Result<()> {
        checked(|error, cap| {
            Ok(unsafe {
                self.library
                    .get::<unsafe extern "C" fn(u64, *mut c_char, usize) -> i32>(b"sm_focus\0")
                    .map_err(symbol_error)?(id, error, cap)
            })
        })
    }
    fn start(&self, id: u64, actions: &[NativeAction], loops: u32, speed: f64) -> Result<()> {
        if actions.iter().any(|action| matches!(action.kind, 11 | 12)) {
            self.gather_query()?;
        }
        checked(|error, cap| {
            Ok(unsafe {
                self.library
                    .get::<unsafe extern "C" fn(
                        u64,
                        *const NativeAction,
                        usize,
                        u32,
                        f64,
                        *mut c_char,
                        usize,
                    ) -> i32>(b"sm_start\0")
                    .map_err(symbol_error)?(
                    id,
                    actions.as_ptr(),
                    actions.len(),
                    loops,
                    speed,
                    error,
                    cap,
                )
            })
        })
    }
    fn destroy(&self, id: u64) -> Result<()> {
        checked(|error, cap| {
            Ok(unsafe {
                self.library
                    .get::<unsafe extern "C" fn(u64, *mut c_char, usize) -> i32>(
                        b"sm_context_destroy\0",
                    )
                    .map_err(symbol_error)?(id, error, cap)
            })
        })
    }
    fn record_start(&self, id: u64) -> Result<()> {
        checked(|error, cap| {
            Ok(unsafe {
                self.library
                    .get::<unsafe extern "C" fn(u64, *mut c_char, usize) -> i32>(
                        b"sm_record_begin\0",
                    )
                    .map_err(symbol_error)?(id, error, cap)
            })
        })
    }
    fn record_stop(&self, id: u64) -> Result<Vec<NativeAction>> {
        let mut count = 0;
        checked(|error, cap| {
            Ok(unsafe {
                self.library
                    .get::<unsafe extern "C" fn(
                        u64,
                        *mut NativeAction,
                        usize,
                        *mut usize,
                        *mut c_char,
                        usize,
                    ) -> i32>(b"sm_record_end\0")
                    .map_err(symbol_error)?(
                    id, std::ptr::null_mut(), 0, &mut count, error, cap
                )
            })
        })?;
        if count > MAX_ACTIONS {
            return Err(AppError::InvalidInput(
                "Recording exceeded the action limit".into(),
            ));
        }
        let mut actions = vec![NativeAction::default(); count];
        checked(|error, cap| {
            Ok(unsafe {
                self.library
                    .get::<unsafe extern "C" fn(
                        u64,
                        *mut NativeAction,
                        usize,
                        *mut usize,
                        *mut c_char,
                        usize,
                    ) -> i32>(b"sm_record_end\0")
                    .map_err(symbol_error)?(
                    id,
                    actions.as_mut_ptr(),
                    actions.len(),
                    &mut count,
                    error,
                    cap,
                )
            })
        })?;
        actions.truncate(count);
        Ok(actions)
    }
    fn capture_raw(&self, id: u64) -> Result<(Frame, Vec<u8>)> {
        let mut frame = Frame::default();
        let mut size = 0;
        checked(|error, cap| {
            Ok(unsafe {
                self.library
                    .get::<unsafe extern "C" fn(
                        u64,
                        *mut Frame,
                        *mut u8,
                        usize,
                        *mut usize,
                        *mut c_char,
                        usize,
                    ) -> i32>(b"sm_capture\0")
                    .map_err(symbol_error)?(
                    id,
                    &mut frame,
                    std::ptr::null_mut(),
                    0,
                    &mut size,
                    error,
                    cap,
                )
            })
        })?;
        if size == 0 || size > MAX_FRAME_BYTES {
            return Err(AppError::InvalidInput(
                "The capture dimensions exceed the resource limit".into(),
            ));
        }
        let mut pixels = vec![0; size];
        checked(|error, cap| {
            Ok(unsafe {
                self.library
                    .get::<unsafe extern "C" fn(
                        u64,
                        *mut Frame,
                        *mut u8,
                        usize,
                        *mut usize,
                        *mut c_char,
                        usize,
                    ) -> i32>(b"sm_capture\0")
                    .map_err(symbol_error)?(
                    id,
                    &mut frame,
                    pixels.as_mut_ptr(),
                    pixels.len(),
                    &mut size,
                    error,
                    cap,
                )
            })
        })?;
        if frame.stride != frame.width * 4
            || size != frame.height as usize * frame.stride as usize
            || size > pixels.len()
        {
            return Err(AppError::Internal(
                "The capture returned invalid pixel dimensions".into(),
            ));
        }
        pixels.truncate(size);
        Ok((frame, pixels))
    }
    fn capture(&self, id: u64) -> Result<Value> {
        let (frame, pixels) = self.capture_raw(id)?;
        Ok(
            json!({"width":frame.width,"height":frame.height,"bgra":STANDARD.encode(pixels),"timestamp":chrono::Utc::now().timestamp_millis(),"frameTimestampNs":frame.timestamp_ns,"clock":"unixMilliseconds","frameClock":"monotonic","windowId":frame.window,"capturedAt":chrono::Utc::now().timestamp_millis()}),
        )
    }
    fn template(&self, template: &Template) -> Result<u64> {
        let pixels = template.pixels()?;
        let mut error = [0; 512];
        let id = unsafe {
            self.library
                .get::<unsafe extern "C" fn(*const u8, u32, u32, u32, *mut c_char, usize) -> u64>(
                    b"sm_template_create\0",
                )
                .map_err(symbol_error)?(
                pixels.as_ptr(),
                template.width,
                template.height,
                template.width * 4,
                error.as_mut_ptr(),
                error.len(),
            )
        };
        if id == 0 {
            Err(AppError::InvalidInput(message(&error)))
        } else {
            Ok(id)
        }
    }
    fn emergency(&self) {
        unsafe {
            if let Ok(stop) = self
                .library
                .get::<unsafe extern "C" fn()>(b"sm_emergency_stop\0")
            {
                stop();
            }
        }
    }
}
impl Drop for Native {
    fn drop(&mut self) {
        unsafe {
            if let Ok(shutdown) = self.library.get::<unsafe extern "C" fn()>(b"sm_shutdown\0") {
                shutdown();
            }
        }
    }
}
fn symbol_error(error: libloading::Error) -> AppError {
    AppError::Unsupported(format!("The native macro library is incompatible: {error}"))
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Template {
    pub id: u64,
    pub name: String,
    pub width: u32,
    pub height: u32,
    #[serde(default)]
    pub x: i32,
    #[serde(default)]
    pub y: i32,
    pub bgra: String,
}
impl Template {
    fn pixels(&self) -> Result<Vec<u8>> {
        if self.id == 0
            || self.id > u32::MAX as u64
            || self.name.is_empty()
            || self.name.len() > 128
            || self.width == 0
            || self.height == 0
            || self.width > 256
            || self.height > 256
            || self.x < 0
            || self.y < 0
            || self.bgra.len() > 350_000
        {
            return Err(AppError::InvalidInput("Template must be a named image of at most 256×256 pixels at a valid window position".into()));
        }
        let pixels = STANDARD
            .decode(&self.bgra)
            .map_err(|_| AppError::InvalidInput("Invalid template image".into()))?;
        if pixels.len() != self.width as usize * self.height as usize * 4 {
            return Err(AppError::InvalidInput(
                "Invalid template pixel dimensions".into(),
            ));
        }
        Ok(pixels)
    }
}
impl Template {
    pub fn validate(&self) -> Result<()> {
        self.pixels().map(|_| ())
    }
}

fn input_template(records: &[Value], id: u64) -> Result<&Value> {
    let mut matches = records.iter().filter(|record| {
        record["kind"] == "template" && record["template"]["id"].as_u64() == Some(id)
    });
    let record = matches.next().ok_or_else(|| {
        AppError::InvalidInput("Save the image trigger before starting this macro".into())
    })?;
    if matches.next().is_some() {
        return Err(AppError::RecoveryRequired(
            "Saved image template IDs conflict".into(),
        ));
    }
    Ok(&record["template"])
}

struct Runtime {
    id: u64,
    session: Session,
    program_id: String,
    task: String,
    client_error: Option<String>,
    // Cleared with this exact client/server context, but retained on Stop.
    verified_hive_slot: Option<u8>,
    last_status: Option<Status>,
}
impl Runtime {
    fn matches_session(&self, session: &Session) -> bool {
        self.session.id == session.id
            && self.session.process.started_at == session.process.started_at
            && self.session.process.pid == session.process.pid
            && self.session.process.executable == session.process.executable
            && self.session.account_id == session.account_id
            && self.session.place_id == session.place_id
            && self.session.job_id == session.job_id
    }
}
#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "lowercase")]
enum LogLevel {
    Info,
    Warn,
    Error,
}
#[derive(Clone, Debug, PartialEq, Eq)]
struct ScheduledJob {
    kind: super::macro_bss::ScheduleKind,
    id: String,
}
struct RecordedJob {
    slot: ScheduledJob,
    actions: Vec<Action>,
    images: HashMap<u64, Value>,
}
impl RecordedJob {
    fn new(slot: ScheduledJob, program: &Program, records: &[Value]) -> Result<Self> {
        let mut images = HashMap::new();
        for action in &program.actions {
            if matches!(action.kind.as_str(), "waitImage" | "ifImage")
                && let std::collections::hash_map::Entry::Vacant(image) =
                    images.entry(action.template_id)
            {
                image.insert(input_template(records, action.template_id)?.clone());
            }
        }
        Ok(Self {
            slot,
            actions: program.actions.clone(),
            images,
        })
    }

    fn matches(&self, program_id: &str, saved: ScheduleView<'_>) -> bool {
        super::macro_bss::find_collection_program(program_id, saved.account_id, saved.records)
            .is_ok_and(|current| current.actions == self.actions)
            && self.images.iter().all(|(&id, frozen)| {
                input_template(saved.records, id).is_ok_and(|current| {
                    ["x", "y", "width", "height", "bgra"]
                        .iter()
                        .all(|key| current[*key] == frozen[*key])
                })
            })
    }
}

enum BssTask {
    Gather {
        field_id: Option<String>,
        finishes_round: bool,
        ends_at: RecordedAnchor,
        hotbar: Option<hotbar::Visit>,
    },
    Job(RecordedJob),
}
#[derive(PartialEq, Eq)]
enum RecordedAnchor {
    Hive,
    Field(String),
}
impl RecordedAnchor {
    fn for_route(route: Option<&str>, field: &str) -> Self {
        if route.is_some_and(|id| !id.is_empty()) {
            Self::Hive
        } else {
            Self::Field(field.into())
        }
    }
}
struct CompletedTask {
    was_job: bool,
    update: Option<Value>,
    hotbar: Option<hotbar::Visit>,
}
#[derive(Default)]
struct BssSchedule {
    profile: super::macro_bss::BssProfile,
    cycles: u32,
    active: Option<BssTask>,
    // The native worker can finish while the host Gather remains paused.
    paused: bool,
    script_progress: Option<super::macro_bss::ScriptProgress>,
    last_field_id: Option<String>,
    last_anchor: Option<RecordedAnchor>,
    hotbar: hotbar::Clock,
}

#[derive(Clone, Copy)]
struct ScheduleView<'a> {
    account_id: &'a str,
    records: &'a [Value],
    pending_updates: &'a [Value],
}
#[cfg(test)]
impl<'a> ScheduleView<'a> {
    fn fixture(records: &'a [Value]) -> Self {
        Self {
            account_id: "account",
            records,
            pending_updates: &[],
        }
    }
}
impl ScheduleView<'_> {
    fn profile(self) -> Result<Option<super::macro_bss::BssProfile>> {
        let Some(saved) = self.records.iter().find(|record| {
            record["kind"] == "bssProfile" && record["accountId"] == self.account_id
        }) else {
            return Ok(None);
        };
        let mut latest = [saved.clone()];
        for completion in self.pending_updates {
            super::macro_bss::merge_schedule_completion(&mut latest, completion);
        }
        Ok(Some(super::macro_bss::BssProfile::deserialize(
            &latest[0]["profile"],
        )?))
    }
}

const RECORDED_JOB_CHANGED: &str = "The scheduled recording or visit changed. Its timer was not advanced. Return to the recorded starting position before restarting.";
const AUTONOMOUS_JOB_CHANGED: &str = "The scheduled detour changed during its visit. Its timer was not advanced. Check Roblox before restarting.";

impl BssSchedule {
    fn refresh_profile(
        &mut self,
        account_id: &str,
        records: &[Value],
        pending_completions: &[Value],
    ) -> Result<()> {
        let profile = (ScheduleView {
            account_id,
            records,
            pending_updates: pending_completions,
        })
        .profile()?
        .filter(|profile| !profile.automatic_navigation)
        .ok_or_else(|| {
            AppError::Conflict(
                "The saved Gather profile was removed or switched to automatic travel. Start again from the selected starting position to use the new settings.".into(),
            )
        })?;
        profile.validate()?;
        profile.validate_collection_routes(account_id, records)?;
        self.hotbar.retain_configured(&profile);
        self.profile = profile;
        Ok(())
    }

    fn has_active_recording(&self) -> bool {
        matches!(self.active, Some(BssTask::Job(_)))
    }

    /// A reused ID is not proof that either the scheduled visit or playback
    /// still matches the one that was submitted to the native queue.
    fn validate_active_recording(&self, saved: ScheduleView<'_>) -> Result<()> {
        use super::macro_bss::ScheduleKind;
        let Some(BssTask::Job(recording)) = self.active.as_ref() else {
            return Ok(());
        };
        let changed = || AppError::Conflict(RECORDED_JOB_CHANGED.into());
        let live = saved
            .profile()
            .ok()
            .flatten()
            .filter(|profile| !profile.automatic_navigation)
            .ok_or_else(changed)?;
        let id = &recording.slot.id;
        let program_id = match recording.slot.kind {
            ScheduleKind::Planter => self
                .profile
                .planters
                .iter()
                .find(|job| job.id == *id && planter_tasks::is_current_visit(job, &live.planters))
                .map(|job| job.program_id.as_str()),
            ScheduleKind::Collection => self
                .profile
                .collections
                .iter()
                .find(|job| {
                    job.id == *id
                        && live
                            .collections
                            .iter()
                            .any(|current| collection_tasks::same_visit(current, job))
                })
                .map(|job| job.program_id.as_str()),
        };
        if program_id.is_some_and(|id| recording.matches(id, saved)) {
            Ok(())
        } else {
            Err(changed())
        }
    }

    fn due_job(&self, now: i64) -> Option<ScheduledJob> {
        use super::macro_bss::{ScheduleKind, due_planter};
        use collection_tasks::{DueJob, choose};
        let planter = due_planter(&self.profile.planters, now, false, |_| true);
        let collection = self
            .profile
            .collections
            .iter()
            .filter(|job| job.enabled && job.builtin.is_none() && job.next_due_at <= now)
            .min_by_key(|job| (job.next_due_at, &job.id));
        let (kind, id) = match choose(planter, collection, self.profile.job_priority)? {
            DueJob::Planter(job) => (ScheduleKind::Planter, &job.id),
            DueJob::Collection(job) => (ScheduleKind::Collection, &job.id),
        };
        Some(ScheduledJob {
            kind,
            id: id.clone(),
        })
    }

    /// Only a completed native routine with released inputs acknowledges work.
    /// Consuming the active task also makes repeated observations idempotent.
    fn complete_task(
        &mut self,
        saved: ScheduleView<'_>,
        state: u32,
        keys: u32,
        buttons: u32,
        now: i64,
    ) -> Result<Option<CompletedTask>> {
        if state != 3 {
            return Ok(None);
        }
        if keys != 0 || buttons != 0 {
            return Err(AppError::PermissionDenied(
                "The completed routine still holds inputs. Stop and recalibrate before continuing."
                    .into(),
            ));
        }
        self.validate_active_recording(saved)?;
        let account_id = saved.account_id;
        let Some(task) = self.active.take() else {
            return Ok(None);
        };
        let update = match task {
            BssTask::Gather {
                field_id,
                finishes_round,
                ends_at,
                hotbar,
            } => {
                self.last_field_id = field_id;
                self.last_anchor = Some(ends_at);
                if finishes_round {
                    self.cycles = self.cycles.saturating_add(1);
                }
                return Ok(Some(CompletedTask {
                    was_job: false,
                    update: None,
                    hotbar,
                }));
            }
            BssTask::Job(RecordedJob {
                slot:
                    ScheduledJob {
                        kind: super::macro_bss::ScheduleKind::Planter,
                        id,
                    },
                ..
            }) => {
                let job = self
                    .profile
                    .planters
                    .iter_mut()
                    .find(|job| job.id == id)
                    .ok_or_else(|| {
                        AppError::Internal("Completed planter schedule unavailable".into())
                    })?;
                let update = planter_tasks::completion(job, account_id, now)?;
                job.next_due_at = update["nextDueAt"].as_i64().unwrap();
                update
            }
            BssTask::Job(RecordedJob {
                slot:
                    ScheduledJob {
                        kind: super::macro_bss::ScheduleKind::Collection,
                        id,
                    },
                ..
            }) => {
                let job = self
                    .profile
                    .collections
                    .iter_mut()
                    .find(|job| job.id == id)
                    .ok_or_else(|| {
                        AppError::Internal("Completed collection schedule unavailable".into())
                    })?;
                let previous = job.next_due_at;
                job.next_due_at = now.saturating_add(job.interval_minutes as i64 * 60_000);
                json!({"jobKind":"collection","jobId":job.id,"accountId":account_id,
                    "programId":job.program_id,"category":job.category,"intervalMinutes":job.interval_minutes,
                    "enabled":job.enabled,"previousDueAt":previous,"nextDueAt":job.next_due_at,"completedAt":now})
            }
        };
        Ok(Some(CompletedTask {
            was_job: true,
            update: Some(update),
            hotbar: None,
        }))
    }

    fn next_program(
        &mut self,
        was_job: bool,
        now: i64,
        account_id: &str,
        records: &[Value],
        position: (i32, i32),
    ) -> Result<Option<Program>> {
        // One due job per full gathering cycle prevents a backlog of short
        // cooldowns from starving gathering. Planters and collections share
        // configured category priority, then earliest-due ordering within it.
        if let Some(job) = (!was_job).then(|| self.due_job(now)).flatten() {
            if self.last_anchor != Some(RecordedAnchor::Hive) {
                return Err(AppError::InvalidInput("The completed Gather did not return to the recorded hive position. Start again from the calibrated hive position before running a scheduled visit.".into()));
            }
            let program = match job.kind {
                super::macro_bss::ScheduleKind::Planter => {
                    let slot = self
                        .profile
                        .planters
                        .iter()
                        .find(|slot| slot.id == job.id)
                        .unwrap();
                    let mut program = super::macro_bss::find_collection_program(
                        &slot.program_id,
                        account_id,
                        records,
                    )?;
                    program.loops = 1;
                    program.name = format!("Planter · {}", slot.name);
                    program
                }
                super::macro_bss::ScheduleKind::Collection => {
                    let slot = self
                        .profile
                        .collections
                        .iter()
                        .find(|slot| slot.id == job.id)
                        .unwrap();
                    let mut program = super::macro_bss::find_collection_program(
                        &slot.program_id,
                        account_id,
                        records,
                    )?;
                    program.name = format!("Collection · {}", slot.name);
                    program
                }
            };
            self.active = Some(BssTask::Job(RecordedJob::new(job, &program, records)?));
            return Ok(Some(program));
        }
        if self.profile.loops > 0 && self.cycles >= self.profile.loops {
            return Ok(None);
        }
        self.next_gather(account_id, records, position).map(Some)
    }

    fn next_gather(
        &mut self,
        account_id: &str,
        records: &[Value],
        position: (i32, i32),
    ) -> Result<Program> {
        let cards = &self.profile.field_rotation;
        let next_index = self
            .last_field_id
            .as_ref()
            .and_then(|id| cards.iter().position(|card| &card.id == id))
            .map_or(0, |index| (index + 1) % cards.len());
        let card = cards.get(next_index);
        let selected = card.map(|card| card.profile(&self.profile));
        let profile = selected.as_ref().unwrap_or(&self.profile);
        // Only require an anchor when another trip will actually run. Use the
        // completed program's anchor, not settings refreshed during a detour.
        let starts_at =
            RecordedAnchor::for_route(profile.route_program_id.as_deref(), &profile.field);
        if self
            .last_anchor
            .as_ref()
            .is_some_and(|last| *last != starts_at)
        {
            return Err(AppError::InvalidInput("The field or route starting position changed. Stop and start again from the selected calibrated position before using these settings.".into()));
        }
        let hotbar = self
            .hotbar
            .visit(card.map(|card| card.id.as_str()), profile);
        let (mut program, progress) = profile.plan_cycle(
            account_id,
            records,
            position,
            self.script_progress,
            hotbar
                .as_ref()
                .map_or(&[], |visit| visit.remaining_ms.as_slice()),
        )?;
        if cards.len() > 1 {
            program.name = format!("{} · {}/{}", program.name, next_index + 1, cards.len());
        }
        self.script_progress = progress;
        self.active = Some(BssTask::Gather {
            field_id: card.map(|card| card.id.clone()),
            finishes_round: cards.is_empty() || next_index + 1 == cards.len(),
            ends_at: RecordedAnchor::for_route(
                profile.return_program_id.as_deref(),
                &profile.field,
            ),
            hotbar,
        });
        Ok(program)
    }
}

#[derive(Default)]
pub struct MacroService {
    generation: u64,
    path: Option<PathBuf>,
    native: Option<Native>,
    runtimes: HashMap<String, Runtime>,
    templates: HashMap<u64, (u64, Template)>,
    models: HashMap<String, u64>,
    recording: Option<u64>,
    pending_recording: Option<Program>,
    logs: std::collections::VecDeque<Value>,
    reporting: super::macro_reporting::Reporter,
    scheduled: HashMap<String, BssSchedule>,
    autonomous: HashMap<String, autonomy::AutonomousRun>,
    clients: HashSet<String>,
    last_client_poll: Option<Instant>,
    pending_schedule_updates: Vec<Value>,
    schedule_persistence_error: Option<String>,
    schedule_retry_at: Option<Instant>,
    schedule_retry_delay: Duration,
}
impl MacroService {
    pub fn configure_reporting(&self, records: &[Value]) {
        self.reporting.configure(records);
    }
    pub fn reporting(&self) -> super::macro_reporting::Reporter {
        self.reporting.clone()
    }
    pub fn reporting_snapshot(&self) -> Value {
        self.reporting.snapshot()
    }
    pub fn suspend_reporting(&self) {
        self.reporting
            .set_config(super::macro_reporting::Config::default(), None);
    }
    pub fn remember_client(&mut self, session: &Session) {
        self.clients.insert(session.id.clone());
    }
    pub fn client_ids(&self) -> HashSet<String> {
        self.clients
            .iter()
            .chain(self.runtimes.keys())
            .cloned()
            .collect()
    }
    pub fn retain_clients(&mut self, live: &HashSet<String>) {
        self.clients.retain(|id| live.contains(id));
    }
    pub fn client_poll_due(&mut self) -> bool {
        if self.clients.is_empty() && self.runtimes.is_empty() {
            return false;
        }
        let now = Instant::now();
        if self
            .last_client_poll
            .is_some_and(|last| now.duration_since(last) < Duration::from_secs(1))
        {
            return false;
        }
        self.last_client_poll = Some(now);
        true
    }
    pub fn has_activity(&self) -> bool {
        self.recording.is_some()
            || !self.autonomous.is_empty()
            || !self.scheduled.is_empty()
            || self.runtimes.keys().any(|id| self.owns(id))
    }
    pub fn needs_tick(&self) -> bool {
        !self.runtimes.is_empty()
            || self.recording.is_some()
            || !self.pending_schedule_updates.is_empty()
    }
    /// Expose completed, not-yet-persisted cooldowns to configuration readers.
    /// Reuse the same compare-and-merge rules as the durable outbox writer.
    pub fn apply_pending_completions(&self, records: &mut [Value]) {
        for completion in &self.pending_schedule_updates {
            super::macro_bss::merge_schedule_completion(records, completion);
        }
    }
    pub fn set_library_path(&mut self, path: PathBuf) {
        self.path = Some(path);
    }
    fn native(&mut self) -> Result<&Native> {
        if self.native.is_none() {
            let path = self
                .path
                .clone()
                .or_else(|| option_env!("SENTRA_MACRO_LIBRARY").map(PathBuf::from))
                .ok_or_else(|| {
                    AppError::Unsupported("The macro engine was not built for this platform".into())
                })?;
            self.native = Some(Native::load(&path)?);
            let _ = EMERGENCY_PATH.set(path);
        }
        Ok(self.native.as_ref().unwrap())
    }
    pub fn owns(&self, session_id: &str) -> bool {
        self.runtimes.get(session_id).is_some_and(|runtime| {
            self.native
                .as_ref()
                .and_then(|native| native.status(runtime.id).ok())
                .is_some_and(|status| {
                    matches!(status.state, 1 | 2 | 5) || status.keys > 0 || status.buttons > 0
                })
        })
    }

    pub fn has_bss_run(&self, session_id: &str) -> bool {
        self.scheduled.contains_key(session_id) || self.autonomous.contains_key(session_id)
    }
    fn recorded_gather_paused(&self, session_id: &str) -> bool {
        self.scheduled
            .get(session_id)
            .is_some_and(|schedule| schedule.paused)
    }
    fn require_unpaused_gather(&self, session_id: &str) -> Result<()> {
        if self.recorded_gather_paused(session_id) {
            return Err(AppError::Conflict(
                "Stop the paused Gather before starting another macro or recording.".into(),
            ));
        }
        Ok(())
    }
    pub fn emergency_stop(&mut self) {
        if let Some(native) = &self.native {
            native.emergency();
        }
        self.scheduled.clear();
        self.autonomous.clear();
        self.log(
            "Emergency stop",
            "All macro tasks stopped; input release requested",
        );
    }
    pub fn synchronize_emergency(&mut self) {
        let current = emergency_generation();
        if self.generation != current {
            self.emergency_stop();
            self.generation = current;
        }
    }
    pub fn request_permissions(&mut self) -> Result<Value> {
        self.native()?.request_permissions()?;
        self.native()?.capabilities()
    }
    pub fn context_session(&self, id: u64) -> Result<Session> {
        self.runtimes
            .values()
            .find(|runtime| runtime.id == id)
            .map(|runtime| runtime.session.clone())
            .ok_or_else(|| AppError::InvalidInput("Choose an existing macro runtime".into()))
    }
    /// Explicit user preparation only: foreground the same window the native
    /// runtime will use. This dispatches no game input and requests no permission.
    pub fn focus_client(&mut self, session: &Session) -> Result<Value> {
        let result = self.focus_client_inner(session);
        match &result {
            Ok(_) => self.log_event(
                LogLevel::Info,
                Some(&session.account_id),
                "Client focus",
                "Focused the selected Roblox client",
            ),
            Err(error) => self.log_event(
                if matches!(error, AppError::Cancelled) {
                    LogLevel::Warn
                } else {
                    LogLevel::Error
                },
                Some(&session.account_id),
                "Client focus failed",
                &error.to_string(),
            ),
        }
        result
    }
    fn focus_client_inner(&mut self, session: &Session) -> Result<Value> {
        if self.generation != emergency_generation() {
            return Err(AppError::Cancelled);
        }
        let id = self.context(session)?;
        self.native()?.focus(id)?;
        let status = self.native()?.status(id)?;
        if status.target.pid != session.process.pid as i32
            || status.target.window == 0
            || status.exists != 1
            || status.width == 0
            || status.height == 0
        {
            return Err(AppError::InvalidInput(
                "The selected Roblox window closed. Start again when the client is ready.".into(),
            ));
        }
        if status.focused != 1 || status.minimized != 0 {
            return Err(AppError::PermissionDenied(
                "Roblox could not take foreground focus. Restore the selected client window and try again.".into(),
            ));
        }
        if self.generation != emergency_generation() {
            return Err(AppError::Cancelled);
        }
        Ok(json!({
            "sessionId":session.id, "accountId":session.account_id, "contextId":id,
            "target":{
                "pid":status.target.pid, "windowId":status.target.window,
                "focused":true, "minimized":false, "visible":true,
                "width":status.width, "height":status.height
            }
        }))
    }
    fn log(&mut self, task: &str, message: &str) {
        self.log_event(LogLevel::Info, None, task, message);
    }
    fn log_event(&mut self, level: LogLevel, account_id: Option<&str>, task: &str, message: &str) {
        if self.logs.len() >= 200 {
            self.logs.pop_front();
        }
        let mut event = json!({"timestamp":chrono::Utc::now().timestamp_millis(),"level":level,"task":task,"message":message});
        if let Some(id) = account_id {
            event["accountId"] = json!(id);
        }
        let account_label = account_id
            .and_then(|id| {
                self.runtimes
                    .values()
                    .find(|runtime| runtime.session.account_id == id)
                    .map(|runtime| runtime.session.username.as_str())
            })
            .or(account_id);
        // The native navigation queue has many camera/movement batches. Only
        // host phase changes are useful webhook progress, not every batch.
        let native_batch = task == "start"
            && self.runtimes.values().any(|runtime| {
                account_id == Some(runtime.session.account_id.as_str())
                    && runtime.program_id.starts_with("navigation-")
            });
        if !native_batch {
            self.reporting.emit(&event, account_label);
        }
        self.logs.push_back(event);
    }
    fn context(&mut self, session: &Session) -> Result<u64> {
        if let Some(runtime) = self.runtimes.get(&session.id) {
            if runtime.matches_session(session) {
                return Ok(runtime.id);
            }
            if self.recording == Some(runtime.id) {
                return Err(AppError::Conflict(
                    "Stop and save the original recording before opening the replacement client."
                        .into(),
                ));
            }
            if let Some(native) = &self.native {
                native.destroy(runtime.id)?;
            }
            self.runtimes.remove(&session.id);
            self.scheduled.remove(&session.id);
            self.autonomous.remove(&session.id);
        }
        // Retain crash details until the account is started again, then retire
        // its old terminal context. Never discard held-input ownership or an
        // unfinished recording merely to make room for a replacement client.
        let obsolete: Vec<_> = self
            .runtimes
            .iter()
            .filter(|(key, runtime)| {
                runtime.session.account_id == session.account_id
                    && self.recording != Some(runtime.id)
                    && !self.recorded_gather_paused(key)
            })
            .map(|(id, runtime)| (id.clone(), runtime.id))
            .collect();
        for (previous_id, context_id) in obsolete {
            if let Some(native) = &self.native
                && let Ok(status) = native.status(context_id)
                && matches!(status.state, 0 | 3 | 4 | 6)
                && status.keys == 0
                && status.buttons == 0
                && native.destroy(context_id).is_ok()
            {
                self.runtimes.remove(&previous_id);
                self.scheduled.remove(&previous_id);
                self.autonomous.remove(&previous_id);
                self.clients.remove(&previous_id);
            }
        }
        if self.runtimes.len() >= 32 {
            return Err(AppError::InvalidInput(
                "Remove a stopped macro from Status before opening another".into(),
            ));
        }
        let id = self.native()?.create(session)?;
        self.runtimes.insert(
            session.id.clone(),
            Runtime {
                id,
                session: session.clone(),
                program_id: String::new(),
                task: "idle".into(),
                client_error: None,
                verified_hive_slot: None,
                last_status: None,
            },
        );
        Ok(id)
    }
    pub fn snapshot(&mut self, sessions: &[Session], records: &[Value]) -> Result<Value> {
        let capabilities = self.native()?.capabilities()?;
        let mut runtimes = Vec::new();
        let invalid_sessions: Vec<_> = self
            .runtimes
            .iter()
            .filter(|(key, runtime)| {
                !sessions.iter().any(|current| {
                    runtime.matches_session(current)
                        && current.status == SessionStatus::Running
                        && (!(self.scheduled.contains_key(*key)
                            || self.autonomous.contains_key(*key))
                            || current.place_id == super::macro_bss::PLACE_ID)
                })
            })
            .map(|(key, runtime)| (key.clone(), runtime.id))
            .collect();
        for (key, id) in invalid_sessions {
            let _ = self.native.as_ref().unwrap().control(id, 3);
            self.scheduled.remove(&key);
            self.autonomous.remove(&key);
            self.runtimes.get_mut(&key).unwrap().verified_hive_slot = None;
            self.runtimes
                .get_mut(&key)
                .unwrap()
                .client_error
                .get_or_insert_with(|| {
                    "The selected Roblox session changed; automatic input stopped.".into()
                });
        }

        let keys: Vec<_> = self.runtimes.keys().cloned().collect();
        for key in keys {
            let runtime = &self.runtimes[&key];
            if !sessions.iter().any(|current| {
                runtime.matches_session(current) && current.status == SessionStatus::Running
            }) {
                let _ = self.native.as_ref().unwrap().control(runtime.id, 3);
            }
            let id = runtime.id;
            let (status, status_available) = match self.native.as_ref().unwrap().status(id) {
                Ok(status) => {
                    self.runtimes.get_mut(&key).unwrap().last_status = Some(status);
                    (status, true)
                }
                Err(error) => {
                    // A broken context must not hide healthy clients or their
                    // Stop controls. Retain its identity and mark telemetry stale.
                    self.stop_runtime_with_error(id, error, "Client status unavailable");
                    let runtime = &self.runtimes[&key];
                    (
                        runtime.last_status.unwrap_or_else(|| {
                            Status::unavailable(id, runtime.session.process.pid)
                        }),
                        false,
                    )
                }
            };
            let runtime = &self.runtimes[&key];
            let state = if runtime.client_error.is_some() {
                "error"
            } else if let Some(run) = self.autonomous.get(&runtime.session.id) {
                if run.controller.is_paused() {
                    "paused"
                } else {
                    "running"
                }
            } else if let Some(schedule) = self.scheduled.get(&key)
                && matches!(status.state, 0..=3)
            {
                // A finite batch can finish before its host schedule advances.
                // That gap must not advertise the entire macro as completed.
                if schedule.paused || status.state == 2 {
                    "paused"
                } else {
                    "running"
                }
            } else {
                [
                    "idle",
                    "running",
                    "paused",
                    "completed",
                    "stopped",
                    "recording",
                    "error",
                ]
                .get(status.state as usize)
                .copied()
                .unwrap_or("error")
            };
            runtimes.push(json!({
                "id":runtime.id, "accountId":runtime.session.account_id,
                "sessionId":runtime.session.id, "programId":runtime.program_id,
                "state":state, "statusAvailable":status_available,
                "task":runtime.task, "actionIndex":status.index,
                "loop":status.loops, "elapsedMs":status.elapsed,
                "dispatchedEvents":status.dispatched, "error":runtime.client_error.clone().unwrap_or_else(|| message(&status.message)),
                "heldKeys":status.keys, "heldButtons":status.buttons,
                "recordingActions":status.recording_actions,
                "target":{
                    "pid":status.target.pid, "windowId":status.target.window,
                    "focused":status.focused==1, "minimized":status.minimized==1,
                    "visible":status.exists==1&&status.minimized==0,
                    "width":status.width,"height":status.height,
                    "cursorX":status.x,"cursorY":status.y
                }
            }));
        }
        let mut profiles = serde_json::Map::new();
        let (account_settings, mut migration_errors) =
            super::macro_account_settings::available(records);
        let mut templates = Vec::new();
        let mut programs = Vec::new();
        for record in records {
            match record["kind"].as_str() {
                Some("bssProfile") => {
                    if let Some(id) = record["accountId"].as_str() {
                        let parsed: Result<super::macro_bss::BssProfile> =
                            serde_json::from_value(record["profile"].clone()).map_err(Into::into);
                        match parsed.and_then(|mut profile| {
                            if let Some(settings) = account_settings.get(id) {
                                settings.apply(&mut profile)?;
                            }
                            Ok(profile)
                        }) {
                            Ok(profile) => {
                                profiles.insert(id.into(), json!(profile));
                            }
                            Err(error) => migration_errors.push(json!({
                                "id":id, "kind":"profile", "accountId":id,
                                "name":"Gather profile", "error":error.to_string()
                            })),
                        }
                    } else {
                        migration_errors.push(json!({
                            "id":record["id"], "name":"Gather profile",
                            "error":"The saved profile has no account. Import it for the intended account."
                        }));
                    }
                }
                Some("template") => templates.push(record["template"].clone()),
                Some(
                    "model" | "bssPreset" | "bssAccountSettings" | "reporting" | "preferences",
                ) => {}
                _ => match migrate(record.clone()) {
                    Ok(program) => programs.push(json!(program)),
                    Err(error) => migration_errors.push(
                        json!({"id":record["id"],"name":record["name"],"error":error.to_string()}),
                    ),
                },
            }
        }
        Ok(
            json!({"capabilities":capabilities,"sessions":sessions,"programs":programs,"profiles":profiles,"accountSettings":account_settings,"templates":templates,"runtimes":runtimes,"recording":self.recording,"logs":self.logs,"migrationErrors":migration_errors,"reporting":self.reporting.snapshot()}),
        )
    }
    pub fn start(
        &mut self,
        session: &Session,
        program: &Program,
        records: &[Value],
    ) -> Result<Value> {
        let result = self.start_inner(session, program, records);
        if let Err(error) = &result {
            self.log_event(
                if matches!(error, AppError::Cancelled) {
                    LogLevel::Warn
                } else {
                    LogLevel::Error
                },
                Some(&session.account_id),
                "Start failed",
                &error.to_string(),
            );
        }
        result
    }
    fn start_inner(
        &mut self,
        session: &Session,
        program: &Program,
        records: &[Value],
    ) -> Result<Value> {
        if self.generation != emergency_generation() {
            return Err(AppError::Cancelled);
        }
        program.validate()?;
        if program
            .account_id
            .as_ref()
            .is_some_and(|id| id != &session.account_id)
        {
            return Err(AppError::PermissionDenied(
                "This macro is assigned to another account".into(),
            ));
        }
        let id = self.context(session)?;
        self.require_unpaused_gather(&session.id)?;
        let mut actions = Vec::with_capacity(program.actions.len());
        for action in &program.actions {
            let (kind, code, x) = match action.gather_timing {
                Some(GatherTiming::Checkpoint(ms)) => (11, ms, 0),
                Some(GatherTiming::HotbarTap(rule)) => (12, action.key, i32::from(rule)),
                None => (
                    match action.tool_click_boundary {
                        Some(boundary) => boundary as u32,
                        None => action_kind(&action.kind)?,
                    },
                    action.key,
                    action.x,
                ),
            };
            let mut next = NativeAction {
                kind,
                code,
                x,
                y: action.y,
                delay_ms: action.delay_ms,
                duration_ms: action.duration_ms,
                threshold: action.threshold,
                skip_count: action.skip_count,
                reserved: u32::from(action.invert),
                ..NativeAction::default()
            };
            if matches!(next.kind, 7 | 8) {
                if !self.templates.contains_key(&action.template_id) {
                    let template =
                        Template::deserialize(input_template(records, action.template_id)?)?;
                    let native_id = self.native()?.template(&template)?;
                    self.templates.insert(template.id, (native_id, template));
                }
                let (native_id, template) = &self.templates[&action.template_id];
                next.template_id = *native_id;
                if action.x == 0 && action.y == 0 {
                    next.x = template.x;
                    next.y = template.y;
                }
            }
            actions.push(next);
        }
        self.native()?
            .start(id, &actions, program.loops, program.speed)?;
        self.scheduled.remove(&session.id);
        self.autonomous.remove(&session.id);
        let runtime = self.runtimes.get_mut(&session.id).unwrap();
        runtime.program_id = program.id.clone();
        runtime.task = program.name.clone();
        runtime.client_error = None;
        self.log_event(
            LogLevel::Info,
            Some(&session.account_id),
            "start",
            &format!("Started {}", program.name),
        );
        Ok(json!({"contextId":id,"state":"running"}))
    }
    pub fn control(&mut self, id: u64, command: u32, records: &[Value]) -> Result<Value> {
        if !matches!(command, 1..=4) {
            return Err(AppError::InvalidInput("Unknown macro control".into()));
        }
        let runtime = self.runtimes.values().find(|runtime| runtime.id == id);
        let account_id = runtime.map(|runtime| runtime.session.account_id.clone());
        let session_id = runtime.map(|runtime| runtime.session.id.clone());
        let message = match command {
            1 => "Paused",
            2 => "Resumed",
            3 => "Stopped",
            _ => "Released held inputs",
        };
        if self.control_autonomous(id, command)? {
            self.log_event(LogLevel::Info, account_id.as_deref(), "Macro", message);
            return Ok(Value::Null);
        }
        if self.recording == Some(id) && command != 3 {
            let error = AppError::Conflict(
                "Stop recording before controlling playback or releasing its inputs.".into(),
            );
            return Err(self.report_runtime_error(id, error, "Macro control failed"));
        }
        if let Some(key) = session_id.as_deref()
            && let Some(schedule) = self.scheduled.get(key)
            && schedule.has_active_recording()
        {
            if matches!(command, 1 | 4) {
                // A recording has no live prompt or position checks. Native
                // Pause could restore a held E/click or finish an interrupted
                // route from a changed position. Cancel just this run instead.
                self.interrupt_scheduled_visit(key, id,
                    "Scheduled recording interrupted. Its timer was not advanced. Return to the recorded starting position before restarting.")?;
                return Ok(Value::Null);
            }
            if command == 2
                && let Err(error) = schedule.validate_active_recording(ScheduleView {
                    account_id: account_id.as_deref().unwrap(),
                    records,
                    pending_updates: &self.pending_schedule_updates,
                })
            {
                return Err(self.stop_runtime_with_error(id, error, "BSS stopped"));
            }
        }
        // Stop is final. Release preserves the native paused queue, but clears
        // its held keys; that partial route can no longer acknowledge a job.
        if matches!(command, 3 | 4)
            && let Some(key) = session_id.as_deref()
        {
            self.scheduled.remove(key);
        }
        let result = match (command, session_id.as_deref()) {
            (1, Some(key))
                if self.scheduled.get(key).is_some_and(|schedule| {
                    matches!(schedule.active, Some(BssTask::Gather { .. }))
                }) =>
            {
                self.control_recorded_gather(key, id, command)
            }
            (2, Some(key)) if self.recorded_gather_paused(key) => {
                // A blocked Resume must leave the Gather paused.
                self.control_recorded_gather(key, id, command)?;
                Ok(())
            }
            _ => self.native().and_then(|native| native.control(id, command)),
        };
        match result {
            Ok(()) => {
                self.log_event(LogLevel::Info, account_id.as_deref(), "Macro", message);
                Ok(Value::Null)
            }
            Err(error) => Err(self.stop_runtime_with_error(id, error, "Macro control failed")),
        }
    }
    fn control_recorded_gather(&mut self, key: &str, id: u64, command: u32) -> Result<()> {
        let pausing = command == 1;
        if pausing && self.recorded_gather_paused(key) {
            return Ok(());
        }
        let generation = self.generation;
        if !pausing && generation != emergency_generation() {
            return Err(AppError::Cancelled);
        }
        let native = self.native()?;
        if let Err(error) = native.control(id, command) {
            // The worker can finish after the caller's status read, even
            // after accepting Pause at the tail of a batch. A released
            // completion needs only host control, never a replacement queue.
            let Ok(status) = native.status(id) else {
                return Err(error);
            };
            if !status.released_completion() {
                return Err(error);
            }
            if !pausing {
                if status.exists != 1 || status.focused != 1 || status.minimized != 0 {
                    return Err(AppError::Conflict(
                        "Bring the selected Roblox window to the front and try Resume again."
                            .into(),
                    ));
                }
                if native.capabilities()?["input"] != true {
                    return Err(AppError::PermissionDenied(
                        "Native input and Input Monitoring permissions are required before resuming."
                            .into(),
                    ));
                }
                if generation != emergency_generation() {
                    return Err(AppError::Cancelled);
                }
            }
        }
        // Also fence the watchdog when native Pause succeeds. The worker may
        // still publish completion after the final released loop.
        self.scheduled.get_mut(key).unwrap().paused = pausing;
        Ok(())
    }
    pub fn control_all(&mut self, command: u32, records: &[Value]) -> Result<Value> {
        if command == 3 {
            self.scheduled.clear();
        }
        let ids: Vec<_> = self
            .runtimes
            .iter()
            .map(|(key, runtime)| (key.clone(), runtime.id))
            .collect();
        let mut errors = Vec::new();
        for (key, id) in ids {
            if matches!(command, 1 | 2) {
                if let Some(run) = self.autonomous.get(&key) {
                    if run.controller.is_paused() == (command == 1) {
                        continue;
                    }
                } else if self.recorded_gather_paused(&key) {
                    if command == 1 {
                        continue;
                    }
                } else {
                    match self.native().and_then(|native| native.status(id)) {
                        Ok(status)
                            if status.state == command
                                || (command == 1
                                    && status.state == 3
                                    && self.scheduled.contains_key(&key)) => {}
                        Ok(_) => continue,
                        Err(error) => {
                            let error =
                                self.stop_runtime_with_error(id, error, "Macro control failed");
                            errors.push(json!({"id":id,"error":error.to_string()}));
                            continue;
                        }
                    }
                }
            }
            if let Err(error) = self.control(id, command, records) {
                errors.push(json!({"id":id,"error":error.to_string()}));
            }
        }
        Ok(json!({"errors":errors}))
    }
    pub fn close_context(&mut self, id: u64) -> Result<Value> {
        let key = self
            .runtimes
            .iter()
            .find(|(_, runtime)| runtime.id == id)
            .map(|(key, _)| key.clone())
            .ok_or_else(|| AppError::InvalidInput("This macro is no longer in Status".into()))?;
        if self.recording == Some(id) {
            return Err(AppError::Conflict(
                "Save the recording before removing it".into(),
            ));
        }
        if self.scheduled.contains_key(&key) || self.autonomous.contains_key(&key) {
            return Err(AppError::Conflict(
                "Stop this macro before removing it".into(),
            ));
        }
        if self
            .native()?
            .status(id)
            .is_ok_and(|status| matches!(status.state, 1 | 2 | 5))
        {
            return Err(AppError::Conflict(
                "Stop this macro before removing it".into(),
            ));
        }
        // Destroy performs its own stop/join/release. If cleanup fails, retain
        // this row so its input ownership can still be inspected and released.
        if let Err(error) = self.native()?.destroy(id) {
            return Err(self.report_runtime_error(id, error, "Remove macro failed"));
        }
        self.runtimes.remove(&key);
        self.clients.remove(&key);
        Ok(Value::Null)
    }
    fn report_runtime_error(&mut self, id: u64, error: AppError, task: &str) -> AppError {
        let detail = error.to_string();
        let mut changed = true;
        let account_id = self
            .runtimes
            .values_mut()
            .find(|runtime| runtime.id == id)
            .map(|runtime| {
                changed = runtime.client_error.as_deref() != Some(detail.as_str());
                runtime.client_error = Some(detail.clone());
                runtime.session.account_id.clone()
            });
        if changed {
            self.log_event(LogLevel::Error, account_id.as_deref(), task, &detail);
        }
        error
    }
    fn stop_runtime_with_error(&mut self, id: u64, error: AppError, task: &str) -> AppError {
        if let Some(key) = self
            .runtimes
            .iter()
            .find(|(_, runtime)| runtime.id == id)
            .map(|(key, _)| key.clone())
        {
            self.scheduled.remove(&key);
            self.autonomous.remove(&key);
        }
        let cleanup = self
            .native
            .as_ref()
            .ok_or_else(|| AppError::Internal("The native input engine is unavailable".into()))
            .and_then(|native| native.control(id, 3));
        let error = match cleanup {
            Ok(()) => error,
            Err(cleanup_error) => AppError::Internal(format!(
                "{error} Input cleanup needs attention: {cleanup_error}"
            )),
        };
        self.report_runtime_error(id, error, task)
    }

    fn interrupt_scheduled_visit(&mut self, key: &str, id: u64, detail: &str) -> Result<()> {
        // Withdraw the job even if native cleanup fails. Later completion
        // telemetry cannot acknowledge it and Resume cannot replay its queue.
        self.scheduled.remove(key);
        self.autonomous.remove(key);
        if let Err(error) = self.native().and_then(|native| native.control(id, 3)) {
            return Err(self.stop_runtime_with_error(id, error, "Scheduled visit stop failed"));
        }
        let runtime = self.runtimes.get_mut(key).unwrap();
        runtime.task = "Scheduled visit interrupted".into();
        let account = runtime.session.account_id.clone();
        self.log_event(
            LogLevel::Warn,
            Some(&account),
            "Scheduled visit interrupted",
            detail,
        );
        Ok(())
    }

    pub fn save_with_schedule_guard(
        &mut self,
        records: &[Value],
        publish: impl FnOnce() -> Result<()>,
    ) -> Result<()> {
        self.stop_changed_jobs(records)?;
        publish()?;
        // Retire changed retries at commit, even when no Gather boundary sees
        // the change before a later save restores the old visit.
        for (key, run) in &mut self.autonomous {
            if let Some(runtime) = self.runtimes.get(key) {
                run.retain_collection_retries(ScheduleView {
                    account_id: &runtime.session.account_id,
                    records,
                    pending_updates: &self.pending_schedule_updates,
                });
            }
        }
        Ok(())
    }

    /// The save path holds the engine lock. Withdraw affected native queues
    /// before publishing edited inputs, not at a later watchdog tick when a
    /// queued key-down could already have run. Built-in travel can send an
    /// authored cannon E before it reaches the endpoint's live-config gates.
    fn stop_changed_jobs(&mut self, records: &[Value]) -> Result<()> {
        let changed: Vec<_> =
            self.runtimes
                .iter()
                .filter_map(|(key, runtime)| {
                    let saved = ScheduleView {
                        account_id: &runtime.session.account_id,
                        records,
                        pending_updates: &self.pending_schedule_updates,
                    };
                    let detail =
                        if self.scheduled.get(key).is_some_and(|schedule| {
                            schedule.validate_active_recording(saved).is_err()
                        }) {
                            RECORDED_JOB_CHANGED
                        } else if self
                            .autonomous
                            .get(key)
                            .is_some_and(|run| run.detour_visit_changed(saved))
                        {
                            AUTONOMOUS_JOB_CHANGED
                        } else {
                            return None;
                        };
                    Some((key.clone(), runtime.id, detail))
                })
                .collect();
        for (key, id, detail) in changed {
            self.interrupt_scheduled_visit(&key, id, detail)?;
        }
        Ok(())
    }
    pub fn record_start(&mut self, session: &Session) -> Result<Value> {
        if self.generation != emergency_generation() {
            return Err(AppError::Cancelled);
        }
        if self.recording.is_some() {
            return Err(AppError::Conflict(
                "Finish saving or discard the current recording before recording another".into(),
            ));
        }
        if self.pending_recording.is_some() {
            return Err(AppError::Conflict(
                "Save the captured recording before starting another".into(),
            ));
        }
        // Navigation can own a run while the finite native batch is idle.
        // Native playback state alone cannot protect a recording in that gap.
        if !self.autonomous.is_empty() {
            return Err(AppError::Conflict(
                "Stop automatic travel before starting a recording".into(),
            ));
        }
        let id = self.context(session)?;
        self.require_unpaused_gather(&session.id)?;
        self.native()?.record_start(id)?;
        self.runtimes.get_mut(&session.id).unwrap().client_error = None;
        self.recording = Some(id);
        Ok(json!({"contextId":id}))
    }
    pub fn record_stop(&mut self) -> Result<Program> {
        if let Some(program) = &self.pending_recording {
            return Ok(program.clone());
        }
        let id = self
            .recording
            .ok_or_else(|| AppError::InvalidInput("There is no active recording".into()))?;
        let actions = self.native()?.record_stop(id)?;
        let names = [
            "wait",
            "keyDown",
            "keyUp",
            "mouseMove",
            "mouseDown",
            "mouseUp",
            "scroll",
            "waitImage",
            "ifImage",
        ];
        let program = Program {
            version: 2,
            id: uuid::Uuid::new_v4().to_string(),
            name: "Recorded macro".into(),
            description: String::new(),
            speed: 1.0,
            loops: 1,
            account_id: self
                .runtimes
                .values()
                .find(|runtime| runtime.id == id)
                .map(|runtime| runtime.session.account_id.clone()),
            extra: HashMap::new(),
            actions: actions
                .into_iter()
                .map(|action| Action {
                    kind: names
                        .get(action.kind as usize)
                        .unwrap_or(&"wait")
                        .to_string(),
                    key: action.code,
                    x: action.x,
                    y: action.y,
                    delay_ms: action.delay_ms,
                    duration_ms: action.duration_ms,
                    template_id: 0,
                    threshold: 0.9,
                    skip_count: action.skip_count,
                    invert: false,
                    tool_click_boundary: None,
                    gather_timing: None,
                })
                .collect(),
        };
        if let Err(error) = program.validate() {
            self.recording = None;
            return Err(error);
        }
        self.pending_recording = Some(program.clone());
        Ok(program)
    }
    pub fn recording_saved(&mut self) {
        self.pending_recording = None;
        self.recording = None;
    }
    pub fn capture(&mut self, session: &Session) -> Result<Value> {
        let id = self.context(session)?;
        self.native()?.capture(id)
    }
    pub fn invalidate_template(&mut self, id: u64) {
        if let Some((native_id, _)) = self.templates.remove(&id)
            && let Some(native) = &self.native
        {
            unsafe {
                if let Ok(destroy) = native
                    .library
                    .get::<unsafe extern "C" fn(u64)>(b"sm_template_destroy\0")
                {
                    destroy(native_id);
                }
            }
        }
    }
    pub fn start_bss(
        &mut self,
        session: &Session,
        profile: super::macro_bss::BssProfile,
        records: &[Value],
    ) -> Result<Value> {
        let result = self.start_bss_inner(session, profile, records);
        if let Err(error) = &result {
            self.log_event(
                if matches!(error, AppError::Cancelled) {
                    LogLevel::Warn
                } else {
                    LogLevel::Error
                },
                Some(&session.account_id),
                "BSS start failed",
                &error.to_string(),
            );
        }
        result
    }
    fn start_bss_inner(
        &mut self,
        session: &Session,
        profile: super::macro_bss::BssProfile,
        records: &[Value],
    ) -> Result<Value> {
        if session.place_id != super::macro_bss::PLACE_ID {
            return Err(AppError::InvalidInput(
                "Choose a tracked Bee Swarm Simulator client".into(),
            ));
        }
        profile.validate()?;
        profile.validate_collection_routes(&session.account_id, records)?;
        if hotbar::has_rules(&profile) {
            self.native()?.gather_query()?;
        }
        if profile.automatic_navigation {
            return self.start_autonomous(session, profile, records);
        }
        let id = self.context(session)?;
        let geometry = self.native()?.status(id)?;
        let position = ((geometry.width / 2) as i32, (geometry.height / 2) as i32);
        for planter in profile.planters.iter().filter(|planter| planter.enabled) {
            super::macro_bss::find_collection_program(
                &planter.program_id,
                &session.account_id,
                records,
            )?;
        }
        let mut schedule = BssSchedule {
            profile,
            ..BssSchedule::default()
        };
        let program = schedule.next_gather(&session.account_id, records, position)?;
        let result = self.start(session, &program, records)?;
        self.scheduled.insert(session.id.clone(), schedule);
        Ok(result)
    }
    /// Called by the shared watchdog. A completed API sequence means only its
    /// actions were dispatched; no game reward or collection is inferred.
    pub fn tick(&mut self, sessions: &[Session], records: &[Value]) -> Vec<Value> {
        self.configure_reporting(records);
        self.synchronize_emergency();
        let ids: Vec<_> = self.runtimes.keys().cloned().collect();
        for session_id in ids {
            let Some(runtime) = self.runtimes.get(&session_id) else {
                continue;
            };
            let Some(session) = sessions.iter().find(|session| {
                runtime.matches_session(session)
                    && session.status == SessionStatus::Running
                    && (!self.has_bss_run(&session_id)
                        || session.place_id == super::macro_bss::PLACE_ID)
            }) else {
                if runtime.client_error.is_none() {
                    let id = runtime.id;
                    let account_id = runtime.session.account_id.clone();
                    let mut reason = sessions.iter().find(|session| session.id == session_id)
                        .and_then(|session| session.last_error.clone())
                        .unwrap_or_else(|| "The Roblox client closed or changed connection. The macro stopped; start again when the client is ready.".into());
                    if let Some(native) = &self.native
                        && let Err(error) = native.control(id, 3)
                    {
                        reason.push_str(&format!(" Input cleanup needs attention: {error}"));
                    }
                    self.runtimes.get_mut(&session_id).unwrap().client_error = Some(reason.clone());
                    self.log_event(
                        LogLevel::Error,
                        Some(&account_id),
                        "Client stopped",
                        &reason,
                    );
                }
                self.scheduled.remove(&session_id);
                self.autonomous.remove(&session_id);
                self.runtimes
                    .get_mut(&session_id)
                    .unwrap()
                    .verified_hive_slot = None;
                continue;
            };
            let id = runtime.id;
            let status = match self.native.as_ref().unwrap().status(id) {
                Ok(status) => status,
                Err(error) => {
                    let error = AppError::Internal(format!(
                        "The client status became unavailable; automatic input stopped: {error}"
                    ));
                    self.stop_runtime_with_error(id, error, "Client status unavailable");
                    continue;
                }
            };
            if self.autonomous.contains_key(&session_id) {
                self.tick_autonomous(session, records, &status);
                continue;
            }
            if matches!(status.state, 4 | 6) {
                if status.state == 6 && runtime.client_error.is_none() {
                    let reason = message(&status.message);
                    let error = AppError::Internal(if reason.trim().is_empty() {
                        "Native movement failed. Start the macro again.".into()
                    } else {
                        reason
                    });
                    self.stop_runtime_with_error(id, error, "Routine error");
                } else if status.state == 4 && self.scheduled.contains_key(&session_id) {
                    let error = AppError::Internal(
                        "The scheduled route stopped before finishing. Its cooldown was not advanced."
                            .into(),
                    );
                    self.stop_runtime_with_error(id, error, "BSS stopped");
                }
                self.scheduled.remove(&session_id);
                continue;
            }
            if status.state != 3 || self.recorded_gather_paused(&session_id) {
                continue;
            }
            // Pause task advancement if repeated storage failures exhaust the
            // bounded outbox. The completed native routine stays retrievable.
            if self.pending_schedule_updates.len() >= 128 {
                continue;
            }
            let Some(mut schedule) = self.scheduled.remove(&session_id) else {
                continue;
            };
            let completed = match schedule.complete_task(
                ScheduleView {
                    account_id: &session.account_id,
                    records,
                    pending_updates: &self.pending_schedule_updates,
                },
                status.state,
                status.keys,
                status.buttons,
                chrono::Utc::now().timestamp_millis(),
            ) {
                Ok(Some(completed)) => completed,
                Ok(None) => {
                    self.scheduled.insert(session_id, schedule);
                    continue;
                }
                Err(error) => {
                    self.stop_runtime_with_error(id, error, "BSS stopped");
                    continue;
                }
            };
            if let Some(visit) = completed.hotbar {
                match self.native.as_ref().unwrap().gather_progress(id) {
                    Ok(progress) => schedule.hotbar.credit(visit, progress),
                    Err(error) => {
                        self.stop_runtime_with_error(id, error, "BSS stopped");
                        continue;
                    }
                }
            }
            if let Some(update) = completed.update {
                self.log_event(
                    LogLevel::Info,
                    Some(&session.account_id),
                    "Scheduled route completed",
                    "Recorded route playback finished; its cooldown is queued for saving.",
                );
                self.queue_schedule_completion(update);
            }
            if let Err(error) = schedule.refresh_profile(
                &session.account_id,
                records,
                &self.pending_schedule_updates,
            ) {
                self.stop_runtime_with_error(id, error, "BSS stopped");
                continue;
            }
            let next = match schedule.next_program(
                completed.was_job,
                chrono::Utc::now().timestamp_millis(),
                &session.account_id,
                records,
                ((status.width / 2) as i32, (status.height / 2) as i32),
            ) {
                Ok(Some(program)) => Ok(program),
                Ok(None) => continue,
                Err(error) => Err(error),
            };
            match next.and_then(|program| self.start(session, &program, records)) {
                Ok(_) => {
                    self.scheduled.insert(session_id, schedule);
                }
                Err(error) => {
                    self.stop_runtime_with_error(id, error, "BSS stopped");
                }
            }
        }
        self.schedule_updates_to_save(Instant::now())
    }

    fn schedule_updates_to_save(&self, now: Instant) -> Vec<Value> {
        if self
            .schedule_retry_at
            .is_some_and(|retry_at| now < retry_at)
        {
            return Vec::new();
        }
        self.pending_schedule_updates.clone()
    }

    fn queue_schedule_completion(&mut self, completion: Value) {
        if let Some(pending) = self.pending_schedule_updates.iter_mut().find(|pending| {
            super::macro_bss::same_completion_job(pending, &completion)
                && pending["nextDueAt"] == completion["previousDueAt"]
        }) {
            pending["nextDueAt"] = completion["nextDueAt"].clone();
            if let Some(completed_at) = completion.get("completedAt") {
                pending["completedAt"] = completed_at.clone();
            } else if let Some(pending) = pending.as_object_mut() {
                pending.remove("completedAt");
            }
        } else if !self.pending_schedule_updates.contains(&completion) {
            self.pending_schedule_updates.push(completion);
        }
    }

    #[cfg(test)]
    pub fn ack_schedule_updates(&mut self, committed: &[Value]) {
        self.ack_schedule_updates_with_deadlines(committed, &[]);
    }

    pub fn ack_schedule_updates_with_deadlines(
        &mut self,
        committed: &[Value],
        applied_deadlines: &[Option<i64>],
    ) {
        self.pending_schedule_updates.retain_mut(|pending| {
            for (index, completion) in committed.iter().enumerate() {
                if *pending == *completion {
                    return false;
                }
                // A newer completion may have coalesced while an older write
                // was in progress. Advance its compare-and-swap base only.
                if super::macro_bss::same_completion_job(pending, completion)
                    && pending["previousDueAt"] == completion["previousDueAt"]
                {
                    pending["previousDueAt"] = match applied_deadlines.get(index) {
                        Some(Some(deadline)) => json!(deadline),
                        // A target change or explicit reschedule superseded
                        // this completion and its newer coalesced continuation.
                        Some(None) => return false,
                        None => completion["nextDueAt"].clone(),
                    };
                }
            }
            true
        });
        self.schedule_persistence_error = None;
        self.schedule_retry_at = None;
        self.schedule_retry_delay = Duration::ZERO;
    }

    pub fn report_schedule_persistence_error(&mut self, error: &str) {
        self.schedule_retry_delay = self
            .schedule_retry_delay
            .saturating_mul(2)
            .clamp(Duration::from_secs(1), Duration::from_secs(30));
        self.schedule_retry_at = Some(Instant::now() + self.schedule_retry_delay);
        if self.schedule_persistence_error.as_deref() != Some(error) {
            self.log_event(
                LogLevel::Error,
                None,
                "Schedule save failed",
                &format!("{error}. Completion updates are retained for retry."),
            );
            self.schedule_persistence_error = Some(error.into());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(target_os = "macos")]
    mod recorded_pause;

    #[cfg(target_os = "macos")]
    pub(super) fn fake_engine() -> (MacroService, tempfile::TempDir) {
        let source = std::env::var_os("SENTRA_MACRO_FAKE_DYLIB")
            .expect("Set SENTRA_MACRO_FAKE_DYLIB to the runtime built with platform_fake.cpp");
        // Each test gets a fresh native manager, even if tests run concurrently.
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("libSentraMacroFake.dylib");
        std::fs::copy(source, &path).unwrap();
        let native = Native::load(&path).unwrap();
        assert_eq!(
            native.capabilities().unwrap()["backend"],
            "Deterministic unit-test adapter",
            "never submit test input to a real adapter"
        );
        // Bypass the packaged library fallback and the global Emergency Stop path.
        let engine = MacroService {
            native: Some(native),
            generation: emergency_generation(),
            ..MacroService::default()
        };
        (engine, temp)
    }

    #[test]
    fn recording_counts_as_activity_without_requesting_a_native_status() {
        let mut engine = MacroService::default();
        assert!(!engine.has_activity());
        engine.recording = Some(42);
        assert!(engine.has_activity());
        engine.recording = None;
        assert!(!engine.has_activity());
    }

    #[test]
    fn context_focus_resolves_its_original_account_and_rejects_unknown_ids() {
        let session = super::super::monitor::tests::session_fixture("macro-owned");
        let mut engine = MacroService::default();
        engine.runtimes.insert(
            session.id.clone(),
            Runtime {
                id: 42,
                session: session.clone(),
                program_id: "route".into(),
                task: "Gather".into(),
                client_error: None,
                verified_hive_slot: None,
                last_status: None,
            },
        );
        let resolved = engine.context_session(42).unwrap();
        assert_eq!(resolved.id, session.id);
        assert_eq!(resolved.account_id, session.account_id);
        assert_eq!(resolved.process.started_at, session.process.started_at);
        assert!(engine.context_session(43).is_err());
    }

    #[test]
    fn a_replaced_client_cannot_destroy_an_unsaved_recording_context() {
        let session = super::super::monitor::tests::session_fixture("macro-owned");
        let mut engine = MacroService::default();
        engine.runtimes.insert(
            session.id.clone(),
            Runtime {
                id: 42,
                session: session.clone(),
                program_id: String::new(),
                task: "idle".into(),
                client_error: None,
                verified_hive_slot: None,
                last_status: None,
            },
        );
        engine.recording = Some(42);
        engine.tick(&[], &[]);
        let mut replacement = session.clone();
        replacement.process.started_at += 1;
        assert!(matches!(
            engine.context(&replacement),
            Err(AppError::Conflict(_))
        ));
        assert_eq!(engine.recording, Some(42));
        assert_eq!(
            engine.context_session(42).unwrap().process.started_at,
            session.process.started_at
        );
    }

    #[test]
    fn macro_keeps_crash_details_visible_without_a_watcher_or_native_handle() {
        let session = super::super::monitor::tests::session_fixture("macro-owned");
        let mut engine = MacroService::default();
        engine.remember_client(&session);
        assert!(engine.client_ids().contains(&session.id));
        engine.runtimes.insert(
            session.id.clone(),
            Runtime {
                id: 1,
                session: session.clone(),
                program_id: "route".into(),
                task: "Gather".into(),
                client_error: None,
                verified_hive_slot: None,
                last_status: None,
            },
        );
        engine.tick(&[], &[]);
        assert!(
            engine.runtimes[&session.id]
                .client_error
                .as_ref()
                .unwrap()
                .contains("client closed")
        );
        assert_eq!(engine.logs.len(), 1);
        engine.tick(&[], &[]);
        assert_eq!(engine.logs.len(), 1);
    }
    fn scheduled_profile() -> BssSchedule {
        BssSchedule {
            profile: super::super::macro_bss::BssProfile {
                route_program_id: Some("outbound".into()),
                return_program_id: Some("inbound".into()),
                planters: vec![super::super::macro_bss::Planter {
                    id: "slot".into(),
                    name: "Paper".into(),
                    field: "Clover".into(),
                    program_id: "harvest".into(),
                    enabled: true,
                    ..super::super::macro_bss::Planter::default()
                }],
                ..super::super::macro_bss::BssProfile::default()
            },
            cycles: 1,
            active: Some(BssTask::Gather {
                field_id: None,
                finishes_round: true,
                ends_at: RecordedAnchor::Hive,
                hotbar: None,
            }),
            last_anchor: Some(RecordedAnchor::Hive),
            ..BssSchedule::default()
        }
    }

    #[test]
    fn recorded_gather_cannot_continue_after_its_travel_mode_changes() {
        use super::super::macro_bss::{BssProfile, profile_record};
        let mut schedule = scheduled_profile();
        schedule.profile = BssProfile::default();
        let automatic = BssProfile {
            automatic_navigation: true,
            ..schedule.profile.clone()
        };
        assert!(matches!(
            schedule.refresh_profile("account", &[profile_record("account", &automatic)], &[]),
            Err(AppError::Conflict(_))
        ));
        assert!(!schedule.profile.automatic_navigation);
    }

    #[test]
    fn a_missing_saved_profile_cannot_arm_a_stale_recorded_visit() {
        let mut schedule = scheduled_profile();
        assert!(schedule.due_job(1).is_some());
        assert!(matches!(
            schedule.refresh_profile("account", &[], &[]),
            Err(AppError::Conflict(_))
        ));
    }
    fn completion(previous: i64, next: i64) -> Value {
        json!({"accountId":"account","planterId":"slot","programId":"harvest","field":"Clover","intervalMinutes":120,"enabled":true,"previousDueAt":previous,"nextDueAt":next})
    }

    #[test]
    fn configuration_reads_overlay_pending_cooldowns_without_overwriting_new_schedules() {
        let mut engine = MacroService::default();
        engine.pending_schedule_updates.push(completion(0, 5000));
        let schedule = scheduled_profile();
        let mut records = [super::super::macro_bss::profile_record(
            "account",
            &schedule.profile,
        )];
        engine.apply_pending_completions(&mut records);
        assert_eq!(records[0]["profile"]["planters"][0]["nextDueAt"], 5000);
        records[0]["profile"]["planters"][0]["nextDueAt"] = json!(9000);
        engine.apply_pending_completions(&mut records);
        assert_eq!(records[0]["profile"]["planters"][0]["nextDueAt"], 9000);
    }

    fn collection_schedule() -> BssSchedule {
        let mut schedule = scheduled_profile();
        schedule
            .profile
            .collections
            .push(super::super::macro_bss::Collection {
                id: "collection".into(),
                name: "Dispenser".into(),
                program_id: "collect".into(),
                enabled: true,
                ..super::super::macro_bss::Collection::default()
            });
        schedule
    }

    #[test]
    fn routine_priority_only_reorders_due_enabled_jobs() {
        use super::super::macro_bss::{JobPriority, ScheduleKind};
        let mut schedule = collection_schedule();
        schedule.profile.planters[0].next_due_at = 100;
        schedule.profile.collections[0].next_due_at = 50;
        assert_eq!(
            schedule.due_job(1000).unwrap().kind,
            ScheduleKind::Collection
        );
        schedule.profile.job_priority = JobPriority::PlantersFirst;
        assert_eq!(schedule.due_job(1000).unwrap().kind, ScheduleKind::Planter);
        schedule.profile.planters[0].next_due_at = 1001;
        assert_eq!(
            schedule.due_job(1000).unwrap().kind,
            ScheduleKind::Collection
        );
        schedule.profile.planters[0].next_due_at = 0;
        schedule.profile.planters[0].enabled = false;
        assert_eq!(
            schedule.due_job(1000).unwrap().kind,
            ScheduleKind::Collection
        );
        schedule.profile.planters[0].enabled = true;
        schedule.profile.job_priority = JobPriority::CollectionsFirst;
        assert_eq!(
            schedule.due_job(1000).unwrap().kind,
            ScheduleKind::Collection
        );
        schedule.profile.collections[0].next_due_at = 1001;
        assert_eq!(schedule.due_job(1000).unwrap().kind, ScheduleKind::Planter);
        schedule.profile.planters[0].enabled = false;
        assert!(schedule.due_job(1000).is_none());
    }

    #[test]
    fn planter_dispatch_rechecks_its_recorded_route_before_starting() {
        let mut schedule = scheduled_profile();
        let mut records = schedule_programs();
        records
            .iter_mut()
            .find(|record| record["id"] == "harvest")
            .unwrap()["speed"] = json!(2);
        assert!(
            schedule
                .next_program(false, 1000, "account", &records, (400, 300))
                .is_err()
        );
    }

    #[test]
    fn recorded_rotation_advances_in_lane_order_after_released_playback() {
        use super::super::macro_bss::{self, PlanterRotation};
        const HOUR: i64 = 3_600_000;
        const DAY: i64 = 24 * HOUR;
        let mut schedule = scheduled_profile();
        let first = PlanterRotation {
            lane: 1,
            start_minute: 0,
            duration_minutes: 120,
        };
        let second = PlanterRotation {
            start_minute: 120,
            ..first
        };
        let job = &mut schedule.profile.planters[0];
        job.rotation = Some(first);
        job.next_due_at = 2 * HOUR;
        let mut later = job.clone();
        later.rotation = Some(second);
        later.next_due_at = 4 * HOUR;
        later.id = "later".into();
        later.name = "Second in lane".into();
        schedule.profile.planters.insert(0, later);
        let mut records = schedule_programs();
        records.push(macro_bss::profile_record("account", &schedule.profile));

        let now = 3 * DAY + 5 * HOUR;
        let program = schedule
            .next_program(false, now, "account", &records, (400, 300))
            .unwrap()
            .unwrap();
        assert_eq!(program.name, "Planter · Paper");
        assert!(
            schedule
                .complete_task(ScheduleView::fixture(&records), 2, 0, 0, now)
                .unwrap()
                .is_none()
        );
        assert_eq!(schedule.profile.planters[1].next_due_at, 2 * HOUR);
        let update = schedule
            .complete_task(ScheduleView::fixture(&records), 3, 0, 0, now)
            .unwrap()
            .unwrap()
            .update
            .unwrap();
        assert_eq!(update["nextDueAt"], 4 * DAY + 2 * HOUR);
        assert!(
            schedule
                .complete_task(ScheduleView::fixture(&records), 3, 0, 0, now)
                .unwrap()
                .is_none()
        );
        schedule
            .refresh_profile("account", &records, std::slice::from_ref(&update))
            .unwrap();
        assert_eq!(schedule.due_job(now).unwrap().id, "later");
        // A finished route must be followed by a gather cycle, not a second detour.
        let program = schedule
            .next_program(true, now, "account", &records, (400, 300))
            .unwrap()
            .unwrap();
        assert!(!program.name.starts_with("Planter"));

        let mut edited = records.clone();
        edited.last_mut().unwrap()["profile"]["planters"][1]["rotation"] = json!(PlanterRotation {
            start_minute: 15,
            duration_minutes: 105,
            ..first
        });
        assert!(!macro_bss::merge_schedule_completion(&mut edited, &update));
        assert!(macro_bss::merge_schedule_completion(&mut records, &update));
        assert!(!macro_bss::merge_schedule_completion(&mut records, &update));
        assert_eq!(
            macro_bss::schedule_completion_due_at(&records, &update),
            Some(4 * DAY + 2 * HOUR)
        );
    }

    fn schedule_programs() -> Vec<Value> {
        ["outbound", "inbound", "harvest", "collect"]
            .into_iter()
            .map(|id| {
                json!({
                    "version":2,"id":id,"name":id,"accountId":"account","loops":1,"speed":1,
                    "actions":[{"kind":"wait","durationMs":1}]
                })
            })
            .collect()
    }
    fn records_for_schedule(schedule: &BssSchedule) -> Vec<Value> {
        let mut records = schedule_programs();
        records.push(super::super::macro_bss::profile_record(
            "account",
            &schedule.profile,
        ));
        records
    }
    fn collection_completion(previous: i64, next: i64) -> Value {
        json!({"jobKind":"collection","jobId":"collection","accountId":"account","programId":"collect","category":"misc","intervalMinutes":60,"enabled":true,"previousDueAt":previous,"nextDueAt":next})
    }

    #[test]
    fn a_five_minute_hotbar_rule_is_due_during_the_second_three_minute_gather() {
        use super::super::macro_bss::{BssProfile, HotbarConsumable};
        let mut schedule = BssSchedule {
            profile: BssProfile {
                pattern: "stationary".into(),
                gather_seconds: 180,
                backpack_template_id: Some(7),
                consumables: vec![HotbarConsumable {
                    slot: 3,
                    interval_seconds: 300,
                    enabled: true,
                    ..HotbarConsumable::default()
                }],
                ..BssProfile::default()
            },
            ..BssSchedule::default()
        };
        let records = records_for_schedule(&schedule);
        let tap_at = |program: &Program| {
            let mut elapsed = 0;
            for action in &program.actions {
                if action.gather_timing == Some(GatherTiming::HotbarTap(0)) && action.key == 32 {
                    return Some(elapsed);
                }
                elapsed += action.delay_ms + action.duration_ms;
            }
            None
        };
        let first = schedule
            .next_program(true, 0, "account", &records, (400, 300))
            .unwrap()
            .unwrap();
        assert_eq!(tap_at(&first), None);
        let first_visit = schedule
            .complete_task(ScheduleView::fixture(&records), 3, 0, 0, 180_000)
            .unwrap()
            .unwrap()
            .hotbar
            .unwrap();
        schedule.hotbar.credit(
            first_visit,
            hotbar::GatherProgress {
                elapsed_ms: 180_000,
                ..hotbar::GatherProgress::default()
            },
        );
        schedule.refresh_profile("account", &records, &[]).unwrap();
        let second = schedule
            .next_program(false, 180_000, "account", &records, (400, 300))
            .unwrap()
            .unwrap();
        assert_eq!(tap_at(&second), Some(120_000));

        // A backpack branch can skip the planned tap even though the return
        // finishes successfully. Only credit the earlier native checkpoint.
        let (branch, _) = second
            .actions
            .iter()
            .enumerate()
            .find(|(index, action)| {
                action.kind == "ifImage"
                    && *index > 0
                    && second.actions[index - 1].gather_timing
                        == Some(GatherTiming::Checkpoint(110_000))
            })
            .unwrap();
        let cleanup = branch + 1 + second.actions[branch].skip_count as usize;
        assert!(
            second.actions[cleanup..]
                .iter()
                .all(|action| action.gather_timing.is_none())
        );
        let second_visit = schedule
            .complete_task(ScheduleView::fixture(&records), 3, 0, 0, 360_000)
            .unwrap()
            .unwrap()
            .hotbar
            .unwrap();
        schedule.hotbar.credit(
            second_visit,
            hotbar::GatherProgress {
                elapsed_ms: 110_000,
                ..hotbar::GatherProgress::default()
            },
        );
        let third = schedule
            .next_program(false, 360_000, "account", &records, (400, 300))
            .unwrap()
            .unwrap();
        assert_eq!(tap_at(&third), Some(10_000));
        let third_visit = schedule
            .complete_task(ScheduleView::fixture(&records), 3, 0, 0, 540_000)
            .unwrap()
            .unwrap()
            .hotbar
            .unwrap();
        schedule.hotbar.credit(
            third_visit,
            hotbar::GatherProgress {
                elapsed_ms: 180_000,
                after_tap_ms: [10_080, 0, 0, 0, 0, 0, 0, 0],
            },
        );
        let next = schedule.hotbar.visit(None, &schedule.profile).unwrap();
        assert_eq!(next.remaining_ms, [130_080]);
    }

    #[test]
    fn a_completed_one_way_recorded_gather_does_not_require_another_start_anchor() {
        use super::super::macro_bss::BssProfile;
        for (outbound, inbound) in [(Some("outbound"), None), (None, Some("inbound"))] {
            let mut schedule = scheduled_profile();
            schedule.profile = BssProfile {
                loops: 1,
                pattern: "stationary".into(),
                gather_seconds: 1,
                route_program_id: outbound.map(str::to_owned),
                return_program_id: inbound.map(str::to_owned),
                ..BssProfile::default()
            };
            schedule.cycles = 0;
            schedule.active = None;
            schedule.last_anchor = None;
            let records = records_for_schedule(&schedule);
            schedule
                .next_program(true, 0, "account", &records, (400, 300))
                .unwrap()
                .unwrap();
            schedule
                .complete_task(ScheduleView::fixture(&records), 3, 0, 0, 1000)
                .unwrap()
                .unwrap();
            schedule.refresh_profile("account", &records, &[]).unwrap();
            assert!(
                schedule
                    .next_program(false, 1000, "account", &records, (400, 300))
                    .unwrap()
                    .is_none()
            );
        }
    }

    #[test]
    fn route_edits_cannot_arm_a_hive_detour_from_a_completed_field_gather() {
        use super::super::macro_bss::{BssProfile, profile_record};
        let mut schedule = BssSchedule {
            profile: BssProfile {
                pattern: "stationary".into(),
                gather_seconds: 1,
                ..BssProfile::default()
            },
            ..BssSchedule::default()
        };
        let original = records_for_schedule(&schedule);
        schedule
            .next_gather("account", &original, (400, 300))
            .unwrap();
        schedule
            .complete_task(ScheduleView::fixture(&original), 3, 0, 0, 1000)
            .unwrap()
            .unwrap();

        // The new profile has both routes and a valid, due hive-to-hive job;
        // none of that means the previous Gather has already returned home.
        let edited_profile = collection_schedule().profile;
        let mut edited = schedule_programs();
        edited.push(profile_record("account", &edited_profile));
        schedule.refresh_profile("account", &edited, &[]).unwrap();
        assert!(schedule.due_job(1000).is_some());
        let error = schedule
            .next_program(false, 1000, "account", &edited, (400, 300))
            .unwrap_err();
        assert!(
            error
                .to_string()
                .contains("did not return to the recorded hive")
        );
        assert!(schedule.active.is_none());
        assert!(
            schedule
                .next_program(true, 1000, "account", &edited, (400, 300))
                .is_err()
        );
    }

    #[test]
    fn ordered_fields_complete_a_round_and_only_advance_after_released_completion() {
        use super::super::macro_bss::GatherField;
        let mut schedule = scheduled_profile();
        schedule.profile.planters.clear();
        schedule.profile.loops = 1;
        schedule.profile.pattern = "stationary".into();
        schedule.profile.gather_seconds = 1;
        schedule.profile.field_rotation = ["Clover", "Pepper"]
            .into_iter()
            .enumerate()
            .map(|(index, field)| {
                let mut card = GatherField::from_profile(&schedule.profile, index.to_string());
                card.field = field.into();
                card
            })
            .collect();
        schedule.cycles = 0;
        schedule.active = None;
        let records = schedule_programs();
        let first = schedule
            .next_program(true, 1000, "account", &records, (400, 300))
            .unwrap()
            .unwrap();
        assert!(first.name.contains("Clover · 1/2"));
        for state in [0, 1, 2, 4, 5, 6] {
            assert!(
                schedule
                    .complete_task(ScheduleView::fixture(&records), state, 0, 0, 1000)
                    .unwrap()
                    .is_none()
            );
            assert!(schedule.last_field_id.is_none());
        }
        assert!(
            schedule
                .complete_task(ScheduleView::fixture(&records), 3, 1, 0, 1000)
                .is_err()
        );
        assert!(schedule.last_field_id.is_none());
        schedule
            .complete_task(ScheduleView::fixture(&records), 3, 0, 0, 1000)
            .unwrap()
            .unwrap();
        assert_eq!(schedule.cycles, 0);
        let second = schedule
            .next_program(false, 2000, "account", &records, (400, 300))
            .unwrap()
            .unwrap();
        assert!(second.name.contains("Pepper · 2/2"));
        schedule
            .complete_task(ScheduleView::fixture(&records), 3, 0, 0, 2000)
            .unwrap()
            .unwrap();
        assert_eq!(schedule.cycles, 1);
        assert!(
            schedule
                .next_program(false, 3000, "account", &records, (400, 300))
                .unwrap()
                .is_none()
        );
        // Removing the last completed card chooses the first surviving card.
        schedule.profile.loops = 0;
        schedule.profile.field_rotation.pop();
        assert!(
            schedule
                .next_program(true, 4000, "account", &records, (400, 300))
                .unwrap()
                .unwrap()
                .name
                .contains("Clover")
        );
    }

    #[test]
    fn ordered_fields_keep_the_next_card_across_a_scheduled_job() {
        use super::super::macro_bss::GatherField;
        let mut schedule = collection_schedule();
        schedule.profile.planters.clear();
        schedule.profile.pattern = "stationary".into();
        schedule.profile.gather_seconds = 1;
        schedule.profile.field_rotation = ["Clover", "Pepper"]
            .into_iter()
            .enumerate()
            .map(|(index, field)| {
                let mut card = GatherField::from_profile(&schedule.profile, index.to_string());
                card.field = field.into();
                card
            })
            .collect();
        schedule.active = None;
        let records = records_for_schedule(&schedule);
        schedule
            .next_program(true, 1000, "account", &records, (400, 300))
            .unwrap()
            .unwrap();
        schedule
            .complete_task(ScheduleView::fixture(&records), 3, 0, 0, 1000)
            .unwrap()
            .unwrap();
        let job = schedule
            .next_program(false, 2000, "account", &records, (400, 300))
            .unwrap()
            .unwrap();
        assert!(job.name.starts_with("Collection"));
        schedule
            .complete_task(ScheduleView::fixture(&records), 3, 0, 0, 2000)
            .unwrap()
            .unwrap();
        assert_eq!(schedule.last_field_id.as_deref(), Some("0"));
        let next = schedule
            .next_program(true, 2000, "account", &records, (400, 300))
            .unwrap()
            .unwrap();
        assert!(next.name.contains("Pepper · 2/2"));
    }

    #[test]
    fn earliest_due_collection_and_planter_run_at_safe_boundaries_without_starving_gathering() {
        let mut schedule = collection_schedule();
        schedule.profile.planters[0].next_due_at = 100;
        schedule.profile.collections[0].next_due_at = 50;
        let records = records_for_schedule(&schedule);
        assert_eq!(
            schedule.due_job(1000).unwrap().kind,
            super::super::macro_bss::ScheduleKind::Collection
        );
        let program = schedule
            .next_program(false, 1000, "account", &records, (400, 300))
            .unwrap()
            .unwrap();
        assert_eq!(program.name, "Collection · Dispenser");
        let completed = schedule
            .complete_task(ScheduleView::fixture(&records), 3, 0, 0, 2000)
            .unwrap()
            .unwrap();
        assert_eq!(completed.update.unwrap()["nextDueAt"], 3_602_000);
        let gather = schedule
            .next_program(completed.was_job, 2000, "account", &records, (400, 300))
            .unwrap()
            .unwrap();
        assert!(gather.name.starts_with("Gathering"));
        let completed = schedule
            .complete_task(ScheduleView::fixture(&records), 3, 0, 0, 3000)
            .unwrap()
            .unwrap();
        assert!(!completed.was_job);
        let planter = schedule
            .next_program(completed.was_job, 3000, "account", &records, (400, 300))
            .unwrap()
            .unwrap();
        assert_eq!(planter.name, "Planter · Paper");
        schedule.profile.collections[0].next_due_at = 100;
        assert_eq!(
            schedule.due_job(1000).unwrap().kind,
            super::super::macro_bss::ScheduleKind::Planter
        );
    }

    #[test]
    fn finite_gathering_may_finish_one_due_job_but_does_not_start_an_extra_cycle() {
        let mut schedule = collection_schedule();
        schedule.profile.planters.clear();
        schedule.profile.loops = 1;
        schedule.cycles = 0;
        let records = records_for_schedule(&schedule);
        let gathered = schedule
            .complete_task(ScheduleView::fixture(&records), 3, 0, 0, 1000)
            .unwrap()
            .unwrap();
        assert!(
            schedule
                .next_program(gathered.was_job, 1000, "account", &records, (400, 300))
                .unwrap()
                .is_some()
        );
        let collected = schedule
            .complete_task(ScheduleView::fixture(&records), 3, 0, 0, 2000)
            .unwrap()
            .unwrap();
        assert!(
            schedule
                .next_program(collected.was_job, 2000, "account", &records, (400, 300))
                .unwrap()
                .is_none()
        );
        assert_eq!(schedule.cycles, 1);
    }

    #[test]
    fn stop_pause_error_and_unreleased_inputs_never_acknowledge_collection_playback() {
        let mut schedule = collection_schedule();
        schedule.profile.planters.clear();
        let records = records_for_schedule(&schedule);
        let saved = ScheduleView::fixture(&records);
        schedule
            .next_program(false, 1000, "account", &records, (400, 300))
            .unwrap()
            .unwrap();
        for state in [0, 1, 2, 4, 5, 6] {
            assert!(
                schedule
                    .complete_task(saved, state, 0, 0, 1000)
                    .unwrap()
                    .is_none()
            );
            assert_eq!(schedule.profile.collections[0].next_due_at, 0);
            assert!(schedule.active.is_some());
        }
        assert!(schedule.complete_task(saved, 3, 1, 0, 1000).is_err());
        assert!(schedule.complete_task(saved, 3, 0, 1, 1000).is_err());
        assert_eq!(schedule.profile.collections[0].next_due_at, 0);
        let completed = schedule
            .complete_task(saved, 3, 0, 0, 1000)
            .unwrap()
            .unwrap();
        let mut expected = collection_completion(0, 3_601_000);
        expected["completedAt"] = json!(1000);
        assert_eq!(completed.update, Some(expected));
        assert!(
            schedule
                .complete_task(saved, 3, 0, 0, 1000)
                .unwrap()
                .is_none()
        );
    }

    fn armed_recording(planter: bool) -> (BssSchedule, Vec<Value>) {
        let (mut schedule, program_id) = if planter {
            (scheduled_profile(), "harvest")
        } else {
            let mut schedule = collection_schedule();
            schedule.profile.planters.clear();
            (schedule, "collect")
        };
        let mut records = records_for_schedule(&schedule);
        records
            .iter_mut()
            .find(|record| record["id"] == program_id)
            .unwrap()["actions"] = json!([
            {"kind":"waitImage", "templateId":71, "durationMs":800, "threshold":0.95},
            {"kind":"keyDown", "key":8}, {"kind":"wait", "durationMs":100},
            {"kind":"keyUp", "key":8}, {"kind":"wait", "durationMs":1000}
        ]);
        records.push(json!({"kind":"template","template":{
            "id":71, "name":"Prompt", "width":1, "height":1, "x":0, "y":0, "bgra":"AAAA/w=="
        }}));
        schedule
            .next_program(false, 1000, "account", &records, (400, 300))
            .unwrap()
            .unwrap();
        (schedule, records)
    }

    #[test]
    fn recorded_visits_reject_same_id_input_and_schedule_edits_before_acknowledgement() {
        for planter in [false, true] {
            let (mut schedule, mut records) = armed_recording(planter);
            let program = if planter { 2 } else { 3 };
            let kind = if planter { "planters" } else { "collections" };
            records[program]["name"] = json!("Renamed recording");
            records[4]["profile"][kind][0]["name"] = json!("Renamed job");
            records[5]["template"]["name"] = json!("Renamed image");
            assert!(
                schedule
                    .validate_active_recording(ScheduleView::fixture(&records))
                    .is_ok()
            );

            let mut action_edit = records.clone();
            action_edit[program]["actions"][2]["durationMs"] = json!(200);
            let mut image_edit = records.clone();
            image_edit[5]["template"]["x"] = json!(1);
            let mut visit_edit = records.clone();
            visit_edit[4]["profile"][kind][0]["intervalMinutes"] = json!(45);
            let mut removed = records.clone();
            removed.remove(program);
            for edited in [&action_edit, &image_edit, &visit_edit, &removed] {
                let live = ScheduleView::fixture(edited);
                assert!(schedule.validate_active_recording(live).is_err());
                assert!(schedule.complete_task(live, 3, 0, 0, 2000).is_err());
            }
            let due = if planter {
                schedule.profile.planters[0].next_due_at
            } else {
                schedule.profile.collections[0].next_due_at
            };
            assert_eq!(due, 0);
            let completed = schedule
                .complete_task(ScheduleView::fixture(&records), 3, 0, 0, 2000)
                .unwrap()
                .unwrap();
            assert_eq!(
                completed.update.unwrap()["nextDueAt"],
                if planter { 7_202_000 } else { 3_602_000 }
            );
        }
    }

    #[test]
    fn recorded_resume_and_profile_edit_disarm_old_playback_before_native_cleanup() {
        for command in [1, 2, 4] {
            let (schedule, mut records) = armed_recording(false);
            let mut engine = engine_with_schedule(schedule);
            assert!(engine.stop_changed_jobs(&records).is_ok());
            assert!(engine.has_bss_run("client"));
            records[3]["actions"][2]["durationMs"] = json!(200);
            let error = engine.control(42, command, &records).unwrap_err();
            if command == 2 {
                assert!(error.to_string().contains(RECORDED_JOB_CHANGED));
            }
            assert!(!engine.has_bss_run("client"));
            assert!(engine.pending_schedule_updates.is_empty());
        }

        let (schedule, mut records) = armed_recording(true);
        let mut engine = engine_with_schedule(schedule);
        records[4]["profile"]["planters"][0]["enabled"] = json!(false);
        // Cleanup cannot succeed with the missing adapter, so the command
        // rejects the edit instead of publishing it while the old queue lives.
        assert!(engine.stop_changed_jobs(&records).is_err());
        assert!(!engine.has_bss_run("client"));
        assert!(engine.pending_schedule_updates.is_empty());
    }

    #[test]
    fn an_explicit_stop_with_failed_native_cleanup_withdraws_the_schedule_without_acknowledging_it()
    {
        let mut engine = engine_with_schedule(collection_schedule());
        assert!(engine.control(42, 3, &[]).is_err());
        assert!(engine.scheduled.is_empty());
        assert!(engine.pending_schedule_updates.is_empty());
    }

    fn engine_with_schedule(schedule: BssSchedule) -> MacroService {
        let mut session = super::super::monitor::tests::session_fixture("client");
        session.account_id = "account".into();
        let mut engine = MacroService::default();
        engine.set_library_path(PathBuf::from("/missing-sentra-test-engine"));
        engine.runtimes.insert(
            session.id.clone(),
            Runtime {
                id: 42,
                session: session.clone(),
                program_id: "collect".into(),
                task: "Collection".into(),
                client_error: None,
                verified_hive_slot: None,
                last_status: None,
            },
        );
        engine.scheduled.insert(session.id.clone(), schedule);
        engine
    }

    #[test]
    fn pending_collection_completion_blocks_duplicate_dispatch_until_saved_and_acknowledged() {
        let mut schedule = collection_schedule();
        schedule.profile.planters.clear();
        let mut records = schedule_programs();
        records.push(super::super::macro_bss::profile_record(
            "account",
            &schedule.profile,
        ));
        let update = collection_completion(0, 3_601_000);
        let mut engine = MacroService::default();
        engine.queue_schedule_completion(update.clone());
        engine.report_schedule_persistence_error("Disk full");
        schedule
            .refresh_profile("account", &records, &engine.pending_schedule_updates)
            .unwrap();
        assert!(schedule.due_job(1000).is_none());
        assert_eq!(
            engine.schedule_updates_to_save(Instant::now() + Duration::from_secs(2)),
            vec![update.clone()]
        );
        super::super::macro_bss::merge_schedule_completion(&mut records, &update);
        engine.ack_schedule_updates(&[update]);
        schedule
            .refresh_profile("account", &records, &engine.pending_schedule_updates)
            .unwrap();
        assert!(schedule.due_job(1000).is_none());
        assert!(engine.pending_schedule_updates.is_empty());
    }

    #[test]
    fn generalized_outbox_keeps_planters_and_collections_with_the_same_id_separate() {
        let mut engine = MacroService::default();
        let planter = completion(0, 5000);
        let mut collection = collection_completion(0, 6000);
        collection["jobId"] = json!("slot");
        engine.queue_schedule_completion(planter.clone());
        engine.queue_schedule_completion(collection.clone());
        assert_eq!(engine.pending_schedule_updates.len(), 2);
        engine.ack_schedule_updates(&[planter]);
        assert_eq!(engine.pending_schedule_updates, vec![collection]);
    }

    #[test]
    fn activity_records_preserve_explicit_severity_account_and_task_metadata() {
        let mut engine = MacroService::default();
        engine.log_event(
            LogLevel::Error,
            Some("account"),
            "start",
            "An ordinary message",
        );
        let error = engine.logs.back().unwrap();
        assert_eq!(error["level"], "error");
        assert_eq!(error["accountId"], "account");
        assert_eq!(error["task"], "start");
        engine.log(
            "compatibility",
            "The word error alone does not determine severity",
        );
        assert_eq!(engine.logs.back().unwrap()["level"], "info");
        assert!(engine.logs.back().unwrap().get("accountId").is_none());
        let session = super::super::monitor::tests::session_fixture("selected");
        let mut foreign = migrate(schedule_programs().pop().unwrap()).unwrap();
        foreign.account_id = Some("other".into());
        engine.generation = emergency_generation();
        assert!(engine.start(&session, &foreign, &[]).is_err());
        assert_eq!(engine.logs.back().unwrap()["level"], "error");
        assert_eq!(engine.logs.back().unwrap()["accountId"], session.account_id);
        engine.generation = emergency_generation().wrapping_sub(1);
        assert!(matches!(
            engine.focus_client(&session),
            Err(AppError::Cancelled)
        ));
        assert_eq!(engine.logs.back().unwrap()["level"], "warn");
        assert_eq!(engine.logs.back().unwrap()["accountId"], session.account_id);
        engine.report_schedule_persistence_error("Disk full");
        assert_eq!(engine.logs.back().unwrap()["level"], "error");
        assert!(engine.logs.back().unwrap().get("accountId").is_none());
    }
    #[test]
    fn saved_profile_changes_apply_before_selecting_the_next_task() {
        let mut schedule = scheduled_profile();
        assert!(schedule.due_job(1000).is_some());
        let mut changed = schedule.profile.clone();
        changed.field = "Sunflower".into();
        changed.pattern = "stationary".into();
        changed.planters[0].enabled = false;
        let mut records = schedule_programs();
        records.push(super::super::macro_bss::profile_record("account", &changed));
        schedule.refresh_profile("account", &records, &[]).unwrap();
        assert_eq!(schedule.profile.field, "Sunflower");
        assert_eq!(schedule.profile.pattern, "stationary");
        assert!(schedule.due_job(1000).is_none());
        changed.planters[0].enabled = true;
        changed.planters[0].next_due_at = 5000;
        records.pop();
        records.push(super::super::macro_bss::profile_record("account", &changed));
        schedule.refresh_profile("account", &records, &[]).unwrap();
        assert!(schedule.due_job(1000).is_none());
        assert!(schedule.due_job(5000).is_some());
    }
    #[test]
    fn uncommitted_completion_prevents_duplicate_planter_dispatch() {
        let mut schedule = scheduled_profile();
        let mut records = schedule_programs();
        records.push(super::super::macro_bss::profile_record(
            "account",
            &schedule.profile,
        ));
        schedule
            .refresh_profile("account", &records, &[completion(0, 5000)])
            .unwrap();
        assert_eq!(schedule.profile.planters[0].next_due_at, 5000);
        assert!(schedule.due_job(1000).is_none());
        let mut rescheduled = schedule.profile.clone();
        rescheduled.planters[0].next_due_at = 9000;
        records.pop();
        records.push(super::super::macro_bss::profile_record(
            "account",
            &rescheduled,
        ));
        schedule
            .refresh_profile("account", &records, &[completion(0, 5000)])
            .unwrap();
        assert_eq!(schedule.profile.planters[0].next_due_at, 9000);
    }
    #[test]
    fn invalid_saved_profile_cannot_replace_a_running_configuration() {
        let mut schedule = scheduled_profile();
        let mut saved = super::super::macro_bss::profile_record("account", &schedule.profile);
        saved["profile"]["field"] = json!("Unknown field");
        assert!(schedule.refresh_profile("account", &[saved], &[]).is_err());
        assert_eq!(schedule.profile.field, "Pine Tree");
    }

    #[test]
    fn live_profile_edits_cannot_change_the_calibrated_starting_anchor() {
        use super::super::macro_bss::{BssProfile, GatherField, profile_record};
        let field_only = BssProfile {
            pattern: "stationary".into(),
            gather_seconds: 1,
            ..BssProfile::default()
        };
        let mut rotated = field_only.clone();
        rotated.field_rotation = ["Clover", "Pepper"]
            .into_iter()
            .enumerate()
            .map(|(index, field)| {
                let mut card = GatherField::from_profile(&rotated, index.to_string());
                card.field = field.into();
                card.route_program_id = Some("outbound".into());
                card.return_program_id = Some("inbound".into());
                card
            })
            .collect();
        let different_field = BssProfile {
            field: "Sunflower".into(),
            ..field_only.clone()
        };
        let field_anchor = || RecordedAnchor::Field(field_only.field.clone());
        for (original, edited, anchor) in [
            (&field_only, &rotated, field_anchor()),
            (&rotated, &field_only, RecordedAnchor::Hive),
            (&field_only, &different_field, field_anchor()),
        ] {
            let mut schedule = BssSchedule {
                profile: original.clone(),
                ..BssSchedule::default()
            };
            let mut records = records_for_schedule(&schedule);
            let position = (400, 300);
            schedule.next_gather("account", &records, position).unwrap();
            let completed = schedule
                .complete_task(ScheduleView::fixture(&records), 3, 0, 0, 1000)
                .unwrap()
                .unwrap();
            assert!(schedule.last_anchor.as_ref() == Some(&anchor));

            let edited_record = profile_record("account", edited);
            *records.last_mut().unwrap() = edited_record.clone();
            schedule.refresh_profile("account", &records, &[]).unwrap();
            assert_eq!(profile_record("account", &schedule.profile), edited_record);
            assert!(schedule.last_anchor.as_ref() == Some(&anchor));

            let error = schedule
                .next_program(completed.was_job, 1000, "account", &records, position)
                .unwrap_err();
            assert!(error.to_string().contains("starting position changed"));
            assert!(schedule.active.is_none());
        }
    }
    #[test]
    fn failed_timer_saves_remain_pending_until_acknowledged() {
        let mut engine = MacroService::default();
        let update = completion(0, 5000);
        engine.queue_schedule_completion(update.clone());
        assert_eq!(engine.tick(&[], &[]), vec![update.clone()]);
        engine.report_schedule_persistence_error("Disk full");
        engine.report_schedule_persistence_error("Disk full");
        assert_eq!(engine.logs.len(), 1);
        assert!(engine.tick(&[], &[]).is_empty());
        assert_eq!(
            engine.schedule_updates_to_save(Instant::now() + Duration::from_secs(2)),
            vec![update.clone()]
        );
        engine.ack_schedule_updates(&[update]);
        assert!(engine.tick(&[], &[]).is_empty());
    }
    #[test]
    fn timer_persistence_retries_back_off_without_losing_pending_updates() {
        let mut engine = MacroService::default();
        engine.queue_schedule_completion(completion(0, 5000));
        for _ in 0..20 {
            engine.report_schedule_persistence_error("Disk full");
        }
        assert_eq!(engine.schedule_retry_delay, Duration::from_secs(30));
        assert!(engine.schedule_updates_to_save(Instant::now()).is_empty());
        assert_eq!(
            engine
                .schedule_updates_to_save(Instant::now() + Duration::from_secs(31))
                .len(),
            1
        );
        engine.ack_schedule_updates(&[completion(0, 5000)]);
        assert_eq!(engine.schedule_retry_delay, Duration::ZERO);
        assert!(engine.schedule_retry_at.is_none());
    }
    #[test]
    fn timer_acknowledgement_preserves_a_newer_coalesced_completion() {
        let mut engine = MacroService::default();
        let first = completion(0, 5000);
        let second = completion(5000, 10000);
        engine.queue_schedule_completion(first.clone());
        engine.queue_schedule_completion(second.clone());
        assert_eq!(engine.pending_schedule_updates, vec![completion(0, 10000)]);
        engine.ack_schedule_updates(&[first]);
        assert_eq!(engine.pending_schedule_updates, vec![second.clone()]);
        engine.ack_schedule_updates(&[second]);
        assert!(engine.pending_schedule_updates.is_empty());
    }
    #[test]
    fn coalesced_completion_rebases_to_the_persisted_changed_interval() {
        let mut engine = MacroService::default();
        let mut first = completion(0, 7_201_000);
        first["completedAt"] = json!(1000);
        let mut second = completion(7_201_000, 14_402_000);
        second["completedAt"] = json!(7_202_000);
        engine.queue_schedule_completion(first.clone());
        engine.queue_schedule_completion(second.clone());
        engine.ack_schedule_updates_with_deadlines(&[first.clone()], &[Some(21_601_000)]);
        let pending = &engine.pending_schedule_updates[0];
        assert_eq!(pending["previousDueAt"], 21_601_000);
        assert_eq!(pending["completedAt"], 7_202_000);
        let mut records = vec![json!({"kind":"bssProfile","accountId":"account","profile":{
            "planters":[{"id":"slot","programId":"harvest","field":"Clover",
                "intervalMinutes":360,"enabled":false,"nextDueAt":21_601_000}]
        }})];
        assert!(super::super::macro_bss::merge_schedule_completion(
            &mut records,
            pending
        ));
        assert_eq!(
            records[0]["profile"]["planters"][0]["nextDueAt"],
            28_802_000
        );
        let mut engine = MacroService::default();
        engine.queue_schedule_completion(first.clone());
        engine.queue_schedule_completion(second);
        engine.ack_schedule_updates_with_deadlines(&[first], &[None]);
        assert!(engine.pending_schedule_updates.is_empty());
    }
    #[test]
    fn native_abi_struct_sizes_match_exported_header() {
        assert_eq!(std::mem::size_of::<Target>(), 16);
        assert_eq!(std::mem::size_of::<Capabilities>(), 112);
        assert_eq!(std::mem::size_of::<NativeAction>(), 48);
        assert_eq!(std::mem::size_of::<Status>(), 608);
        assert_eq!(std::mem::size_of::<hotbar::GatherProgress>(), 36);
        assert_eq!(std::mem::size_of::<Frame>(), 32);
    }
    #[cfg(feature = "desktop")]
    #[test]
    fn native_abi_capabilities_round_trip_without_input() {
        let native = Native::load(std::path::Path::new(env!("SENTRA_MACRO_LIBRARY"))).unwrap();
        assert!(native.gather_query().is_ok());
        let result = native.capabilities().unwrap();
        assert!(result["input"].is_boolean());
        assert!(result["capture"].is_boolean());
        assert_eq!(result["background"], false);
        assert_eq!(result["gameInputVerification"], "notTested");
    }
    #[test]
    fn legacy_timing_and_key_releases_survive_migration() {
        let p=migrate(json!({"id":"legacy","name":"Walk","events":[{"type":"keyboard","action":"keydown","key":"w","timestamp":1000},{"type":"keyboard","action":"keyup","key":"w","timestamp":1125}]})).unwrap();
        assert_eq!(p.actions[0].key, 26);
        assert_eq!(p.actions[0].delay_ms, 0);
        assert_eq!(p.actions[1].delay_ms, 125);
        assert_eq!(p.actions[1].kind, "keyUp");
    }
    #[test]
    fn invalid_legacy_actions_are_preserved_as_errors() {
        assert!(migrate(json!({"id":"bad","name":"Bad","events":[{"type":"keyboard","action":"magic","key":"w","timestamp":0}]})).is_err());
    }
    #[test]
    fn rejects_unknown_keys_and_out_of_range_conditions() {
        let mut p=migrate(json!({"id":"a","name":"Walk","events":[{"type":"keyboard","action":"keydown","key":"w","timestamp":0}]})).unwrap();
        p.actions[0].key = 999;
        assert!(p.validate().is_err());
        p.actions[0] = Action {
            kind: "ifImage".into(),
            template_id: 1,
            skip_count: 99,
            ..Action::default()
        };
        assert!(p.validate().is_err());
    }
}
