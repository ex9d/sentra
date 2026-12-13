//! Bounded, compilation-only Lua pattern compatibility. This module has no OS
//! input, filesystem, network, process, or application-state handles.
//!
//! Movement/default semantics are independently implemented from Revolution's
//! GPL-3.0 source (NosyLiam, commit 3f890744b55a, 2025-01-20), specifically
//! pkg/movement/{pattern_executor,pattern_loader,walk,input_manager}.go and
//! platform/keycode_darwin.go. Sentra is also GPL-3.0. Current user-local Lua
//! files are not bundled. Known differences from that older source are reported
//! in warnings or rejected; a virtual trace is not observed game position.

use super::macros::Action;
use crate::error::{AppError, Result};
use mlua::{ChunkMode, HookTriggers, Lua, LuaOptions, StdLib, Table, UserData, Value, VmState};
use serde::{Deserialize, Serialize};
use serde_json::Value as JsonValue;
use std::{
    cell::{Cell, RefCell},
    collections::{BTreeMap, BTreeSet},
    rc::Rc,
};

pub const MAX_SOURCE_BYTES: usize = 256 * 1024;
const LUA_MEMORY_BYTES: usize = 8 * 1024 * 1024;
const MAX_INSTRUCTIONS: u32 = 1_000_000;
const HOOK_INTERVAL: u32 = 1000;
const MAX_ACTIONS: usize = 100_000;
pub const MAX_DURATION_MS: u64 = 3_660_000;
const MAX_INTERRUPT_MS: u64 = 3_600_000;
const MAX_TRACE_POINTS: usize = 100_001;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CompileSettings {
    #[serde(skip)]
    pub(crate) effective_movement: bool,
    pub speed_studs_per_second: f64,
    pub key_delay_ms: u32,
    #[serde(default)]
    pub width: Option<f64>,
    #[serde(default)]
    pub length: Option<f64>,
    #[serde(default)]
    pub repetitions: Option<u32>,
    #[serde(default)]
    pub alignment: Option<f64>,
    pub iteration: u32,
    /// Explicitly calibrated camera bearing, in clockwise 45-degree steps.
    pub start_yaw: u8,
    #[serde(default)]
    pub high_alignment: bool,
    #[serde(default = "camera_taps_default")]
    pub camera_taps: bool,
    #[serde(default)]
    pub allow_drift_fallback: bool,
    #[serde(default)]
    pub interrupt_after_ms: Option<u64>,
}
fn camera_taps_default() -> bool {
    true
}
impl Default for CompileSettings {
    fn default() -> Self {
        Self {
            effective_movement: false,
            speed_studs_per_second: 32.0,
            key_delay_ms: 50,
            width: None,
            length: None,
            repetitions: None,
            alignment: None,
            iteration: 1,
            start_yaw: 0,
            high_alignment: false,
            camera_taps: true,
            allow_drift_fallback: false,
            interrupt_after_ms: None,
        }
    }
}
impl CompileSettings {
    pub fn validate(&self) -> Result<()> {
        let max_speed = if self.effective_movement {
            super::macro_motion::MAX_EFFECTIVE_SPEED
        } else {
            200.0
        };
        if !self.speed_studs_per_second.is_finite()
            || !(1.0..=max_speed).contains(&self.speed_studs_per_second)
            || self.key_delay_ms > 500
            || self.start_yaw > 7
            || !(1..=1_000_000).contains(&self.iteration)
            || self.width.is_some_and(|v| !valid_dimension(v))
            || self.length.is_some_and(|v| !valid_dimension(v))
            || self.repetitions.is_some_and(|v| !(1..=1000).contains(&v))
            || self
                .alignment
                .is_some_and(|v| !v.is_finite() || !(-200.0..=200.0).contains(&v))
            || self
                .interrupt_after_ms
                .is_some_and(|v| v > MAX_INTERRUPT_MS)
        {
            return Err(AppError::InvalidInput(format!(
                "Pattern compilation needs calibrated speed 1–{max_speed} studs/s, key delay 0–500 ms, dimensions 0.1–100, repetitions 1–1000, alignment −200–200, iteration 1–1000000, yaw 0–7, and an interrupt deadline within one hour"
            )));
        }
        Ok(())
    }
}
fn valid_dimension(value: f64) -> bool {
    value.is_finite() && (0.1..=100.0).contains(&value)
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PatternMetadata {
    pub name: String,
    pub width: f64,
    pub length: f64,
    pub repetitions: u32,
    pub alignment: f64,
    pub drift_compensation: Option<bool>,
    pub comment_settings: Option<JsonValue>,
}
impl Default for PatternMetadata {
    fn default() -> Self {
        Self {
            name: "Imported pattern".into(),
            width: 1.0,
            length: 1.0,
            repetitions: 1,
            alignment: 0.0,
            drift_compensation: None,
            comment_settings: None,
        }
    }
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceEvent {
    pub time_ms: u64,
    pub x: f64,
    pub y: f64,
    pub yaw: u8,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CompiledPattern {
    pub name: String,
    pub actions: Vec<Action>,
    pub duration_ms: u64,
    pub final_yaw: u8,
    pub metadata: PatternMetadata,
    pub warnings: Vec<String>,
    pub trace: Vec<TraceEvent>,
    pub interrupted: bool,
    pub uses_wall_align: bool,
}

#[derive(Clone, Copy)]
struct DirectionKey(u32);
impl UserData for DirectionKey {}
#[derive(Clone, Copy)]
struct InputKey(u32);
impl UserData for InputKey {}

fn lua_error(message: impl Into<String>) -> mlua::Error {
    mlua::Error::RuntimeError(message.into())
}
fn unsupported(message: &str) -> mlua::Error {
    lua_error(format!("Unsupported pattern operation: {message}"))
}

struct Planner {
    settings: CompileSettings,
    metadata: PatternMetadata,
    now: u64,
    yaw: u8,
    held: BTreeSet<u32>,
    releases: BTreeMap<u64, Vec<u32>>,
    pending_releases: usize,
    actions: Vec<Action>,
    trace: Vec<TraceEvent>,
    x: f64,
    y: f64,
    interrupted: bool,
    requires_drift: bool,
    uses_wall_align: bool,
    warnings: BTreeSet<String>,
}
fn source_has_wall_align_hint(source: &str) -> bool {
    let lower = source.to_ascii_lowercase();
    source.contains("WalkAlign")
        || source.contains("Pattern.Alignment")
        || source.contains("SetAlignment")
        || lower.contains("-- align")
        || lower.contains("--align")
        || lower.contains("end align")
        || source.contains("dwAlign")
        || source.contains("hwAlign")
}
impl Planner {
    fn new(settings: &CompileSettings, metadata: PatternMetadata, source: &str) -> Self {
        Self { settings: settings.clone(), metadata, now: 0, yaw: settings.start_yaw,
            held: BTreeSet::new(), releases: BTreeMap::new(), pending_releases: 0, actions: Vec::new(),
            trace: vec![TraceEvent { time_ms: 0, x: 0.0, y: 0.0, yaw: settings.start_yaw }],
            x: 0.0, y: 0.0, interrupted: false, requires_drift: false,
            uses_wall_align: source_has_wall_align_hint(source),
            warnings: BTreeSet::from(["Positions are estimates from calibrated fixed speed, normalized diagonal input and camera steps; game collisions, buffs and alignment feedback are not observed.".into()]) }
    }
    fn push(&mut self, action: Action) -> mlua::Result<()> {
        if self.actions.len() >= MAX_ACTIONS {
            return Err(lua_error("Pattern action limit exceeded (100000)"));
        }
        self.actions.push(action);
        Ok(())
    }
    fn key(&mut self, key: u32, down: bool) -> mlua::Result<()> {
        let changed = if down {
            self.held.insert(key)
        } else {
            self.held.remove(&key)
        };
        if changed {
            self.push(Action {
                kind: if down { "keyDown" } else { "keyUp" }.into(),
                key,
                ..Action::default()
            })?;
        }
        Ok(())
    }
    fn point(&mut self) -> mlua::Result<()> {
        if self
            .trace
            .last()
            .is_some_and(|p| p.time_ms == self.now && p.yaw == self.yaw)
        {
            return Ok(());
        }
        if self.trace.len() >= MAX_TRACE_POINTS {
            return Err(lua_error("Pattern trace limit exceeded"));
        }
        self.trace.push(TraceEvent {
            time_ms: self.now,
            x: self.x,
            y: self.y,
            yaw: self.yaw,
        });
        Ok(())
    }
    fn wait_segment(&mut self, until: u64) -> mlua::Result<()> {
        let elapsed = until - self.now;
        if elapsed == 0 {
            return Ok(());
        }
        let dx = i32::from(self.held.contains(&7)) - i32::from(self.held.contains(&4));
        let dy = i32::from(self.held.contains(&22)) - i32::from(self.held.contains(&26));
        let magnitude = ((dx * dx + dy * dy) as f64).sqrt();
        if magnitude > 0.0 {
            let distance = self.settings.speed_studs_per_second * elapsed as f64 / 1000.0;
            let angle = self.yaw as f64 * std::f64::consts::FRAC_PI_4;
            let (sin, cos) = angle.sin_cos();
            self.x += (dx as f64 * cos - dy as f64 * sin) / magnitude * distance;
            self.y += (dx as f64 * sin + dy as f64 * cos) / magnitude * distance;
        }
        let mut remaining = elapsed as u32;
        while remaining > 0 {
            if let Some(last) = self
                .actions
                .last_mut()
                .filter(|a| a.kind == "wait" && a.duration_ms < 3_600_000)
            {
                let added = remaining.min(3_600_000 - last.duration_ms);
                last.duration_ms += added;
                remaining -= added;
            } else {
                let duration = remaining.min(3_600_000);
                self.push(Action {
                    duration_ms: duration,
                    ..Action::default()
                })?;
                remaining -= duration;
            }
        }
        self.now = until;
        self.point()
    }
    fn advance(&mut self, until: u64) -> mlua::Result<()> {
        if until > MAX_DURATION_MS || until < self.now {
            return Err(lua_error(
                "Pattern virtual duration limit exceeded (one hour plus 60 seconds)",
            ));
        }
        while let Some((&deadline, _)) = self.releases.first_key_value() {
            if deadline > until {
                break;
            }
            self.wait_segment(deadline)?;
            let keys = self.releases.remove(&deadline).unwrap();
            self.pending_releases -= keys.len();
            for key in keys {
                self.key(key, false)?;
            }
        }
        self.wait_segment(until)
    }
    fn distance_ms(&self, distance: f64) -> mlua::Result<u64> {
        if !distance.is_finite() || distance < 0.0 {
            return Err(lua_error(
                "Movement distance must be finite and nonnegative",
            ));
        }
        if distance == 0.0 {
            return Ok(0);
        }
        let duration = distance / self.settings.speed_studs_per_second * 1000.0;
        if duration > MAX_DURATION_MS as f64 {
            return Err(lua_error(
                "Pattern virtual duration limit exceeded (one hour plus 60 seconds)",
            ));
        }
        Ok(duration.round().max(1.0) as u64)
    }
    fn walk(
        &mut self,
        keys: Vec<u32>,
        distance: f64,
        asynchronous: bool,
        align: bool,
    ) -> mlua::Result<()> {
        if align && (!distance.is_finite() || distance < 0.0) {
            return Err(lua_error(
                "Alignment distance must be finite and nonnegative",
            ));
        }
        self.uses_wall_align |= align;
        let distance = if align {
            distance.trunc()
                + if self.settings.high_alignment {
                    8.0
                } else {
                    0.0
                }
        } else {
            distance
        };
        let duration = self.distance_ms(distance)?;
        if duration == 0 {
            return Ok(());
        }
        let deadline = self
            .now
            .checked_add(duration)
            .filter(|v| *v <= MAX_DURATION_MS)
            .ok_or_else(|| {
                lua_error("Pattern virtual duration limit exceeded (one hour plus 60 seconds)")
            })?;
        if keys.iter().any(|key| self.held.contains(key)) {
            self.warnings.insert("Overlapping movement on the same key follows the older executor's physical key-up ordering; verify this pattern against the installed version.".into());
        }
        for &key in &keys {
            self.key(key, true)?;
        }
        self.pending_releases += keys.len();
        self.releases.entry(deadline).or_default().extend(keys);
        // Pending release storage also stays bounded when many async calls
        // coalesce to the same physical key-down edge.
        if self.pending_releases > MAX_ACTIONS {
            return Err(lua_error("Pattern pending movement limit exceeded"));
        }
        if asynchronous {
            Ok(())
        } else {
            self.advance(deadline)
        }
    }
    fn press(&mut self, key: u32) -> mlua::Result<()> {
        if matches!(key, 54 | 55) && !self.settings.camera_taps {
            return Err(unsupported(
                "rotation keypresses require the current-script camera-tap compatibility setting",
            ));
        }
        if matches!(key, 54 | 55) {
            self.warnings.insert("Current-script camera-tap compatibility is enabled: rotation KeyPress calls emit comma/period taps and update yaw. The January 2025 executor ignored these calls; current-version equivalence is not runtime verified.".into());
        }
        self.key(key, true)?;
        self.advance(self.now + self.settings.key_delay_ms as u64)?;
        self.key(key, false)?;
        if key == 54 {
            self.yaw = (self.yaw + 7) % 8;
        }
        if key == 55 {
            self.yaw = (self.yaw + 1) % 8;
        }
        self.point()
    }
    fn set_yaw(&mut self, yaw: u8) -> mlua::Result<()> {
        if yaw > 7 {
            return Err(lua_error("SetYaw requires an integer from 0 to 7"));
        }
        let clockwise = (yaw + 8 - self.yaw) % 8;
        let counter = (self.yaw + 8 - yaw) % 8;
        let (key, count) = if counter < clockwise {
            (54, counter)
        } else {
            (55, clockwise)
        };
        for _ in 0..count {
            self.key(key, true)?;
            self.advance(self.now + 10)?;
            self.key(key, false)?;
            self.yaw = if key == 54 {
                (self.yaw + 7) % 8
            } else {
                (self.yaw + 1) % 8
            };
            self.point()?;
        }
        Ok(())
    }
    fn finish(&mut self) -> mlua::Result<()> {
        while let Some((&deadline, _)) = self.releases.first_key_value() {
            self.advance(deadline)?;
        }
        if !self.held.is_empty() {
            self.warnings.insert("The script left keys held at its end. The compiler adds a bounded cleanup delay and releases them before returning.".into());
            self.advance(self.now + self.settings.key_delay_ms.max(1) as u64)?;
            for key in self.held.clone() {
                self.key(key, false)?;
            }
        }
        Ok(())
    }
}

fn read_direction(value: Value) -> mlua::Result<Vec<u32>> {
    match value {
        Value::UserData(value) => Ok(vec![value.borrow::<DirectionKey>()?.0]),
        Value::Table(values) => {
            let len = values.raw_len();
            if !(1..=4).contains(&len) {
                return Err(lua_error(
                    "Walk direction lists need one to four cardinal directions",
                ));
            }
            let mut keys = BTreeSet::new();
            for i in 1..=len {
                let Value::UserData(value) = values.raw_get::<Value>(i)? else {
                    return Err(lua_error("Expected a direction constant"));
                };
                if !keys.insert(value.borrow::<DirectionKey>()?.0) {
                    return Err(lua_error("Duplicate direction in movement list"));
                }
            }
            if (keys.contains(&4) && keys.contains(&7))
                || (keys.contains(&26) && keys.contains(&22))
            {
                return Err(lua_error(
                    "Movement lists cannot contain opposite directions",
                ));
            }
            Ok(keys.into_iter().collect())
        }
        _ => Err(lua_error("Expected a cardinal direction or direction list")),
    }
}
fn read_key(value: mlua::AnyUserData) -> mlua::Result<u32> {
    Ok(value.borrow::<InputKey>()?.0)
}

fn readonly_proxy(lua: &Lua, values: Table, kind: &'static str) -> mlua::Result<Table> {
    let proxy = lua.create_table()?;
    let mt = lua.create_table()?;
    mt.set(
        "__index",
        lua.create_function(move |_, (_, key): (Value, String)| {
            let value = values.raw_get::<Value>(key.as_str())?;
            if value == Value::Nil {
                return Err(unsupported(&format!("unknown {kind} constant {key}")));
            }
            Ok(value)
        })?,
    )?;
    mt.set(
        "__newindex",
        lua.create_function(|_, _: (Value, Value, Value)| -> mlua::Result<()> {
            Err(lua_error("Pattern constants are read-only"))
        })?,
    )?;
    mt.set("__metatable", false)?;
    proxy.set_metatable(Some(mt))?;
    Ok(proxy)
}

fn environment(lua: &Lua, planner: Rc<RefCell<Planner>>) -> mlua::Result<Table> {
    let env = lua.create_table()?;
    let directions = lua.create_table()?;
    for (name, key) in [("Forward", 26), ("Backward", 22), ("Left", 4), ("Right", 7)] {
        let value = lua.create_userdata(DirectionKey(key))?;
        directions.set(name, value.clone())?;
        env.set(name, value)?;
    }
    env.set("Direction", readonly_proxy(lua, directions, "direction")?)?;
    let keys = lua.create_table()?;
    for (name, key) in [
        ("Forward", 26),
        ("Backward", 22),
        ("Left", 4),
        ("Right", 7),
        ("RotLeft", 54),
        ("RotRight", 55),
        ("One", 30),
        ("Two", 31),
        ("Three", 32),
        ("Four", 33),
        ("Five", 34),
        ("Six", 35),
        ("Seven", 36),
        ("E", 8),
        ("R", 21),
        ("L", 15),
        ("Esc", 41),
        ("Enter", 40),
        ("LShift", 225),
        ("Shift", 225),
        ("Space", 44),
    ] {
        keys.set(name, lua.create_userdata(InputKey(key))?)?;
    }
    env.set("Key", readonly_proxy(lua, keys, "key")?)?;
    let pattern = lua.create_table()?;
    let mt = lua.create_table()?;
    let state = planner.clone();
    mt.set(
        "__index",
        lua.create_function(move |_, (_, key): (Value, String)| {
            let mut state = state.borrow_mut();
            let number = match key.as_str() {
                "Width" => state.settings.width.unwrap_or(state.metadata.width),
                "Length" => state.settings.length.unwrap_or(state.metadata.length),
                "Repetitions" => state
                    .settings
                    .repetitions
                    .unwrap_or(state.metadata.repetitions) as f64,
                "Alignment" => state.settings.alignment.unwrap_or(state.metadata.alignment),
                "Iteration" => state.settings.iteration as f64,
                "Interrupt" => {
                    let interrupted = state
                        .settings
                        .interrupt_after_ms
                        .is_some_and(|deadline| state.now >= deadline);
                    state.interrupted |= interrupted;
                    return Ok(Value::Boolean(interrupted));
                }
                _ => return Err(unsupported(&format!("unknown Pattern field {key}"))),
            };
            Ok(Value::Number(number))
        })?,
    )?;
    mt.set(
        "__newindex",
        lua.create_function(|_, _: (Value, Value, Value)| -> mlua::Result<()> {
            Err(lua_error(
                "Pattern settings are read-only; use the declared setters for defaults",
            ))
        })?,
    )?;
    mt.set("__metatable", false)?;
    pattern.set_metatable(Some(mt))?;
    env.set("Pattern", pattern)?;
    for (name, asynchronous, align) in [
        ("Walk", false, false),
        ("WalkAsync", true, false),
        ("WalkAlign", false, true),
    ] {
        let state = planner.clone();
        env.set(
            name,
            lua.create_function(move |_, (direction, distance): (Value, f64)| {
                state
                    .borrow_mut()
                    .walk(read_direction(direction)?, distance, asynchronous, align)
            })?,
        )?;
    }
    let state = planner.clone();
    env.set(
        "Sleep",
        lua.create_function(move |_, ms: f64| {
            if !ms.is_finite() || !(0.0..=MAX_DURATION_MS as f64).contains(&ms) {
                return Err(lua_error(
                    "Sleep requires finite milliseconds within one hour plus 60 seconds",
                ));
            }
            let mut state = state.borrow_mut();
            let until = state.now + ms.trunc() as u64;
            state.advance(until)
        })?,
    )?;
    let state = planner.clone();
    env.set(
        "SleepStuds",
        lua.create_function(move |_, distance: f64| {
            let mut state = state.borrow_mut();
            let until = state.now + state.distance_ms(distance)?;
            state.advance(until)
        })?,
    )?;
    for (name, down) in [("KeyDown", true), ("KeyUp", false)] {
        let state = planner.clone();
        env.set(name,lua.create_function(move |_,key:mlua::AnyUserData| {
            let key = read_key(key)?;
            if down && matches!(key,54|55) {return Err(unsupported("holding rotation keys has no verified discrete yaw semantics; use SetYaw or KeyPress"));}
            state.borrow_mut().key(key,down)
        })?)?;
    }
    let state = planner.clone();
    env.set(
        "KeyPress",
        lua.create_function(move |_, key: mlua::AnyUserData| {
            state.borrow_mut().press(read_key(key)?)
        })?,
    )?;
    let state = planner.clone();
    env.set(
        "SetYaw",
        lua.create_function(move |_, yaw: f64| {
            if !yaw.is_finite() || yaw.fract() != 0.0 || !(0.0..=7.0).contains(&yaw) {
                return Err(lua_error("SetYaw requires an integer from 0 to 7"));
            }
            state.borrow_mut().set_yaw(yaw as u8)
        })?,
    )?;
    let state = planner.clone();
    env.set(
        "SetName",
        lua.create_function(move |_, name: String| {
            if name.trim().is_empty() || name.len() > 128 {
                return Err(lua_error("Pattern name must contain 1–128 bytes"));
            }
            state.borrow_mut().metadata.name = name;
            Ok(())
        })?,
    )?;
    for name in ["Width", "Length", "Repetitions", "Alignment"] {
        let state = planner.clone();
        env.set(
            format!("Set{name}"),
            lua.create_function(move |_, value: f64| {
                let valid = match name {
                    "Repetitions" => {
                        value.is_finite() && value.fract() == 0.0 && (1.0..=1000.0).contains(&value)
                    }
                    "Alignment" => value.is_finite() && (-200.0..=200.0).contains(&value),
                    _ => valid_dimension(value),
                };
                if !valid {
                    return Err(lua_error(format!("Invalid Set{name} default")));
                }
                let mut state = state.borrow_mut();
                match name {
                    "Width" => state.metadata.width = value,
                    "Length" => state.metadata.length = value,
                    "Repetitions" => state.metadata.repetitions = value as u32,
                    _ => state.metadata.alignment = value,
                }
                Ok(())
            })?,
        )?;
    }
    let state = planner;
    env.set(
        "SetDriftComp",
        lua.create_function(move |_, value: bool| {
            let mut state = state.borrow_mut();
            state.metadata.drift_compensation = Some(value);
            state.requires_drift |= value;
            Ok(())
        })?,
    )?;
    let mt = lua.create_table()?;
    mt.set(
        "__index",
        lua.create_function(|_, (_, name): (Value, String)| -> mlua::Result<Value> {
            Err(unsupported(&format!(
                "global/API {name} is not available in compilation-only patterns"
            )))
        })?,
    )?;
    mt.set("__metatable", false)?;
    env.set_metatable(Some(mt))?;
    Ok(env)
}

/// Read optional JSON hints only inside long comments, never from executable
/// strings or configuration files. Explicit Set* declarations take precedence.
pub(super) fn comment_metadata(source: &str) -> PatternMetadata {
    let mut metadata = PatternMetadata::default();
    for comment in long_comments(source) {
        for line in comment.lines() {
            let Some((_, json)) = line.split_once("@Settings") else {
                continue;
            };
            let json = json.trim();
            if json.len() > 8192 {
                continue;
            }
            let Ok(value) = serde_json::from_str::<JsonValue>(json) else {
                continue;
            };
            if !value.is_object() {
                continue;
            }
            if let Some(width) = value["width"].as_f64().filter(|v| valid_dimension(*v)) {
                metadata.width = width;
            }
            if let Some(length) = value["length"].as_f64().filter(|v| valid_dimension(*v)) {
                metadata.length = length;
            }
            if let Some(repetitions) = value["repetitions"]
                .as_u64()
                .filter(|v| (1..=1000).contains(v))
            {
                metadata.repetitions = repetitions as u32;
            }
            if let Some(alignment) = value["alignment"]
                .as_f64()
                .filter(|v| v.is_finite() && (-200.0..=200.0).contains(v))
            {
                metadata.alignment = alignment;
            }
            metadata.comment_settings = Some(value);
        }
    }
    metadata
}

fn long_comments(source: &str) -> Vec<&str> {
    fn opener(bytes: &[u8], start: usize) -> Option<(usize, usize)> {
        if bytes.get(start) != Some(&b'[') {
            return None;
        }
        let mut cursor = start + 1;
        while bytes.get(cursor) == Some(&b'=') {
            cursor += 1;
        }
        (bytes.get(cursor) == Some(&b'[')).then_some((cursor - start - 1, cursor + 1))
    }
    let bytes = source.as_bytes();
    let mut cursor = 0;
    let mut comments = Vec::new();
    while cursor < bytes.len() {
        if matches!(bytes[cursor], b'\'' | b'"') {
            let quote = bytes[cursor];
            cursor += 1;
            while cursor < bytes.len() {
                if bytes[cursor] == b'\\' {
                    cursor = (cursor + 2).min(bytes.len());
                } else if bytes[cursor] == quote {
                    cursor += 1;
                    break;
                } else {
                    cursor += 1;
                }
            }
            continue;
        }
        let comment = bytes.get(cursor..cursor + 2) == Some(b"--");
        let start = if comment { cursor + 2 } else { cursor };
        if let Some((equals, body)) = opener(bytes, start) {
            let mut end = body;
            while end < bytes.len() {
                if bytes[end] == b']'
                    && bytes
                        .get(end + 1..end + 1 + equals)
                        .is_some_and(|slice| slice.iter().all(|byte| *byte == b'='))
                    && bytes.get(end + 1 + equals) == Some(&b']')
                {
                    break;
                }
                end += 1;
            }
            if comment {
                comments.push(&source[body..end]);
            }
            cursor = (end + equals + 2).min(bytes.len());
        } else if comment {
            cursor += 2;
            while cursor < bytes.len() && bytes[cursor] != b'\n' {
                cursor += 1;
            }
        } else {
            cursor += 1;
        }
    }
    comments
}

fn compile_inner(
    source: &str,
    settings: &CompileSettings,
    metadata_only: bool,
) -> Result<CompiledPattern> {
    settings.validate()?;
    if source.is_empty() || source.len() > MAX_SOURCE_BYTES {
        return Err(AppError::InvalidInput(
            "Choose a nonempty Lua source file no larger than 256 KiB".into(),
        ));
    }
    let run = || -> mlua::Result<CompiledPattern> {
        let lua = Lua::new_with(StdLib::NONE, LuaOptions::default())?;
        lua.set_memory_limit(LUA_MEMORY_BYTES)?;
        // NONE excludes optional libraries; Lua's base library may still be
        // initialized internally. Clear dangerous base entry points as well as
        // placing the chunk in a separate, non-inheriting whitelist environment.
        for name in [
            "loadfile",
            "dofile",
            "load",
            "loadstring",
            "require",
            "package",
            "io",
            "os",
            "debug",
            "module",
            "newproxy",
            "coroutine",
            "collectgarbage",
        ] {
            lua.globals().raw_set(name, Value::Nil)?;
        }
        let instructions = Rc::new(Cell::new(0u32));
        lua.set_hook(
            HookTriggers::new().every_nth_instruction(HOOK_INTERVAL),
            move |_, _| {
                let total = instructions.get().saturating_add(HOOK_INTERVAL);
                instructions.set(total);
                if total >= MAX_INSTRUCTIONS {
                    return Err(lua_error("Pattern instruction limit exceeded (1000000)"));
                }
                Ok(VmState::Continue)
            },
        )?;
        let planner = Rc::new(RefCell::new(Planner::new(
            settings,
            comment_metadata(source),
            source,
        )));
        let env = environment(&lua, planner.clone())?;
        lua.load(source)
            .set_name("user-pattern")
            .set_mode(ChunkMode::Text)
            .set_environment(env)
            .exec()?;
        let mut planner = planner.borrow_mut();
        if planner.requires_drift && !metadata_only {
            if settings.allow_drift_fallback {
                planner.warnings.insert("Pattern enables SetDriftComp(true); running calibrated open-loop movement without vision drift alignment.".into());
            } else {
                return Err(unsupported(
                    "drift compensation requires game alignment feedback that this compiler cannot observe; disable it only in a separately calibrated pattern",
                ));
            }
        }
        planner.finish()?;
        if planner.now == 0 && !metadata_only {
            return Err(lua_error("The pattern produced no timed actions"));
        }
        Ok(CompiledPattern {
            name: planner.metadata.name.clone(),
            actions: std::mem::take(&mut planner.actions),
            duration_ms: planner.now,
            final_yaw: planner.yaw,
            metadata: planner.metadata.clone(),
            warnings: planner.warnings.iter().cloned().collect(),
            trace: std::mem::take(&mut planner.trace),
            interrupted: planner.interrupted,
            uses_wall_align: planner.uses_wall_align,
        })
    };
    run().map_err(|error| {
        let message: String = error.to_string().chars().take(2400).collect();
        if message.contains("Unsupported pattern operation:") {
            AppError::Unsupported(message)
        } else {
            AppError::InvalidInput(format!("Pattern compilation failed: {message}"))
        }
    })
}

pub fn compile(source: &str, settings: &CompileSettings) -> Result<CompiledPattern> {
    compile_inner(source, settings, false)
}

/// Executes only the same bounded virtual model and returns declarations, never
/// playable actions. In particular DriftComp=true is inspectable, not supported.
pub fn inspect_metadata(source: &str) -> Result<PatternMetadata> {
    // Request the earliest graceful checkpoint while inspecting declarations.
    let settings = CompileSettings {
        interrupt_after_ms: Some(0),
        ..CompileSettings::default()
    };
    Ok(compile_inner(source, &settings, true)?.metadata)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn settings() -> CompileSettings {
        CompileSettings::default()
    }
    fn edges(pattern: &CompiledPattern) -> Vec<(u64, u32, bool)> {
        let mut now = 0;
        let mut edges = Vec::new();
        let mut held = BTreeSet::new();
        for action in &pattern.actions {
            now += action.delay_ms as u64;
            match action.kind.as_str() {
                "keyDown" => {
                    assert!(held.insert(action.key));
                    edges.push((now, action.key, true));
                }
                "keyUp" => {
                    assert!(held.remove(&action.key));
                    edges.push((now, action.key, false));
                }
                "wait" => now += action.duration_ms as u64,
                other => panic!("Unexpected compiler action {other}"),
            }
        }
        assert!(held.is_empty());
        assert_eq!(now, pattern.duration_ms);
        edges
    }

    #[test]
    fn nested_control_flow_scopes_assignments_and_lua_and_or_are_executed() {
        let source = r#"SetName("Control flow")
            local a,b=8,16
            a,b=b,a
            Sleep(a)
            for i=1,2 do
                for i=1,2 do Sleep(i) end
                if i ~= 2 then Sleep(20) else Sleep(10) end
            end
            for i=1,3 do Walk(Right,8-(i==3 and 8 or 0)) end
            if 0 then Sleep(1) end"#;
        let result = compile(source, &settings()).unwrap();
        assert_eq!(result.name, "Control flow");
        assert_eq!(result.duration_ms, 16 + 36 + 500 + 1);
        assert_eq!(edges(&result).len(), 4);
        assert!((result.trace.last().unwrap().x - 16.0).abs() < 0.001);
    }

    #[test]
    fn asynchronous_movement_overlaps_and_drains_pending_releases_in_time_order() {
        let result = compile("WalkAsync(Right,32) Walk(Backward,16)", &settings()).unwrap();
        assert_eq!(result.duration_ms, 1000);
        assert_eq!(
            edges(&result),
            [
                (0, 7, true),
                (0, 22, true),
                (500, 22, false),
                (1000, 7, false)
            ]
        );
        let end = result.trace.last().unwrap();
        assert!((end.x - (16.0 / std::f64::consts::SQRT_2 + 16.0)).abs() < 0.001);
        assert!((end.y - 16.0 / std::f64::consts::SQRT_2).abs() < 0.001);
    }

    #[test]
    fn manual_holds_overlap_async_motion_and_idempotent_releases_are_coalesced() {
        let source = "KeyUp(Key.Forward) KeyDown(Key.Forward) WalkAsync(Left,32) Sleep(500) KeyUp(Key.Forward) Sleep(600) KeyUp(Key.Left)";
        let result = compile(source, &settings()).unwrap();
        assert_eq!(
            edges(&result),
            [
                (0, 26, true),
                (0, 4, true),
                (500, 26, false),
                (1000, 4, false)
            ]
        );
        assert_eq!(result.duration_ms, 1100);
        let cleanup = compile("KeyDown(Key.Forward)", &settings()).unwrap();
        assert_eq!(edges(&cleanup), [(0, 26, true), (50, 26, false)]);
        assert!(
            cleanup
                .warnings
                .iter()
                .any(|warning| warning.contains("left keys held"))
        );
    }

    #[test]
    fn zero_distance_is_a_noop_and_negative_nan_or_excessive_distance_is_rejected() {
        let result = compile("Walk(Forward,0) Sleep(10) KeyUp(Key.Forward)", &settings()).unwrap();
        assert!(edges(&result).is_empty());
        assert_eq!(result.duration_ms, 10);
        let tap = compile(
            "KeyPress(Key.One) Sleep(1)",
            &CompileSettings {
                key_delay_ms: 0,
                ..settings()
            },
        )
        .unwrap();
        assert_eq!(edges(&tap), [(0, 30, true), (0, 30, false)]);
        assert_eq!(tap.duration_ms, 1);
        for source in [
            "Walk(Forward,-1)",
            "Walk(Forward,0/0)",
            "Walk(Forward,1/0)",
            "Walk(Forward,1000000000)",
            "Sleep(-1)",
        ] {
            assert!(compile(source, &settings()).is_err());
        }
    }

    #[test]
    fn alignment_truncates_distance_then_adds_eight_studs_only_for_high_alignment() {
        let mut config = settings();
        config.speed_studs_per_second = 10.0;
        assert_eq!(
            compile("WalkAlign(Left,10.9)", &config)
                .unwrap()
                .duration_ms,
            1000
        );
        config.high_alignment = true;
        assert_eq!(
            compile("WalkAlign(Left,10.9)", &config)
                .unwrap()
                .duration_ms,
            1800
        );
    }

    #[test]
    fn yaw_uses_shortest_discrete_turns_with_clockwise_ties_and_calibrated_origin() {
        let config = CompileSettings {
            start_yaw: 7,
            ..settings()
        };
        let result = compile("SetYaw(1) Sleep(1)", &config).unwrap();
        assert_eq!(result.final_yaw, 1);
        assert_eq!(result.duration_ms, 21);
        assert_eq!(
            edges(&result),
            [
                (0, 55, true),
                (10, 55, false),
                (10, 55, true),
                (20, 55, false)
            ]
        );
        let tie = compile("SetYaw(4) Sleep(1)", &settings()).unwrap();
        assert_eq!(
            edges(&tie)
                .iter()
                .filter(|(_, key, down)| *key == 55 && *down)
                .count(),
            4
        );
        let rotated = compile(
            "Walk(Forward,32)",
            &CompileSettings {
                start_yaw: 2,
                ..settings()
            },
        )
        .unwrap();
        let end = rotated.trace.last().unwrap();
        assert!((end.x - 32.0).abs() < 0.001);
        assert!(end.y.abs() < 0.001);
    }

    #[test]
    fn current_camera_tap_compatibility_is_explicit_warned_and_can_be_disabled() {
        let result = compile("KeyPress(Key.RotLeft)", &settings()).unwrap();
        assert_eq!(result.final_yaw, 7);
        assert_eq!(edges(&result), [(0, 54, true), (50, 54, false)]);
        assert!(
            result
                .warnings
                .iter()
                .any(|warning| warning.contains("January 2025"))
        );
        assert!(matches!(
            compile(
                "KeyPress(Key.RotLeft)",
                &CompileSettings {
                    camera_taps: false,
                    ..settings()
                }
            ),
            Err(AppError::Unsupported(_))
        ));
        assert!(matches!(
            compile("KeyDown(Key.RotLeft) Sleep(1)", &settings()),
            Err(AppError::Unsupported(_))
        ));
    }

    #[test]
    fn declared_defaults_are_inspectable_and_explicit_settings_override_their_use() {
        let source = "SetName('Defaults') SetWidth(6) SetLength(8) SetRepetitions(3) SetAlignment(15) for i=1,Pattern.Width do Walk(Right,8) end";
        let metadata = inspect_metadata(source).unwrap();
        assert_eq!(
            (
                metadata.width,
                metadata.length,
                metadata.repetitions,
                metadata.alignment
            ),
            (6.0, 8.0, 3, 15.0)
        );
        let result = compile(
            source,
            &CompileSettings {
                width: Some(2.0),
                ..settings()
            },
        )
        .unwrap();
        assert_eq!(result.duration_ms, 500);
        assert_eq!(result.metadata.width, 6.0);
        assert_eq!(compile(source, &settings()).unwrap().duration_ms, 1500);
    }

    #[test]
    fn settings_comment_hints_are_json_only_and_cannot_be_spoofed_by_lua_strings() {
        let source = "--[=[\n @Settings {\"width\":4,\"length\":3,\"repetitions\":2,\"field\":\"pinetree\"}\n]=]\nSetWidth(6) Sleep(1)";
        let metadata = inspect_metadata(source).unwrap();
        assert_eq!(
            (metadata.width, metadata.length, metadata.repetitions),
            (6.0, 3.0, 2)
        );
        assert_eq!(metadata.comment_settings.unwrap()["field"], "pinetree");
        for source in [
            "local text='--[[ @Settings {\"width\":99} ]]' Sleep(1)",
            "local text=[=[ --[[ @Settings {\"width\":99} ]] ]=] Sleep(1)",
        ] {
            let metadata = inspect_metadata(source).unwrap();
            assert_eq!(metadata.width, 1.0);
            assert!(metadata.comment_settings.is_none());
        }
    }

    #[test]
    fn first_iteration_and_interrupt_checkpoints_change_real_branches_and_cleanup() {
        let source = "if Pattern.Iteration==1 then Walk(Left,8) end for i=1,10 do Walk(Forward,16) if Pattern.Interrupt then Walk(Backward,16) break end end";
        let first = compile(
            source,
            &CompileSettings {
                interrupt_after_ms: Some(700),
                ..settings()
            },
        )
        .unwrap();
        assert!(first.interrupted);
        assert_eq!(first.duration_ms, 1250);
        let steady = compile(
            source,
            &CompileSettings {
                iteration: 2,
                interrupt_after_ms: Some(700),
                ..settings()
            },
        )
        .unwrap();
        assert!(steady.interrupted);
        assert_eq!(steady.duration_ms, 1500);
        let uninterrupted = compile(
            source,
            &CompileSettings {
                iteration: 2,
                ..settings()
            },
        )
        .unwrap();
        assert!(!uninterrupted.interrupted);
        assert_eq!(uninterrupted.duration_ms, 5000);
        assert!(
            !compile(
                "Sleep(100)",
                &CompileSettings {
                    interrupt_after_ms: Some(1),
                    ..settings()
                }
            )
            .unwrap()
            .interrupted
        );
    }

    #[test]
    fn a_twenty_minute_checkpoint_loop_is_finite_without_a_cpu_or_action_budget_increase() {
        let source = "for i=1,10000 do Sleep(1000) if Pattern.Interrupt then KeyPress(Key.One) break end end";
        let result = compile(
            source,
            &CompileSettings {
                interrupt_after_ms: Some(1_200_000),
                ..settings()
            },
        )
        .unwrap();
        assert!(result.interrupted);
        assert_eq!(result.duration_ms, 1_200_050);
        assert_eq!(
            edges(&result),
            [(1_200_000, 30, true), (1_200_050, 30, false)]
        );
        assert!(result.actions.len() < 10);
        let long = compile("Sleep(3660000)", &settings()).unwrap();
        assert_eq!(long.duration_ms, MAX_DURATION_MS);
        assert!(
            long.actions
                .iter()
                .all(|action| action.duration_ms <= 3_600_000)
        );
        assert_eq!(long.actions.len(), 2);
        assert!(
            compile(
                "Sleep(1)",
                &CompileSettings {
                    interrupt_after_ms: Some(3_600_001),
                    ..settings()
                }
            )
            .is_err()
        );
    }

    #[test]
    fn drift_feedback_and_unknown_operations_fail_without_returning_playable_actions() {
        let source = "SetName('Drift') SetDriftComp(true) Walk(Forward,8)";
        assert_eq!(
            inspect_metadata(source).unwrap().drift_compensation,
            Some(true)
        );
        assert!(
            matches!(compile(source,&settings()),Err(AppError::Unsupported(message)) if message.contains("alignment feedback"))
        );
        let fallback = compile(
            source,
            &CompileSettings {
                allow_drift_fallback: true,
                ..settings()
            },
        )
        .unwrap();
        assert!(
            fallback
                .warnings
                .iter()
                .any(|warning| warning.contains("SetDriftComp"))
        );
        let wall_aligned = compile(
            "SetName('Wall') WalkAlign(Left, 65) SetYaw(6) SetYaw(0)",
            &settings(),
        )
        .unwrap();
        assert!(wall_aligned.uses_wall_align);
        assert_eq!(wall_aligned.final_yaw, 0);
        for source in [
            "UnknownOperation()",
            "Walk(Direction.North,8)",
            "Sleep(Pattern.Unavailable)",
            "Direction.Forward=42",
            "Pattern.Width=9",
        ] {
            assert!(compile(source, &settings()).is_err());
        }
    }

    #[test]
    fn metadata_inspection_requests_a_graceful_checkpoint_for_loop_driven_patterns() {
        let source =
            "SetName('Loop') while true do Sleep(1000) if Pattern.Interrupt then break end end";
        assert_eq!(inspect_metadata(source).unwrap().name, "Loop");
    }

    #[test]
    fn lua_environment_has_no_external_or_dynamic_execution_libraries() {
        for source in [
            "os.execute('true')",
            "io.open('file')",
            "require('os')",
            "dofile('file')",
            "load('Sleep(1)')()",
            "debug.getregistry()",
            "package.loadlib('file','f')",
            "coroutine.create(function() end)",
            "_G.os.execute('true')",
            "getmetatable(Pattern)",
            "pcall(function() while true do end end)",
        ] {
            assert!(
                matches!(compile(source, &settings()), Err(AppError::Unsupported(_))),
                "{source}"
            );
        }
        assert!(compile("\u{1b}Lua\0\0", &settings()).is_err());
    }

    #[test]
    fn source_instructions_memory_actions_pending_motion_and_time_are_bounded() {
        assert!(compile(&" ".repeat(MAX_SOURCE_BYTES + 1), &settings()).is_err());
        let instruction = compile("while true do end", &settings())
            .unwrap_err()
            .to_string();
        assert!(instruction.contains("instruction limit"), "{instruction}");
        let memory=compile("local t={} for i=1,100000 do t[i]={1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32} end Sleep(1)",&settings()).unwrap_err().to_string();
        assert!(memory.to_ascii_lowercase().contains("memory"), "{memory}");
        let actions = compile(
            "for i=1,60000 do KeyDown(Key.Forward) KeyUp(Key.Forward) end Sleep(1)",
            &settings(),
        )
        .unwrap_err()
        .to_string();
        assert!(actions.contains("action limit"), "{actions}");
        let pending = compile("for i=1,100001 do WalkAsync(Forward,32) end", &settings())
            .unwrap_err()
            .to_string();
        assert!(pending.contains("pending movement limit"), "{pending}");
        assert!(
            compile("Sleep(3660000) Sleep(1)", &settings())
                .unwrap_err()
                .to_string()
                .contains("duration limit")
        );
    }

    /// Development-only probe: reads the user's selected plaintext patterns in
    /// place. Nothing is copied, bundled, written, or dispatched to an OS API.
    #[test]
    #[ignore = "requires an explicitly selected local Revolution gather directory"]
    fn selected_installed_patterns_compile_or_report_documented_unsupported_feedback() {
        let directory = std::env::var("SENTRA_PATTERN_FIXTURE_DIR")
            .expect("Set SENTRA_PATTERN_FIXTURE_DIR to the selected local gather directory");
        let mut paths: Vec<_> = std::fs::read_dir(directory)
            .unwrap()
            .map(|entry| entry.unwrap().path())
            .filter(|path| path.extension().is_some_and(|extension| extension == "lua"))
            .collect();
        paths.sort();
        assert_eq!(paths.len(), 15);
        let mut supported = 0;
        for path in paths {
            let source = std::fs::read_to_string(&path).unwrap();
            let metadata = inspect_metadata(&source).unwrap();
            for config in [
                settings(),
                CompileSettings {
                    iteration: 2,
                    interrupt_after_ms: Some(0),
                    ..settings()
                },
            ] {
                match compile(&source, &config) {
                    Ok(result) => {
                        assert!(!result.actions.is_empty());
                        assert!(result.duration_ms <= MAX_DURATION_MS);
                        edges(&result);
                    }
                    Err(AppError::Unsupported(message))
                        if metadata.drift_compensation == Some(true) =>
                    {
                        assert!(message.contains("alignment feedback"))
                    }
                    Err(error) => {
                        panic!("{}: {error}", path.file_name().unwrap().to_string_lossy())
                    }
                }
            }
            if metadata.drift_compensation != Some(true) {
                supported += 1;
            }
        }
        assert_eq!(supported, 14);
    }
}
