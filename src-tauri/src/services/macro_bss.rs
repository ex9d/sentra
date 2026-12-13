//! BSS movement is calibrated by recorded routes. No unobserved field position,
//! planter identity, or backpack percentage is synthesized by this scheduler.
use super::macro_motion::{self, Direction, MovementCalibration};
use super::macro_policy::ConversionPolicy;
use super::macros::{Action, GatherTiming, Program, Template, ToolClickBoundary, hotbar};
use crate::error::{AppError, Result};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::HashMap;

pub const PLACE_ID: i64 = 1537690962;
const DEFAULT_FIELD_OFFSET_STUDS: u8 = 8;
const MAX_FIELD_OFFSET_STUDS: u8 = 16;
pub const FIELDS: &[&str] = &[
    "Sunflower",
    "Dandelion",
    "Mushroom",
    "Blue Flower",
    "Clover",
    "Spider",
    "Bamboo",
    "Strawberry",
    "Pineapple",
    "Stump",
    "Cactus",
    "Pumpkin",
    "Pine Tree",
    "Rose",
    "Mountain Top",
    "Coconut",
    "Pepper",
];

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum FieldPosition {
    TopLeft,
    Top,
    TopRight,
    Left,
    #[default]
    Center,
    Right,
    BottomLeft,
    Bottom,
    BottomRight,
}
impl FieldPosition {
    fn heading(self) -> Option<(Direction, bool)> {
        Some(match self {
            Self::TopLeft => (Direction::ForwardLeft, true),
            Self::Top => (Direction::Forward, false),
            Self::TopRight => (Direction::ForwardRight, true),
            Self::Left => (Direction::Left, false),
            Self::Center => return None,
            Self::Right => (Direction::Right, false),
            Self::BottomLeft => (Direction::BackLeft, true),
            Self::Bottom => (Direction::Back, false),
            Self::BottomRight => (Direction::BackRight, true),
        })
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct BssProfile {
    #[serde(skip)]
    pub(crate) effective_movement: bool,
    pub automatic_navigation: bool,
    pub field: String,
    pub field_position: FieldPosition,
    pub field_offset_studs: u8,
    pub pattern: String,
    pub script_pattern: Option<ScriptPattern>,
    pub script_alignment: f64,
    pub script_start_yaw: u8,
    pub script_high_alignment: bool,
    pub script_camera_taps: bool,
    pub tool_clicks: bool,
    pub gather_shift_lock: bool,
    pub gather_seconds: u32,
    pub minimum_gather_seconds: u32,
    pub movement: Option<MovementCalibration>,
    pub move_ms: u32,
    pub rows: u32,
    pub pattern_width: f64,
    pub pattern_length: f64,
    pub pattern_repetitions: u32,
    pub pattern_rotation: u32,
    pub pattern_invert: bool,
    pub sprinkler_slot: Option<u32>,
    pub consumables: Vec<HotbarConsumable>,
    pub loops: u32,
    pub route_program_id: Option<String>,
    pub return_program_id: Option<String>,
    pub convert_seconds: u32,
    pub backpack_template_id: Option<u64>,
    pub backpack_threshold: f64,
    pub planters: Vec<Planter>,
    pub collections: Vec<Collection>,
    pub field_rotation: Vec<GatherField>,
    pub field_defaults: Vec<GatherField>,
    pub job_priority: JobPriority,
}
impl Default for BssProfile {
    fn default() -> Self {
        Self {
            effective_movement: false,
            automatic_navigation: false,
            field: "Pine Tree".into(),
            field_position: FieldPosition::Center,
            field_offset_studs: DEFAULT_FIELD_OFFSET_STUDS,
            pattern: "rectangle".into(),
            script_pattern: None,
            script_alignment: 0.0,
            script_start_yaw: 0,
            script_high_alignment: false,
            script_camera_taps: true,
            tool_clicks: true,
            gather_shift_lock: false,
            gather_seconds: 600,
            minimum_gather_seconds: 0,
            movement: None,
            move_ms: 700,
            rows: 4,
            pattern_width: 1.0,
            pattern_length: 1.0,
            pattern_repetitions: 1,
            pattern_rotation: 0,
            pattern_invert: false,
            sprinkler_slot: None,
            consumables: Vec::new(),
            loops: 0,
            route_program_id: None,
            return_program_id: None,
            convert_seconds: 0,
            backpack_template_id: None,
            backpack_threshold: 0.9,
            planters: Vec::new(),
            collections: Vec::new(),
            field_rotation: Vec::new(),
            field_defaults: Vec::new(),
            job_priority: JobPriority::default(),
        }
    }
}
/// A field card stores only its gathering settings; schedules and loop count
/// remain shared by the account. Routes are independently calibrated per card.
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct GatherField {
    pub id: String,
    pub field: String,
    pub field_position: FieldPosition,
    pub field_offset_studs: u8,
    pub pattern: String,
    pub script_pattern: Option<ScriptPattern>,
    pub script_alignment: f64,
    pub script_start_yaw: u8,
    pub script_high_alignment: bool,
    pub script_camera_taps: bool,
    pub tool_clicks: bool,
    pub gather_shift_lock: bool,
    pub gather_seconds: u32,
    pub minimum_gather_seconds: u32,
    pub movement: Option<MovementCalibration>,
    pub move_ms: u32,
    pub rows: u32,
    pub pattern_width: f64,
    pub pattern_length: f64,
    pub pattern_repetitions: u32,
    pub pattern_rotation: u32,
    pub pattern_invert: bool,
    pub sprinkler_slot: Option<u32>,
    pub consumables: Vec<HotbarConsumable>,
    pub route_program_id: Option<String>,
    pub return_program_id: Option<String>,
    pub convert_seconds: u32,
    pub backpack_template_id: Option<u64>,
    pub backpack_threshold: f64,
}
impl Default for GatherField {
    fn default() -> Self {
        Self::from_profile(&BssProfile::default(), uuid::Uuid::new_v4().to_string())
    }
}
impl GatherField {
    pub fn from_profile(profile: &BssProfile, id: String) -> Self {
        Self {
            id,
            field: profile.field.clone(),
            field_position: profile.field_position,
            field_offset_studs: profile.field_offset_studs,
            pattern: profile.pattern.clone(),
            script_pattern: profile.script_pattern.clone(),
            script_alignment: profile.script_alignment,
            script_start_yaw: profile.script_start_yaw,
            script_high_alignment: profile.script_high_alignment,
            script_camera_taps: profile.script_camera_taps,
            tool_clicks: profile.tool_clicks,
            gather_shift_lock: profile.gather_shift_lock,
            gather_seconds: profile.gather_seconds,
            minimum_gather_seconds: profile.minimum_gather_seconds,
            movement: profile.movement,
            move_ms: profile.move_ms,
            rows: profile.rows,
            pattern_width: profile.pattern_width,
            pattern_length: profile.pattern_length,
            pattern_repetitions: profile.pattern_repetitions,
            pattern_rotation: profile.pattern_rotation,
            pattern_invert: profile.pattern_invert,
            sprinkler_slot: profile.sprinkler_slot,
            consumables: profile.consumables.clone(),
            route_program_id: profile.route_program_id.clone(),
            return_program_id: profile.return_program_id.clone(),
            convert_seconds: profile.convert_seconds,
            backpack_template_id: profile.backpack_template_id,
            backpack_threshold: profile.backpack_threshold,
        }
    }
    pub fn profile(&self, shared: &BssProfile) -> BssProfile {
        BssProfile {
            effective_movement: shared.effective_movement,
            automatic_navigation: shared.automatic_navigation,
            field: self.field.clone(),
            field_position: self.field_position,
            field_offset_studs: self.field_offset_studs,
            pattern: self.pattern.clone(),
            script_pattern: self.script_pattern.clone(),
            script_alignment: self.script_alignment,
            script_start_yaw: self.script_start_yaw,
            script_high_alignment: self.script_high_alignment,
            script_camera_taps: self.script_camera_taps,
            tool_clicks: self.tool_clicks,
            gather_shift_lock: self.gather_shift_lock,
            gather_seconds: self.gather_seconds,
            minimum_gather_seconds: self.minimum_gather_seconds,
            movement: self.movement,
            move_ms: self.move_ms,
            rows: self.rows,
            pattern_width: self.pattern_width,
            pattern_length: self.pattern_length,
            pattern_repetitions: self.pattern_repetitions,
            pattern_rotation: self.pattern_rotation,
            pattern_invert: self.pattern_invert,
            sprinkler_slot: self.sprinkler_slot,
            consumables: self.consumables.clone(),
            route_program_id: self.route_program_id.clone(),
            return_program_id: self.return_program_id.clone(),
            convert_seconds: self.convert_seconds,
            backpack_template_id: self.backpack_template_id,
            backpack_threshold: self.backpack_threshold,
            loops: shared.loops,
            planters: shared.planters.clone(),
            collections: shared.collections.clone(),
            field_rotation: Vec::new(),
            field_defaults: Vec::new(),
            job_priority: shared.job_priority,
        }
    }
}
#[derive(Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum JobPriority {
    #[default]
    EarliestDue,
    PlantersFirst,
    CollectionsFirst,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ScriptPattern {
    pub name: String,
    pub source: String,
}
#[derive(Clone, Copy)]
pub struct ScriptProgress {
    iteration: u32,
    yaw: u8,
    fingerprint: [u8; 32],
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct HotbarConsumable {
    pub id: String,
    pub slot: u32,
    pub interval_seconds: u32,
    pub enabled: bool,
}
impl Default for HotbarConsumable {
    fn default() -> Self {
        Self {
            id: uuid::Uuid::new_v4().to_string(),
            slot: 1,
            interval_seconds: 300,
            enabled: false,
        }
    }
}

const GATHER_ACTION_BUDGET: usize = 90_000;
const PLANTER_LANES: usize = 3;
const PLANTER_BLOCKS_PER_LANE: usize = 12;
const PLANTER_ROTATION_MINUTES: u32 = 24 * 60;
const PLANTER_ROTATION_STEP: u32 = 15;
const MINUTE_MS: i64 = 60_000;
const DAY_MS: i64 = PLANTER_ROTATION_MINUTES as i64 * MINUTE_MS;
const MAX_SCHEDULE_TIME: i64 = 8_640_000_000_000_000;

/// A daily UTC block. The end schedules one guarded visit, not a planting
/// action at the start or an inference about what is currently in the field.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PlanterRotation {
    pub lane: u8,
    pub start_minute: u32,
    pub duration_minutes: u32,
}

impl PlanterRotation {
    fn end_minute(self) -> u32 {
        self.start_minute.saturating_add(self.duration_minutes)
    }

    fn valid(self) -> bool {
        (1..=PLANTER_LANES).contains(&usize::from(self.lane))
            && self.start_minute.is_multiple_of(PLANTER_ROTATION_STEP)
            && self.duration_minutes >= PLANTER_ROTATION_STEP
            && self.duration_minutes.is_multiple_of(PLANTER_ROTATION_STEP)
            && self.end_minute() <= PLANTER_ROTATION_MINUTES
    }

    pub(super) fn contains_deadline(self, deadline: i64) -> bool {
        (1..=MAX_SCHEDULE_TIME).contains(&deadline)
            && deadline % DAY_MS == i64::from(self.end_minute()) * MINUTE_MS % DAY_MS
    }

    pub(super) fn next_visit(self, after: i64) -> Option<i64> {
        if !self.valid() || !(0..=MAX_SCHEDULE_TIME).contains(&after) {
            return None;
        }
        let end = after - after % DAY_MS + i64::from(self.end_minute()) * MINUTE_MS;
        let next = if end > after { end } else { end + DAY_MS };
        (next <= MAX_SCHEDULE_TIME).then_some(next)
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Planter {
    pub id: String,
    pub name: String,
    pub field: String,
    pub program_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub builtin: Option<PlanterFieldRoute>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rotation: Option<PlanterRotation>,
    pub interval_minutes: u32,
    pub next_due_at: i64,
    pub enabled: bool,
}
impl Default for Planter {
    fn default() -> Self {
        Self {
            id: uuid::Uuid::new_v4().to_string(),
            name: String::new(),
            field: String::new(),
            program_id: String::new(),
            builtin: None,
            rotation: None,
            interval_minutes: 120,
            next_due_at: 0,
            enabled: false,
        }
    }
}

impl Planter {
    fn order(&self) -> (i64, &str) {
        (self.next_due_at, &self.id)
    }

    fn same_target(&self, other: &Self) -> bool {
        self.id == other.id
            && self.program_id == other.program_id
            && self.field == other.field
            && self.builtin == other.builtin
            && self.rotation == other.rotation
    }

    pub(super) fn same_visit(&self, other: &Self) -> bool {
        self.same_target(other) && self.next_due_at == other.next_due_at
    }

    pub(super) fn is_lane_head(&self, jobs: &[Self]) -> bool {
        self.rotation.is_none_or(|block| {
            !jobs.iter().any(|other| {
                other.enabled
                    && other.rotation.is_some_and(|other| other.lane == block.lane)
                    && other.order() < self.order()
            })
        })
    }

    pub(super) fn deadline_after_completion(&self, now: i64) -> Option<i64> {
        match self.rotation {
            Some(block) => block.next_visit(now.max(self.next_due_at)),
            None => Some(now.saturating_add(i64::from(self.interval_minutes) * MINUTE_MS)),
        }
    }
}

pub(super) fn due_planter(
    jobs: &[Planter],
    now: i64,
    builtin: bool,
    can_attempt: impl Fn(&Planter) -> bool,
) -> Option<&Planter> {
    jobs.iter()
        .filter(|job| {
            job.enabled
                && job.builtin.is_some() == builtin
                && job.next_due_at <= now
                // A retry blocks only its lane; a later visit from that lane
                // must not overtake it. Other lanes and collections keep going.
                && job.is_lane_head(jobs)
                && can_attempt(job)
        })
        .min_by_key(|job| job.order())
}

pub(super) fn validate_planter_layout(jobs: &[Planter]) -> Result<()> {
    if jobs.len() > PLANTER_LANES * PLANTER_BLOCKS_PER_LANE {
        return Err(AppError::InvalidInput(
            "Use at most twelve blocks per planter lane".into(),
        ));
    }
    let mut lanes: [_; PLANTER_LANES] = std::array::from_fn(|_| Vec::new());
    let mut intervals = 0;
    for job in jobs {
        let Some(block) = job.rotation else {
            intervals += 1;
            continue;
        };
        if !block.valid() || !block.contains_deadline(job.next_due_at) {
            return Err(AppError::InvalidInput(
                "A rotation block needs a valid lane, 15-minute start and duration within one UTC day, and a matching visit time".into(),
            ));
        }
        lanes[usize::from(block.lane) - 1].push(block);
    }
    if intervals + lanes.iter().filter(|lane| !lane.is_empty()).count() > PLANTER_LANES {
        return Err(AppError::InvalidInput(
            "Use at most three planter lanes. An interval routine takes a whole lane".into(),
        ));
    }
    for lane in &mut lanes {
        lane.sort_unstable_by_key(|block| block.start_minute);
        if lane.len() > PLANTER_BLOCKS_PER_LANE
            || lane
                .windows(2)
                .any(|pair| pair[0].end_minute() > pair[1].start_minute)
        {
            return Err(AppError::InvalidInput(
                "Keep blocks in each planter lane separate (at most twelve per lane)".into(),
            ));
        }
    }
    Ok(())
}

/// Reuse the built-in hive-to-field path, then check saved images around a
/// single in-field interaction. An empty program ID selects the harvest key.
#[derive(Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct PlanterFieldRoute {
    pub ready_image_id: Option<u64>,
    pub result_image_id: Option<u64>,
}

impl PlanterFieldRoute {
    fn valid_images(&self, required: bool) -> bool {
        let valid_id = |id| (1..=u64::from(u32::MAX)).contains(&id);
        [self.ready_image_id, self.result_image_id]
            .into_iter()
            .all(|id| id.map_or(!required, valid_id))
            && (self.ready_image_id.is_none() || self.ready_image_id != self.result_image_id)
    }
}

#[derive(Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum CollectionCategory {
    Dispenser,
    BugRun,
    Quest,
    Buff,
    MemoryMatch,
    #[default]
    Misc,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct Collection {
    pub id: String,
    pub name: String,
    pub category: CollectionCategory,
    pub program_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub builtin: Option<String>,
    pub interval_minutes: u32,
    pub next_due_at: i64,
    pub enabled: bool,
}
impl Default for Collection {
    fn default() -> Self {
        Self {
            id: uuid::Uuid::new_v4().to_string(),
            name: "Collection".into(),
            category: CollectionCategory::Misc,
            program_id: String::new(),
            builtin: None,
            interval_minutes: 60,
            next_due_at: 0,
            enabled: false,
        }
    }
}
pub const BUILTIN_COLLECTION_KEYS: [&str; 31] = [
    "honeydis",
    "treatdis",
    "clock",
    "blueberrydis",
    "strawberrydis",
    "coconutdis",
    "gluedis",
    "royaljellydis",
    "robopass",
    "antpass",
    "windshrine",
    "stickerstack",
    "stickerprinter",
    "honeystorm",
    "blender",
    "candles",
    "feast",
    "gingerbread",
    "lidart",
    "samovar",
    "snowmachine",
    "stockings",
    "wreath",
    "normalmm",
    "megamm",
    "nightmm",
    "extrememm",
    "wintermm",
    "honeylb",
    "gummybeacon",
    "rbpdelevel",
];
impl Collection {
    pub fn builtin_key(&self) -> Option<&str> {
        self.builtin.as_deref()
    }
}
impl BssProfile {
    pub fn validate(&self) -> Result<()> {
        self.validate_configuration(true)
    }
    /// Existing editor drafts keep incompatible routines so they can be
    /// disabled or changed. Save, transfer and playback still use `validate`.
    pub fn validate_for_editing(&self) -> Result<()> {
        self.validate_configuration(false)
    }
    fn validate_configuration(&self, enforce_travel_mode: bool) -> Result<()> {
        if self.field_defaults.len() > FIELDS.len() {
            return Err(AppError::InvalidInput(
                "Save at most seventeen gathering field defaults".into(),
            ));
        }
        let mut default_fields = std::collections::HashSet::new();
        let default_shared = BssProfile {
            loops: 1,
            automatic_navigation: self.automatic_navigation,
            ..BssProfile::default()
        };
        for saved in &self.field_defaults {
            if saved.id.trim().is_empty() || saved.id.len() > 128 {
                return Err(AppError::InvalidInput(
                    "Saved field defaults need a nonempty card ID of at most 128 bytes".into(),
                ));
            }
            if !default_fields.insert(&saved.field) {
                return Err(AppError::InvalidInput(
                    "Save only one default for each gathering field".into(),
                ));
            }
            // Defaults are dormant field settings. Their validation must not
            // inherit active jobs or repetition rules from the live profile,
            // and route existence is checked only when a default is applied.
            saved
                .profile(&default_shared)
                .validate_configuration(enforce_travel_mode)?;
        }
        if !self.field_rotation.is_empty() {
            if self.field_rotation.len() > 16 {
                return Err(AppError::InvalidInput(
                    "Use at most sixteen gathering fields".into(),
                ));
            }
            let mut ids = std::collections::HashSet::new();
            for card in &self.field_rotation {
                if card.id.trim().is_empty() || card.id.len() > 128 || !ids.insert(&card.id) {
                    return Err(AppError::InvalidInput(
                        "Each gathering field needs a unique card ID".into(),
                    ));
                }
                if !self.automatic_navigation
                    && self.field_rotation.len() > 1
                    && (card.route_program_id.as_deref().is_none_or(str::is_empty)
                        || card.return_program_id.as_deref().is_none_or(str::is_empty))
                {
                    return Err(AppError::InvalidInput(format!(
                        "{} needs both hive-to-field and field-to-hive routes before starting field rotation",
                        card.field
                    )));
                }
                card.profile(self)
                    .validate_configuration(enforce_travel_mode)?;
            }
            return Ok(());
        }
        if let Some(calibration) = &self.movement {
            if self.effective_movement {
                calibration.validate_effective()?;
            } else {
                calibration.validate()?;
            }
        }
        self.conversion_policy()
            .validate()
            .map_err(|error| AppError::InvalidInput(error.to_string()))?;
        if !FIELDS.contains(&self.field.as_str())
            || !["rectangle", "snake", "stationary", "script"].contains(&self.pattern.as_str())
            || !(1..=3600).contains(&self.gather_seconds)
            || !(50..=10_000).contains(&self.move_ms)
            || !(1..=20).contains(&self.rows)
            || self.loops > 100_000
            || self.convert_seconds > 600
            || !self.backpack_threshold.is_finite()
            || !(0.0..=1.0).contains(&self.backpack_threshold)
        {
            return Err(AppError::InvalidInput(
                "Choose a valid BSS field, pattern, and timing".into(),
            ));
        }
        if !(1..=MAX_FIELD_OFFSET_STUDS).contains(&self.field_offset_studs) {
            return Err(AppError::InvalidInput(format!(
                "Gather field offset must be a whole number from 1 to {MAX_FIELD_OFFSET_STUDS} studs"
            )));
        }
        if !self.script_alignment.is_finite()
            || !(-200.0..=200.0).contains(&self.script_alignment)
            || self.script_start_yaw > 7
        {
            return Err(AppError::InvalidInput(
                "Script patterns need alignment −200–200 studs and starting camera direction 0–7"
                    .into(),
            ));
        }
        if let Some(script) = &self.script_pattern
            && (script.name.trim().is_empty()
                || script.name.len() > 128
                || script.source.is_empty()
                || script.source.len() > 256 * 1024)
        {
            return Err(AppError::InvalidInput(
                "Choose a named Lua pattern smaller than 256 KiB".into(),
            ));
        }
        if self.pattern == "script"
            && (self.script_pattern.is_none() || self.pattern_rotation != 0 || self.pattern_invert)
        {
            return Err(AppError::InvalidInput(
                "Choose a script pattern and use its own camera directions before gathering".into(),
            ));
        }
        let dimension_range = if self.pattern == "script" {
            0.1..=100.0
        } else {
            0.25..=10.0
        };
        let repetition_limit = if self.pattern == "script" { 1000 } else { 20 };
        if !self.pattern_width.is_finite()
            || !dimension_range.contains(&self.pattern_width)
            || !self.pattern_length.is_finite()
            || !dimension_range.contains(&self.pattern_length)
            || !(1..=repetition_limit).contains(&self.pattern_repetitions)
            || ![0, 90, 180, 270].contains(&self.pattern_rotation)
        {
            return Err(AppError::InvalidInput(
                "Pattern width and length must be 0.25–10×, repetitions 1–20, and rotation 0, 90, 180, or 270 degrees".into(),
            ));
        }
        if self
            .sprinkler_slot
            .is_some_and(|slot| !(1..=9).contains(&slot))
            || self.consumables.len() > hotbar::MAX_RULES
        {
            return Err(AppError::InvalidInput(
                "Choose a sprinkler hotbar slot from 1–9 and at most eight consumable rules".into(),
            ));
        }
        let mut consumable_ids = std::collections::HashSet::new();
        for rule in &self.consumables {
            if rule.id.is_empty()
                || rule.id.len() > 128
                || !consumable_ids.insert(&rule.id)
                || !(1..=9).contains(&rule.slot)
                || !(1..=86_400).contains(&rule.interval_seconds)
            {
                return Err(AppError::InvalidInput(
                    "Each consumable needs a unique rule ID, hotbar slot 1–9, and interval 1–86400 seconds".into(),
                ));
            }
        }
        let (pattern_ms, interrupted) = if self.pattern == "script" {
            let budget = self.gather_seconds as u64 * 1000;
            let compiled = self.compile_script(1, self.script_start_yaw, Some(budget))?;
            (compiled.duration_ms as u32, compiled.interrupted)
        } else {
            (self.gathering_pattern()?.1, false)
        };
        if pattern_ms > self.gather_seconds * 1000 && !interrupted {
            return Err(AppError::InvalidInput(format!(
                "Gathering time is too short to move through one complete pattern batch ({} ms). Increase gathering time to at least {} seconds, or reduce pattern dimensions, rows, repetitions, or movement duration",
                pattern_ms,
                pattern_ms.div_ceil(1000)
            )));
        }
        validate_planter_layout(&self.planters)?;
        let mut ids = std::collections::HashSet::new();
        for planter in &self.planters {
            if planter.id.trim().is_empty()
                || !ids.insert(&planter.id)
                || planter.id.len() > 128
                || planter.name.len() > 128
                || planter.program_id.len() > 128
                || !(1..=43_200).contains(&planter.interval_minutes)
                || !(0..=MAX_SCHEDULE_TIME).contains(&planter.next_due_at)
                || ((planter.enabled || planter.builtin.is_some())
                    && !FIELDS.contains(&planter.field.as_str()))
            {
                return Err(AppError::InvalidInput(
                    "Each planter needs a unique slot, a valid field and an interval".into(),
                ));
            }
            if let Some(builtin) = &planter.builtin {
                if !builtin.valid_images(planter.enabled) {
                    return Err(AppError::InvalidInput(
                        "Built-in planter paths need two different saved images: ready and result"
                            .into(),
                    ));
                }
            } else if planter.enabled && planter.program_id.trim().is_empty() {
                return Err(AppError::InvalidInput(
                    "Choose a recorded planter routine".into(),
                ));
            }
            if enforce_travel_mode && planter.enabled {
                match (self.automatic_navigation, planter.builtin.is_some()) {
                    (false, true) => return Err(AppError::InvalidInput(
                        "Enable automatic travel in Game settings to use built-in planter paths"
                            .into(),
                    )),
                    (true, false) => return Err(AppError::InvalidInput(
                        "Recorded hive-to-hive planter routines need recorded travel mode. Choose a built-in field path or disable the routine."
                            .into(),
                    )),
                    _ => {}
                }
            }
        }
        if self.collections.len() > 16 {
            return Err(AppError::InvalidInput(
                "Use at most sixteen collection routines per account".into(),
            ));
        }
        let mut collection_ids = std::collections::HashSet::new();
        let mut builtin_targets = std::collections::HashSet::new();
        for collection in &self.collections {
            if collection.id.trim().is_empty()
                || collection.id.len() > 128
                || !collection_ids.insert(&collection.id)
                || collection.name.trim().is_empty()
                || collection.name.len() > 128
                || collection.program_id.len() > 128
                || !(1..=43_200).contains(&collection.interval_minutes)
                || !(0..=8_640_000_000_000_000).contains(&collection.next_due_at)
                || collection.builtin_key().is_some_and(|key| {
                    !BUILTIN_COLLECTION_KEYS.contains(&key)
                        || !collection.program_id.is_empty()
                        || collection.interval_minutes < 60
                        || (collection.enabled && !builtin_targets.insert(key))
                })
                || (collection.enabled
                    && if collection.builtin.is_some() {
                        enforce_travel_mode && !self.automatic_navigation
                    } else {
                        (enforce_travel_mode && self.automatic_navigation)
                            || collection.program_id.trim().is_empty()
                    })
            {
                return Err(AppError::InvalidInput("Each collection needs a unique ID, name, valid interval, and either a supported automatic routine or an account-owned recorded route matching the travel mode. Enable each automatic target once.".into()));
            }
        }
        let has_outbound = self
            .route_program_id
            .as_deref()
            .is_some_and(|id| !id.is_empty());
        let has_return = self
            .return_program_id
            .as_deref()
            .is_some_and(|id| !id.is_empty());
        if !self.automatic_navigation && self.loops != 1 && has_outbound != has_return {
            return Err(AppError::InvalidInput(
                "Repeated gathering needs both outbound and return routes so each cycle starts at the same calibrated position".into(),
            ));
        }
        if !self.automatic_navigation
            && self.pattern == "script"
            && self.loops != 1
            && self.backpack_template_id.is_some_and(|id| id > 0)
            && (!has_outbound || !has_return)
        {
            return Err(AppError::InvalidInput("Continuous script gathering with backpack checks needs outbound and return routes to restore its starting position after an early return.".into()));
        }
        if !self.automatic_navigation
            && (self.convert_seconds > 0
                || self
                    .planters
                    .iter()
                    .any(|planter| planter.enabled && planter.builtin.is_none())
                || self
                    .collections
                    .iter()
                    .any(|collection| collection.enabled && collection.builtin.is_none()))
            && (!has_outbound || !has_return)
        {
            return Err(AppError::InvalidInput("Record the hive-to-field and field-to-hive routes before enabling conversion, planter, or collection routines. Every scheduled routine must start and finish at the calibrated hive position.".into()));
        }
        Ok(())
    }
    pub fn validate_collection_routes(&self, account_id: &str, records: &[Value]) -> Result<()> {
        if !self.field_rotation.is_empty() {
            for card in &self.field_rotation {
                card.profile(self)
                    .validate_collection_routes(account_id, records)?;
            }
            return Ok(());
        }
        for id in [
            self.route_program_id.as_deref(),
            self.return_program_id.as_deref(),
        ]
        .into_iter()
        .flatten()
        .filter(|id| !id.is_empty() && !self.automatic_navigation)
        {
            calibrated_route(id, account_id, records)?;
        }
        for collection in self
            .collections
            .iter()
            .filter(|collection| collection.enabled && collection.builtin.is_none())
        {
            find_collection_program(&collection.program_id, account_id, records)?;
        }
        for planter in self.planters.iter().filter(|planter| planter.enabled) {
            if let Some(builtin) = &planter.builtin {
                for id in [builtin.ready_image_id, builtin.result_image_id] {
                    planter_image(id, records)?;
                }
                if !planter.program_id.is_empty() {
                    find_planter_field_program(&planter.program_id, account_id, records)?;
                }
            } else {
                find_collection_program(&planter.program_id, account_id, records)?;
            }
        }
        Ok(())
    }
    fn conversion_policy(&self) -> ConversionPolicy {
        ConversionPolicy {
            min_gather_ms: self.minimum_gather_seconds as u64 * 1000,
            max_gather_ms: self.gather_seconds as u64 * 1000,
            ..ConversionPolicy::default()
        }
    }

    /// Offset from the built-in route endpoint, in arrival-camera directions.
    /// Both legs use the same calibration and neither changes the camera.
    fn field_position_walks(&self) -> Result<(Vec<Action>, Vec<Action>)> {
        if !self.automatic_navigation || self.pattern == "script" {
            // Recorded routes and scripts keep their authored anchors. Retain
            // the card's saved choice for when it uses a supported mode again.
            return Ok((Vec::new(), Vec::new()));
        }
        let Some((heading, diagonal)) = self.field_position.heading() else {
            return Ok((Vec::new(), Vec::new()));
        };
        let mut distance = f64::from(self.field_offset_studs);
        if diagonal {
            distance *= std::f64::consts::SQRT_2;
        }
        let calibration = self.movement.unwrap_or_default();
        let walk = |direction| {
            if self.effective_movement {
                macro_motion::walk_effective(direction, distance, &calibration)
            } else {
                macro_motion::walk(direction, distance, &calibration)
            }
        };
        Ok((walk(heading)?, walk(heading.oriented(180, false)?)?))
    }

    /// Independently constructed closed geometry. Each batch returns to its
    /// commanded starting anchor before image checks or hotbar use are allowed.
    fn gathering_pattern(&self) -> Result<(Vec<Action>, u32)> {
        if self.pattern == "script" {
            let compiled = self.compile_script(1, self.script_start_yaw, None)?;
            return Ok((compiled.actions, compiled.duration_ms as u32));
        }
        let mut legs = Vec::new();
        match self.pattern.as_str() {
            "stationary" => return Ok((Vec::new(), 0)),
            "snake" => {
                for row in 0..self.rows {
                    legs.push((
                        if row % 2 == 0 {
                            Direction::Right
                        } else {
                            Direction::Left
                        },
                        self.pattern_width,
                    ));
                    if row + 1 < self.rows {
                        legs.push((Direction::Forward, self.pattern_length));
                    }
                }
                if self.rows % 2 == 1 {
                    legs.push((Direction::Left, self.pattern_width));
                }
                legs.extend(std::iter::repeat_n(
                    (Direction::Back, self.pattern_length),
                    self.rows.saturating_sub(1) as usize,
                ));
            }
            _ => legs.extend([
                (Direction::Right, self.pattern_width),
                (Direction::Forward, self.pattern_length),
                (Direction::Left, self.pattern_width),
                (Direction::Back, self.pattern_length),
            ]),
        }
        let mut pass = Vec::new();
        for (direction, scale) in legs {
            let direction = direction.oriented(self.pattern_rotation, self.pattern_invert)?;
            let actions = if let Some(calibration) = &self.movement {
                if self.effective_movement {
                    macro_motion::walk_effective(
                        direction,
                        calibration.leg_studs * scale,
                        calibration,
                    )?
                } else {
                    macro_motion::walk(direction, calibration.leg_studs * scale, calibration)?
                }
            } else {
                macro_motion::walk_for_ms(
                    direction,
                    (self.move_ms as f64 * scale).round().max(1.0) as u32,
                    0,
                )?
            };
            pass.extend(actions);
        }
        let duration_ms =
            pass.iter().map(|action| action.duration_ms).sum::<u32>() * self.pattern_repetitions;
        let mut actions = Vec::with_capacity(pass.len() * self.pattern_repetitions as usize);
        for _ in 0..self.pattern_repetitions {
            actions.extend(pass.iter().cloned());
        }
        Ok((actions, duration_ms))
    }
    fn compile_script(
        &self,
        iteration: u32,
        start_yaw: u8,
        interrupt_after_ms: Option<u64>,
    ) -> Result<super::macro_patterns::CompiledPattern> {
        let script = self
            .script_pattern
            .as_ref()
            .ok_or_else(|| AppError::InvalidInput("Choose a script pattern first".into()))?;
        let calibration = self.movement.unwrap_or_default();
        let compiled = super::macro_patterns::compile(
            &script.source,
            &super::macro_patterns::CompileSettings {
                effective_movement: self.effective_movement,
                speed_studs_per_second: calibration.speed_studs_per_second,
                key_delay_ms: calibration.key_delay_ms,
                width: Some(self.pattern_width),
                length: Some(self.pattern_length),
                repetitions: Some(self.pattern_repetitions),
                alignment: Some(self.script_alignment),
                iteration,
                start_yaw,
                high_alignment: self.script_high_alignment,
                camera_taps: self.script_camera_taps,
                allow_drift_fallback: true,
                interrupt_after_ms,
            },
        )?;
        if interrupt_after_ms.is_some_and(|deadline| {
            compiled.interrupted && compiled.duration_ms > deadline.saturating_add(15_000)
        }) {
            return Err(AppError::InvalidInput("The pattern takes more than 15 seconds to finish after its interrupt checkpoint. Increase gather time or shorten its cleanup path.".into()));
        }
        Ok(compiled)
    }
    pub fn cycle(
        &self,
        account_id: &str,
        records: &[Value],
        position: (i32, i32),
    ) -> Result<Program> {
        self.plan_cycle(account_id, records, position, None, &[])
            .map(|(program, _)| program)
    }
    pub fn plan_cycle(
        &self,
        account_id: &str,
        records: &[Value],
        position: (i32, i32),
        script_progress: Option<ScriptProgress>,
        remaining_hotbar_ms: &[u32],
    ) -> Result<(Program, Option<ScriptProgress>)> {
        self.validate()?;
        if let Some(first) = self.field_rotation.first() {
            return first.profile(self).plan_cycle(
                account_id,
                records,
                position,
                script_progress,
                remaining_hotbar_ms,
            );
        }
        let carry_script = !self.automatic_navigation
            && self.pattern == "script"
            && self.route_program_id.as_deref().is_none_or(str::is_empty)
            && self.return_program_id.as_deref().is_none_or(str::is_empty);
        let mut fingerprint = Sha256::new();
        if let Some(script) = &self.script_pattern {
            fingerprint.update(script.source.as_bytes());
        }
        fingerprint.update(self.field.as_bytes());
        fingerprint.update([self.script_start_yaw]);
        let fingerprint: [u8; 32] = fingerprint.finalize().into();
        let script_progress = script_progress.filter(|_| carry_script);
        if script_progress.is_some_and(|progress| progress.fingerprint != fingerprint) {
            return Err(AppError::InvalidInput("The script or its starting position changed. Stop and start again from the calibrated position.".into()));
        }
        let (enter_position, leave_position) = self.field_position_walks()?;
        let mut actions = Vec::new();
        append_route(
            &mut actions,
            self.route_program_id.as_deref(),
            account_id,
            records,
        )?;
        // Automatic navigation plays this after arrival and any Shift Lock
        // setup. Plant the sprinkler and start the tool at the selected spot.
        actions.extend(enter_position);
        if let Some(slot) = self.sprinkler_slot {
            append_hotbar_tap(&mut actions, slot);
        }
        // Native playback pulses left mouse within the existing waits, not
        // between them. It doesn't add time or split calibrated movement.
        if self.tool_clicks {
            actions.push(Action {
                tool_click_boundary: Some(ToolClickBoundary::Begin),
                x: position.0,
                y: position.1,
                ..Action::default()
            });
        }
        let gather_start = actions.len();
        let mut budget = self.gather_seconds * 1000;
        let initial_budget = budget;
        let mut entry_tap_ms = 0;
        let policy = self.conversion_policy();
        let (pattern, pattern_ms) = if self.pattern == "script" {
            (Vec::new(), 0)
        } else {
            self.gathering_pattern()?
        };
        let mut script_iteration = script_progress.map_or(1, |progress| progress.iteration);
        let initial_script_iteration = script_iteration;
        let mut script_yaw = script_progress.map_or(self.script_start_yaw, |progress| progress.yaw);
        let mut script_exhausted = false;
        let mut wall_aligned_script = false;
        let mut automatic_return = super::macro_path_integrity::AnchorReturn::default();
        let script_planning_started = std::time::Instant::now();
        let rules: Vec<_> = self
            .consumables
            .iter()
            .filter(|rule| rule.enabled)
            .collect();
        let mut next_consumable_ms: Vec<_> = rules
            .iter()
            .enumerate()
            .map(|(index, rule)| {
                remaining_hotbar_ms
                    .get(index)
                    .copied()
                    .unwrap_or(rule.interval_seconds * 1000)
            })
            .collect();
        let mut image_checks = Vec::new();
        while budget > 0 {
            if self.pattern == "script"
                && (script_iteration.saturating_sub(initial_script_iteration) > 1000
                    || script_planning_started.elapsed() > std::time::Duration::from_secs(5))
            {
                return Err(AppError::InvalidInput("Script planning reached its limit. Shorten gathering time or use a longer pattern pass.".into()));
            }
            if !rules.is_empty() {
                append_gather_checkpoint(&mut actions, initial_budget - budget + entry_tap_ms);
            }
            // Built-in passes close at their Gather starting point before
            // the backpack check can branch to cleanup.
            if let Some(template) = self.backpack_template_id.filter(|id| {
                *id > 0 && policy.allows_backpack_conversion((initial_budget - budget) as u64)
            }) {
                image_checks.push(actions.len());
                actions.push(Action {
                    kind: "ifImage".into(),
                    template_id: template,
                    threshold: self.backpack_threshold,
                    invert: true,
                    ..Action::default()
                });
            }
            let entry = budget == initial_budget;
            for (index, (rule, next_due)) in rules.iter().zip(&mut next_consumable_ms).enumerate() {
                let elapsed = initial_budget - budget + entry_tap_ms;
                let due = if entry {
                    *next_due == 0
                } else {
                    elapsed >= *next_due
                };
                if due && budget >= hotbar::TAP_MS {
                    actions.push(Action {
                        key: 29 + rule.slot,
                        duration_ms: hotbar::TAP_MS,
                        gather_timing: Some(GatherTiming::HotbarTap(index as u8)),
                        ..Action::default()
                    });
                    if entry {
                        // A carried, already-due tap must not displace the
                        // first full movement pass in a tightly sized Gather.
                        entry_tap_ms += hotbar::TAP_MS;
                    } else {
                        budget -= hotbar::TAP_MS;
                    }
                    // Do not burst through missed uses after a long pattern.
                    *next_due =
                        initial_budget - budget + entry_tap_ms + rule.interval_seconds * 1000;
                }
            }
            let scripted = if self.pattern == "script" && !script_exhausted && budget > 0 {
                Some(self.compile_script(script_iteration, script_yaw, Some(budget as u64))?)
            } else {
                None
            };
            let scripted = scripted.filter(|compiled| {
                let fits = compiled.duration_ms <= budget as u64 || compiled.interrupted;
                if !fits {
                    script_exhausted = true;
                }
                fits
            });
            if let Some(mut compiled) = scripted {
                if compiled.duration_ms == 0 {
                    return Err(AppError::InvalidInput(
                        "The script pattern generated no timed actions".into(),
                    ));
                }
                if self.automatic_navigation {
                    if compiled.uses_wall_align {
                        wall_aligned_script = true;
                        compiled.duration_ms += automatic_return.finish_yaw_only(
                            &mut compiled.actions,
                            &self.movement.unwrap_or_default(),
                        )?;
                    } else {
                        compiled.duration_ms += automatic_return.finish_pass(
                            &mut compiled.actions,
                            &self.movement.unwrap_or_default(),
                        )?;
                    }
                    compiled.final_yaw = 0;
                }
                actions.extend(compiled.actions);
                budget = budget.saturating_sub(compiled.duration_ms as u32);
                script_yaw = compiled.final_yaw;
                script_iteration = script_iteration.saturating_add(1);
            } else if self.pattern != "script" && !pattern.is_empty() && budget >= pattern_ms {
                actions.extend(pattern.iter().cloned());
                budget -= pattern_ms;
            } else if budget > 0 {
                let elapsed_ms = initial_budget - budget + entry_tap_ms;
                let next_due = next_consumable_ms
                    .iter()
                    .filter(|due| **due > elapsed_ms)
                    .map(|due| *due - elapsed_ms)
                    .min()
                    .unwrap_or(1000);
                let duration = budget.min(1000).min(next_due);
                actions.push(Action {
                    duration_ms: duration,
                    ..Action::default()
                });
                budget -= duration;
            }
            if actions.len() + leave_position.len() > GATHER_ACTION_BUDGET {
                return Err(AppError::InvalidInput("The gathering pattern exceeds the action budget. Increase movement duration or shorten the gathering period.".into()));
            }
        }
        if actions.len() == gather_start {
            return Err(AppError::InvalidInput(
                "No gathering actions were generated".into(),
            ));
        }
        if !rules.is_empty() {
            append_gather_checkpoint(&mut actions, initial_budget + entry_tap_ms);
        }
        // Early backpack exits must not credit the skipped Gather time.
        let cleanup = actions.len();
        for index in image_checks {
            actions[index].skip_count = (cleanup - index - 1) as u32;
        }
        if self.tool_clicks {
            actions.push(Action {
                tool_click_boundary: Some(ToolClickBoundary::End),
                ..Action::default()
            });
        }
        // Timed and backpack exits retrace the offset with the tool off.
        // Native must finish this batch before authored hive return.
        actions.extend(leave_position);
        append_route(
            &mut actions,
            self.return_program_id.as_deref(),
            account_id,
            records,
        )?;
        if self.convert_seconds > 0 {
            actions.push(Action {
                kind: "keyDown".into(),
                key: 8,
                ..Action::default()
            });
            actions.push(Action {
                duration_ms: 80,
                ..Action::default()
            });
            actions.push(Action {
                kind: "keyUp".into(),
                key: 8,
                ..Action::default()
            });
            actions.push(Action {
                duration_ms: self.convert_seconds * 1000,
                ..Action::default()
            });
        }
        let mut extra = HashMap::new();
        if wall_aligned_script {
            extra.insert("allowWallAlignedAnchor".into(), json!(true));
        }
        let program = Program {
            version: 2,
            id: format!("bss:{account_id}"),
            name: format!("Gathering · {}", self.field),
            description: "Calibrated BSS gathering cycle".into(),
            actions,
            speed: 1.0,
            loops: 1,
            account_id: Some(account_id.into()),
            extra,
        };
        program.validate()?;
        let progress = carry_script.then_some(ScriptProgress {
            iteration: script_iteration,
            yaw: script_yaw,
            fingerprint,
        });
        Ok((program, progress))
    }
}

fn append_gather_checkpoint(actions: &mut Vec<Action>, elapsed_ms: u32) {
    actions.push(Action {
        gather_timing: Some(GatherTiming::Checkpoint(elapsed_ms)),
        ..Action::default()
    });
}

fn append_hotbar_tap(actions: &mut Vec<Action>, slot: u32) {
    // USB HID keyboard usage 30 is physical 1; usages 31–38 are physical 2–9.
    let key = 29 + slot;
    actions.push(Action {
        kind: "keyDown".into(),
        key,
        ..Action::default()
    });
    actions.push(Action {
        duration_ms: hotbar::TAP_MS,
        ..Action::default()
    });
    actions.push(Action {
        kind: "keyUp".into(),
        key,
        ..Action::default()
    });
}

pub fn find_program(id: &str, account_id: &str, records: &[Value]) -> Result<Program> {
    let value = records
        .iter()
        .find(|record| record.get("kind").is_none() && record["id"] == id)
        .ok_or_else(|| AppError::InvalidInput(format!("Recorded routine {id} was not found")))?;
    let program = super::macros::migrate(value.clone())?;
    if program
        .account_id
        .as_ref()
        .is_some_and(|id| id != account_id)
    {
        return Err(AppError::PermissionDenied(
            "The recorded route belongs to another account".into(),
        ));
    }
    Ok(program)
}

pub fn find_collection_program(id: &str, account_id: &str, records: &[Value]) -> Result<Program> {
    let program = find_program(id, account_id, records)?;
    if program.account_id.as_deref() != Some(account_id) {
        return Err(AppError::PermissionDenied(
            "Assign the scheduled route to this account before using it".into(),
        ));
    }
    if program.loops != 1 || (program.speed - 1.0).abs() > f64::EPSILON {
        return Err(AppError::InvalidInput(
            "Scheduled routes must use exactly one pass at playback speed 1×".into(),
        ));
    }
    validate_route_inputs(&program)?;
    Ok(program)
}

pub fn find_planter_field_program(
    id: &str,
    account_id: &str,
    records: &[Value],
) -> Result<Program> {
    let program = find_collection_program(id, account_id, records)?;
    let actions = &program.actions;
    if actions.len() > 256
        || actions
            .iter()
            .map(|action| u64::from(action.delay_ms) + u64::from(action.duration_ms))
            .sum::<u64>()
            > 20_000
        || !actions
            .iter()
            .any(|action| matches!(action.kind.as_str(), "keyDown" | "mouseDown"))
        || actions.iter().any(|action| match action.kind.as_str() {
            "wait" | "mouseMove" | "scroll" => false,
            "keyDown" | "keyUp" => !matches!(action.key, 8 | 30..=38),
            "mouseDown" | "mouseUp" => action.key != 1,
            _ => true,
        })
    {
        return Err(AppError::InvalidInput("Record only the planter interaction at the field (E, hotbar keys, left clicks or inventory scrolling; up to 20 seconds). Use recorded travel for complete hive-to-hive routines.".into()));
    }
    Ok(program)
}

pub fn planter_image(id: Option<u64>, records: &[Value]) -> Result<Template> {
    let mut matches = records.iter().filter(|record| {
        record["kind"] == "template"
            && id.is_some_and(|id| record["template"]["id"].as_u64() == Some(id))
    });
    let record = matches.next().ok_or_else(|| {
        AppError::InvalidInput("Save and select both images for the built-in planter path".into())
    })?;
    if matches.next().is_some() {
        return Err(AppError::RecoveryRequired(
            "Saved image template IDs conflict".into(),
        ));
    }
    let template: Template = serde_json::from_value(record["template"].clone())?;
    template.validate()?;
    if template.width < 32 || template.height < 10 {
        return Err(AppError::InvalidInput("Planter images must show an entire, distinct label or indicator (at least 32 × 10 pixels), not just the E key".into()));
    }
    Ok(template)
}
fn append_route(
    actions: &mut Vec<Action>,
    id: Option<&str>,
    account_id: &str,
    records: &[Value],
) -> Result<()> {
    let Some(id) = id.filter(|id| !id.is_empty()) else {
        return Ok(());
    };
    let program = calibrated_route(id, account_id, records)?;
    actions.extend(program.actions);
    Ok(())
}
fn calibrated_route(id: &str, account_id: &str, records: &[Value]) -> Result<Program> {
    let program = find_program(id, account_id, records)?;
    if (program.speed - 1.0).abs() > f64::EPSILON || program.loops != 1 {
        return Err(AppError::InvalidInput(
            "Save calibrated routes at playback speed 1× and exactly one pass before using them for BSS".into(),
        ));
    }
    validate_route_inputs(&program)?;
    Ok(program)
}

#[derive(Clone, Copy, Default, PartialEq, Eq)]
struct RouteInputState {
    keys: [u64; 4],
    buttons: u8,
}

fn validate_route_inputs(program: &Program) -> Result<()> {
    let mut state = RouteInputState::default();
    let mut boundaries = Vec::with_capacity(program.actions.len() + 1);
    boundaries.push(state);
    for action in &program.actions {
        let changed = match action.kind.as_str() {
            "keyDown" => {
                let word = &mut state.keys[(action.key / 64) as usize];
                let mask = 1u64 << (action.key % 64);
                let changed = *word & mask == 0;
                *word |= mask;
                changed
            }
            "keyUp" => {
                let word = &mut state.keys[(action.key / 64) as usize];
                let mask = 1u64 << (action.key % 64);
                let changed = *word & mask != 0;
                *word &= !mask;
                changed
            }
            "mouseDown" => {
                let mask = 1u8 << (action.key - 1);
                let changed = state.buttons & mask == 0;
                state.buttons |= mask;
                changed
            }
            "mouseUp" => {
                let mask = 1u8 << (action.key - 1);
                let changed = state.buttons & mask != 0;
                state.buttons &= !mask;
                changed
            }
            _ => true,
        };
        if !changed {
            return Err(AppError::InvalidInput(format!(
                "Route {} needs matching key/button-down and key/button-up events before it can be embedded in a BSS cycle",
                program.name
            )));
        }
        boundaries.push(state);
    }
    if state != RouteInputState::default() {
        return Err(AppError::InvalidInput(format!(
            "Route {} ends with held inputs. Release every key and mouse button before using it as a BSS route",
            program.name
        )));
    }
    for (index, action) in program.actions.iter().enumerate() {
        if action.kind == "ifImage"
            && boundaries[index + 1] != boundaries[index + 1 + action.skip_count as usize]
        {
            return Err(AppError::InvalidInput(format!(
                "An image branch in route {} skips a key/button edge. Keep each route branch's held inputs balanced",
                program.name
            )));
        }
    }
    Ok(())
}
pub fn profile_record(account_id: &str, profile: &BssProfile) -> Value {
    json!({"kind":"bssProfile","accountId":account_id,"profile":profile})
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum ScheduleKind {
    Planter,
    Collection,
}

/// Accept the original planter outbox shape as well as generalized job records.
pub fn completion_job(update: &Value) -> Option<(ScheduleKind, &str)> {
    let kind = match update.get("jobKind").and_then(Value::as_str) {
        Some("planter") => ScheduleKind::Planter,
        Some("collection") => ScheduleKind::Collection,
        None if update.get("jobKind").is_none() && update["planterId"].is_string() => {
            ScheduleKind::Planter
        }
        _ => return None,
    };
    let id = update["jobId"].as_str().or_else(|| {
        (kind == ScheduleKind::Planter)
            .then(|| update["planterId"].as_str())
            .flatten()
    })?;
    if id.is_empty()
        || (kind == ScheduleKind::Planter
            && update["planterId"]
                .as_str()
                .is_some_and(|legacy| legacy != id))
    {
        return None;
    }
    if kind == ScheduleKind::Collection
        && !update["builtin"].is_null()
        && (!update["builtin"]
            .as_str()
            .is_some_and(|key| BUILTIN_COLLECTION_KEYS.contains(&key))
            || update["programId"] != ""
            || !update["intervalMinutes"]
                .as_u64()
                .is_some_and(|minutes| (60..=43_200).contains(&minutes)))
    {
        return None;
    }
    Some((kind, id))
}

pub fn same_completion_job(left: &Value, right: &Value) -> bool {
    let Some((kind, id)) = completion_job(left) else {
        return false;
    };
    if completion_job(right) != Some((kind, id)) || left["accountId"] != right["accountId"] {
        return false;
    }
    let context = match kind {
        ScheduleKind::Planter => "field",
        ScheduleKind::Collection => "category",
    };
    ["programId", context, "intervalMinutes", "enabled"]
        .iter()
        .all(|key| left[*key] == right[*key])
        && left["builtin"] == right["builtin"]
        && (kind != ScheduleKind::Planter || left["rotation"] == right["rotation"])
}

impl ScheduleKind {
    fn profile_key(self) -> &'static str {
        match self {
            Self::Planter => "planters",
            Self::Collection => "collections",
        }
    }
}

/// Build the same compare-and-swap deadline for live reads, saves and outbox
/// acknowledgements. A block move/resize is an edit even if its end is unchanged.
fn completion_deadlines(kind: ScheduleKind, job: &Value, update: &Value) -> Option<(i64, i64)> {
    // Completion belongs to the executed target. Disabling, categorizing or
    // renaming it does not undo the work; changing its target or explicitly
    // rescheduling its timer does take precedence over this completion.
    if job["programId"] != update["programId"]
        || job["builtin"] != update["builtin"]
        || match kind {
            ScheduleKind::Planter => {
                job["field"] != update["field"] || job["rotation"] != update["rotation"]
            }
            ScheduleKind::Collection => false,
        }
    {
        return None;
    }
    let previous = update["previousDueAt"].as_i64().filter(|time| *time >= 0)?;
    let captured_next = update["nextDueAt"].as_i64().filter(|time| *time >= 0)?;
    let completed_at = match update.get("completedAt") {
        Some(value) => Some(value.as_i64().filter(|time| *time >= 0)?),
        None => None,
    };
    let next = if kind == ScheduleKind::Planter && !job["rotation"].is_null() {
        let block = PlanterRotation::deserialize(&job["rotation"]).ok()?;
        if !block.contains_deadline(previous) {
            return None;
        }
        let next = block.next_visit(completed_at?.max(previous))?;
        (captured_next == next).then_some(next)?
    } else {
        match completed_at {
            Some(at) => {
                let interval = job["intervalMinutes"]
                    .as_i64()
                    .filter(|minutes| (1..=43_200).contains(minutes))?;
                at.saturating_add(interval * MINUTE_MS)
            }
            // Legacy records have no trustworthy completion timestamp.
            None if job["intervalMinutes"] == update["intervalMinutes"] => captured_next,
            None => return None,
        }
    };
    (next > previous).then_some((previous, next))
}

pub fn merge_schedule_completion(records: &mut [Value], update: &Value) -> bool {
    let Some((kind, id)) = completion_job(update) else {
        return false;
    };
    let Some(record) = records.iter_mut().find(|record| {
        record["kind"] == "bssProfile" && record["accountId"] == update["accountId"]
    }) else {
        return false;
    };
    let Some(job) = record["profile"][kind.profile_key()]
        .as_array_mut()
        .and_then(|jobs| jobs.iter_mut().find(|job| job["id"] == id))
    else {
        return false;
    };
    let Some((previous, next)) = completion_deadlines(kind, job, update) else {
        return false;
    };
    if job["nextDueAt"].as_i64() != Some(previous) {
        return false;
    }
    job["nextDueAt"] = json!(next);
    true
}

/// Recognize a durable completion, including one already saved by a profile
/// edit before the outbox writer acquired storage. A different reschedule is
/// not an acknowledgement of this completion's coalesced continuation.
pub fn schedule_completion_due_at(records: &[Value], update: &Value) -> Option<i64> {
    let (kind, id) = completion_job(update)?;
    let job = records.iter().find(|record| {
        record["kind"] == "bssProfile" && record["accountId"] == update["accountId"]
    })?["profile"][kind.profile_key()]
    .as_array()?
    .iter()
    .find(|job| job["id"] == id)?;
    let (_, expected) = completion_deadlines(kind, job, update)?;
    (job["nextDueAt"].as_i64()? == expected).then_some(expected)
}

pub fn merge_planter_completion(records: &mut [Value], update: &Value) {
    merge_schedule_completion(records, update);
}

/// Timers observed when the editor draft was opened. Configuration and timer
/// changes are separate: an unchanged draft timer must not rewind a completed
/// runtime, while an explicit reschedule still takes effect.
#[derive(Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ScheduleBaseline {
    #[serde(default)]
    pub planters: Vec<Planter>,
    #[serde(default)]
    pub collections: Vec<Collection>,
}
fn same_collection_target(left: &Collection, right: &Collection) -> bool {
    left.id == right.id && left.program_id == right.program_id && left.builtin == right.builtin
}
pub fn merge_draft_schedule(
    draft: &mut BssProfile,
    live: &BssProfile,
    baseline: Option<&ScheduleBaseline>,
) -> Result<()> {
    if let Some(base) = baseline {
        validate_planter_layout(&base.planters)?;
        if base.collections.len() > 16 {
            return Err(AppError::InvalidInput(
                "Invalid Macro schedule baseline".into(),
            ));
        }
    }
    for job in &mut draft.planters {
        let rescheduled = baseline
            .and_then(|base| base.planters.iter().find(|saved| saved.id == job.id))
            .is_some_and(|saved| {
                saved.rotation != job.rotation
                    || (saved.same_target(job) && saved.next_due_at != job.next_due_at)
            });
        if !rescheduled
            && let Some(current) = live
                .planters
                .iter()
                .find(|current| current.same_target(job))
        {
            job.next_due_at = current.next_due_at;
        }
    }
    for job in &mut draft.collections {
        let rescheduled = baseline
            .and_then(|base| {
                base.collections
                    .iter()
                    .find(|saved| same_collection_target(saved, job))
            })
            .is_some_and(|saved| saved.next_due_at != job.next_due_at);
        if !rescheduled
            && let Some(current) = live
                .collections
                .iter()
                .find(|current| same_collection_target(current, job))
        {
            job.next_due_at = current.next_due_at;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rotation_job(lane: u8, start_minute: u32, duration_minutes: u32) -> Planter {
        let block = PlanterRotation {
            lane,
            start_minute,
            duration_minutes,
        };
        Planter {
            field: "Clover".into(),
            rotation: Some(block),
            next_due_at: block.next_visit(0).unwrap(),
            ..Planter::default()
        }
    }

    #[test]
    fn rotation_layout_keeps_legacy_lanes_and_rejects_invalid_slots_and_deadlines() {
        let profile = BssProfile {
            planters: vec![
                Planter::default(),
                rotation_job(1, 0, 120),
                rotation_job(1, 120, 15),
                rotation_job(3, 0, 1440),
            ],
            ..BssProfile::default()
        };
        profile.validate().unwrap();
        let value = serde_json::to_value(&profile).unwrap();
        assert!(value["planters"][0].get("rotation").is_none());
        assert_eq!(value["planters"][2]["rotation"]["startMinute"], 120);
        let restored: BssProfile = serde_json::from_value(value).unwrap();
        restored.validate().unwrap();

        let mut invalid = profile.clone();
        invalid.planters[2] = rotation_job(1, 105, 30);
        assert!(invalid.validate().is_err());
        let mut invalid = profile.clone();
        invalid.planters.push(Planter::default());
        assert!(invalid.validate().is_err());
        let mut invalid = profile.clone();
        invalid.planters[2].next_due_at += 1;
        assert!(invalid.validate().is_err());
        for block in [
            PlanterRotation {
                lane: 0,
                start_minute: 0,
                duration_minutes: 15,
            },
            PlanterRotation {
                lane: 4,
                start_minute: 0,
                duration_minutes: 15,
            },
            PlanterRotation {
                lane: 1,
                start_minute: 1,
                duration_minutes: 15,
            },
            PlanterRotation {
                lane: 1,
                start_minute: 0,
                duration_minutes: 0,
            },
            PlanterRotation {
                lane: 1,
                start_minute: 1425,
                duration_minutes: 30,
            },
        ] {
            let mut invalid = profile.clone();
            invalid.planters[2].rotation = Some(block);
            assert!(invalid.validate_for_editing().is_err());
        }
        let mut invalid = profile;
        invalid.planters = (0..13)
            .map(|index| rotation_job(1, 15 * index, 15))
            .collect();
        assert!(invalid.validate().is_err());
    }

    #[test]
    fn daily_rotation_deadline_stays_anchored_and_skips_missed_repetitions() {
        let job = rotation_job(1, 60, 90);
        let first = 150 * MINUTE_MS;
        let block = job.rotation.unwrap();
        assert_eq!(block.next_visit(first - 1), Some(first));
        assert_eq!(block.next_visit(first), Some(DAY_MS + first));
        assert_eq!(
            job.deadline_after_completion(first - 1),
            Some(DAY_MS + first)
        );
        assert_eq!(
            job.deadline_after_completion(3 * DAY_MS + first + 10),
            Some(4 * DAY_MS + first)
        );
        let midnight = rotation_job(1, 1425, 15).rotation.unwrap();
        assert_eq!(midnight.next_visit(DAY_MS - 1), Some(DAY_MS));
        assert_eq!(midnight.next_visit(DAY_MS), Some(2 * DAY_MS));
        assert_eq!(midnight.next_visit(MAX_SCHEDULE_TIME), None);
    }

    #[test]
    fn draft_merge_preserves_runtime_rotation_unless_the_block_or_occurrence_was_edited() {
        let mut profile = BssProfile {
            planters: vec![rotation_job(1, 60, 30)],
            ..BssProfile::default()
        };
        let base = ScheduleBaseline {
            planters: profile.planters.clone(),
            collections: vec![],
        };
        let first = profile.planters[0].next_due_at;
        let mut live = profile.clone();
        live.planters[0].next_due_at = first + DAY_MS;
        profile.planters[0].name = "Renamed".into();
        merge_draft_schedule(&mut profile, &live, Some(&base)).unwrap();
        assert_eq!(profile.planters[0].next_due_at, first + DAY_MS);
        profile.planters[0].next_due_at = first + 2 * DAY_MS;
        merge_draft_schedule(&mut profile, &live, Some(&base)).unwrap();
        assert_eq!(profile.planters[0].next_due_at, first + 2 * DAY_MS);
        // Same endpoint, but moving the start and duration changes the block.
        profile.planters[0].next_due_at = first;
        let edited = PlanterRotation {
            lane: 1,
            start_minute: 45,
            duration_minutes: 45,
        };
        profile.planters[0].rotation = Some(edited);
        live.planters[0].rotation = Some(edited);
        merge_draft_schedule(&mut profile, &live, Some(&base)).unwrap();
        assert_eq!(profile.planters[0].next_due_at, first);
    }
    #[test]
    fn observed_buff_speed_is_internal_and_survives_pattern_return_planning() {
        use crate::services::{macro_navigation_buffs::MovementBuffs, macro_path_integrity};
        let buffs = MovementBuffs {
            haste_stacks: 10,
            haste_plus: true,
            oil: true,
            smoothie: true,
            coconut_haste: true,
            bear: true,
        };
        for base_speed in [32.0, 200.0] {
            let movement = MovementCalibration {
                speed_studs_per_second: buffs.effective_speed(base_speed).unwrap(),
                key_delay_ms: 0,
                ..MovementCalibration::default()
            };
            assert!(movement.speed_studs_per_second > 200.0);
            for pattern in ["rectangle", "script"] {
                let mut profile = BssProfile {
                    automatic_navigation: true,
                    pattern: pattern.into(),
                    gather_seconds: 1,
                    movement: Some(movement),
                    script_pattern: (pattern == "script").then(|| ScriptPattern {
                        name: "Boosted diagonal".into(),
                        source: "KeyDown(Key.Forward) KeyDown(Key.Right) Sleep(1) KeyUp(Key.Right) KeyUp(Key.Forward) Sleep(100)".into(),
                    }),
                    ..BssProfile::default()
                };
                assert!(profile.validate().is_err());
                profile.effective_movement = true;
                let program = profile.cycle("test", &[], (0, 0)).unwrap();
                macro_path_integrity::validate_closed(&program, &movement).unwrap();
                let saved = serde_json::to_value(&profile).unwrap();
                assert!(saved.get("effectiveMovement").is_none());
                let restored: BssProfile = serde_json::from_value(saved).unwrap();
                assert!(!restored.effective_movement);
                assert!(restored.validate().is_err());
            }
        }
    }
    #[test]
    fn automatic_collections_validate_source_mode_interval_and_unique_enabled_targets() {
        let job = Collection {
            builtin: Some("honeydis".into()),
            enabled: true,
            ..Collection::default()
        };
        let mut profile = BssProfile {
            automatic_navigation: true,
            collections: vec![job.clone()],
            ..BssProfile::default()
        };
        profile.validate().unwrap();
        profile.validate_collection_routes("account", &[]).unwrap();
        for key in BUILTIN_COLLECTION_KEYS {
            profile.collections[0].builtin = Some(key.into());
            profile.validate().unwrap();
        }
        profile.automatic_navigation = false;
        assert!(profile.validate().is_err());
        profile.validate_for_editing().unwrap();
        profile.collections[0].enabled = false;
        profile.validate().unwrap(); // dormant mode-specific settings survive
        profile.automatic_navigation = true;
        profile.collections[0] = job.clone();
        let mut duplicate = job.clone();
        duplicate.id = "another".into();
        profile.collections.push(duplicate);
        assert!(profile.validate().is_err());
        profile.collections[1].enabled = false;
        profile.validate().unwrap();
        profile.collections.truncate(1);
        for (builtin, program, interval) in [
            ("not_a_builtin", "", 60),
            ("honeydis", "recorded", 60),
            ("honeydis", "", 59),
        ] {
            profile.collections[0].builtin = Some(builtin.into());
            profile.collections[0].program_id = program.into();
            profile.collections[0].interval_minutes = interval;
            assert!(profile.validate().is_err());
            assert!(profile.validate_for_editing().is_err());
        }
        profile.collections[0] = Collection {
            program_id: "recorded".into(),
            enabled: true,
            ..Collection::default()
        };
        assert!(profile.validate().is_err());
    }
    #[test]
    fn collection_attempt_updates_cannot_advance_a_changed_builtin_target() {
        let job = Collection {
            id: "collection".into(),
            builtin: Some("honeydis".into()),
            enabled: true,
            ..Collection::default()
        };
        let profile = BssProfile {
            automatic_navigation: true,
            collections: vec![job],
            ..BssProfile::default()
        };
        let mut records = vec![profile_record("account", &profile)];
        let attempt = json!({
            "jobKind":"collection", "jobId":"collection", "accountId":"account",
            "builtin":"honeydis", "programId":"", "category":"misc",
            "intervalMinutes":60, "enabled":true, "previousDueAt":0, "nextDueAt":3_600_000,
        });
        assert!(completion_job(&attempt).is_some());
        let mut other = attempt.clone();
        other["builtin"] = json!("clock");
        assert!(!same_completion_job(&attempt, &other));
        merge_schedule_completion(&mut records, &other);
        assert_eq!(records[0]["profile"]["collections"][0]["nextDueAt"], 0);
        merge_schedule_completion(&mut records, &attempt);
        assert_eq!(
            records[0]["profile"]["collections"][0]["nextDueAt"],
            3_600_000
        );
        for key in ["not_a_builtin", ""] {
            other["builtin"] = json!(key);
            assert!(completion_job(&other).is_none());
        }
        other["builtin"] = json!("clock");
        other["programId"] = json!("recorded");
        assert!(completion_job(&other).is_none());
        other["programId"] = json!("");
        other["intervalMinutes"] = json!(1);
        assert!(completion_job(&other).is_none());
    }
    #[test]
    fn script_gathering_advances_iteration_and_preserves_first_pass_only_inputs() {
        let source = "SetName('Iteration') if Pattern.Iteration == 1 then KeyDown(Key.Forward) Sleep(100) KeyUp(Key.Forward) else KeyDown(Key.Right) Sleep(100) KeyUp(Key.Right) end Sleep(900)";
        let profile = BssProfile {
            pattern: "script".into(),
            script_pattern: Some(ScriptPattern {
                name: "Iteration".into(),
                source: source.into(),
            }),
            gather_seconds: 3,
            movement: Some(MovementCalibration {
                key_delay_ms: 0,
                ..MovementCalibration::default()
            }),
            ..BssProfile::default()
        };
        let program = profile.cycle("account", &[], (100, 100)).unwrap();
        assert_eq!(
            program
                .actions
                .iter()
                .filter(|action| action.kind == "keyDown" && action.key == 26)
                .count(),
            1
        );
        assert_eq!(
            program
                .actions
                .iter()
                .filter(|action| action.kind == "keyDown" && action.key == 7)
                .count(),
            2
        );
        assert_eq!(
            program
                .actions
                .iter()
                .map(|action| action.duration_ms as u64 + action.delay_ms as u64)
                .sum::<u64>(),
            3000
        );
        let (_, progress) = profile
            .plan_cycle("account", &[], (100, 100), None, &[])
            .unwrap();
        let (next, _) = profile
            .plan_cycle("account", &[], (100, 100), progress, &[])
            .unwrap();
        assert!(
            !next
                .actions
                .iter()
                .any(|action| action.kind == "keyDown" && action.key == 26)
        );
        assert_eq!(
            next.actions
                .iter()
                .filter(|action| action.kind == "keyDown" && action.key == 7)
                .count(),
            3
        );
        let mut changed = profile.clone();
        changed.script_start_yaw = 2;
        assert!(
            changed
                .plan_cycle("account", &[], (100, 100), progress, &[])
                .is_err()
        );
    }
    #[test]
    fn script_interrupt_checkpoints_finish_and_release_inputs_within_a_gather_cycle() {
        let source = "SetName('Interrupt') KeyDown(Key.Forward) while not Pattern.Interrupt do Sleep(100) end KeyUp(Key.Forward)";
        let profile = BssProfile {
            pattern: "script".into(),
            script_pattern: Some(ScriptPattern {
                name: "Interrupt".into(),
                source: source.into(),
            }),
            gather_seconds: 1,
            movement: Some(MovementCalibration {
                key_delay_ms: 0,
                ..MovementCalibration::default()
            }),
            ..BssProfile::default()
        };
        let program = profile.cycle("account", &[], (100, 100)).unwrap();
        assert!(
            program
                .actions
                .iter()
                .any(|action| action.kind == "keyUp" && action.key == 26)
        );
        assert_eq!(
            program
                .actions
                .iter()
                .map(|action| action.duration_ms as u64 + action.delay_ms as u64)
                .sum::<u64>(),
            1000
        );
    }
    #[test]
    fn gathering_has_balanced_inputs_and_capacity_branch_lands_at_cleanup() {
        let profile = BssProfile {
            convert_seconds: 0,
            gather_seconds: 1,
            move_ms: 100,
            backpack_template_id: Some(7),
            ..BssProfile::default()
        };
        let p = profile.cycle("account", &[], (400, 300)).unwrap();
        let index = p.actions.iter().position(|a| a.kind == "ifImage").unwrap();
        let landing = index + 1 + p.actions[index].skip_count as usize;
        assert_eq!(
            p.actions[landing].tool_click_boundary,
            Some(ToolClickBoundary::End)
        );
        assert!(p.actions[index].invert);
        let downs = p.actions.iter().filter(|a| a.kind == "keyDown").count();
        let ups = p.actions.iter().filter(|a| a.kind == "keyUp").count();
        assert_eq!(downs, ups);
    }
    #[test]
    fn conversion_requires_both_routes() {
        assert!(
            BssProfile {
                convert_seconds: 30,
                ..BssProfile::default()
            }
            .cycle("account", &[], (400, 300))
            .is_err()
        );
    }
    #[test]
    fn repeated_gathering_cannot_repeat_a_route_from_the_wrong_anchor() {
        for loops in [0, 2] {
            for (route_program_id, return_program_id) in [
                (Some("outbound".into()), None),
                (None, Some("return".into())),
            ] {
                let profile = BssProfile {
                    loops,
                    route_program_id,
                    return_program_id,
                    ..BssProfile::default()
                };
                let error = profile.validate().unwrap_err().to_string();
                assert!(error.contains("same calibrated position"));
            }
        }
        BssProfile {
            loops: 1,
            route_program_id: Some("outbound".into()),
            ..BssProfile::default()
        }
        .validate()
        .unwrap();
    }
    #[test]
    fn backpack_checks_honor_minimum_gathering_and_land_on_cleanup() {
        let profile = BssProfile {
            pattern: "stationary".into(),
            gather_seconds: 10,
            minimum_gather_seconds: 3,
            backpack_template_id: Some(7),
            ..BssProfile::default()
        };
        let program = profile.cycle("account", &[], (400, 300)).unwrap();
        let mut elapsed_ms = 0;
        let mut checks = 0;
        for (index, action) in program.actions.iter().enumerate() {
            if action.kind == "ifImage" {
                assert!(elapsed_ms >= 3000);
                assert_eq!(
                    program.actions[index + 1 + action.skip_count as usize].tool_click_boundary,
                    Some(ToolClickBoundary::End)
                );
                checks += 1;
            }
            elapsed_ms += action.delay_ms + action.duration_ms;
        }
        assert_eq!(elapsed_ms, 10_000);
        assert_eq!(checks, 7);
    }
    #[test]
    fn calibrated_pattern_accounts_for_key_delay_and_finishes_at_its_anchor() {
        let profile = BssProfile {
            gather_seconds: 2,
            movement: Some(MovementCalibration::default()),
            ..BssProfile::default()
        };
        let program = profile.cycle("account", &[], (400, 300)).unwrap();
        let duration: u32 = program
            .actions
            .iter()
            .map(|action| action.duration_ms)
            .sum();
        assert_eq!(duration, 2000);
        let keys: Vec<_> = program
            .actions
            .iter()
            .filter(|action| action.kind == "keyDown")
            .map(|action| action.key)
            .collect();
        // Four 250 ms legs plus four 50 ms delays form one closed cycle.
        // The remaining 800 ms must wait instead of starting a partial cycle.
        assert_eq!(keys, [7, 26, 4, 22]);
        assert_eq!(program.actions[program.actions.len() - 2].duration_ms, 800);
    }
    #[test]
    fn moving_profiles_reject_budgets_that_would_only_wait() {
        for profile in [
            BssProfile {
                gather_seconds: 1,
                ..BssProfile::default()
            },
            BssProfile {
                gather_seconds: 1,
                movement: Some(MovementCalibration::default()),
                ..BssProfile::default()
            },
            BssProfile {
                pattern: "snake".into(),
                gather_seconds: 2,
                ..BssProfile::default()
            },
            BssProfile {
                gather_seconds: 3,
                pattern_repetitions: 2,
                ..BssProfile::default()
            },
        ] {
            let error = profile
                .cycle("account", &[], (400, 300))
                .unwrap_err()
                .to_string();
            assert!(error.contains("too short to move"), "{error}");
            assert!(error.contains("complete pattern batch"), "{error}");
        }
        let stationary = BssProfile {
            pattern: "stationary".into(),
            gather_seconds: 1,
            ..BssProfile::default()
        }
        .cycle("account", &[], (400, 300))
        .unwrap();
        assert!(
            !stationary
                .actions
                .iter()
                .any(|action| action.kind == "keyDown")
        );
    }
    #[test]
    fn scaled_oriented_repeated_batches_emit_real_different_input() {
        let profile = BssProfile {
            gather_seconds: 3,
            move_ms: 100,
            pattern_width: 2.0,
            pattern_length: 3.0,
            pattern_repetitions: 2,
            pattern_rotation: 90,
            pattern_invert: true,
            backpack_template_id: Some(7),
            ..BssProfile::default()
        };
        let program = profile.cycle("account", &[], (400, 300)).unwrap();
        let keys: Vec<_> = program
            .actions
            .iter()
            .filter(|action| action.kind == "keyDown")
            .map(|action| action.key)
            .collect();
        assert_eq!(keys, [26, 7, 22, 4, 26, 7, 22, 4]);
        let waits: Vec<_> = program
            .actions
            .iter()
            .filter(|action| action.kind == "wait" && action.tool_click_boundary.is_none())
            .map(|action| action.duration_ms)
            .collect();
        assert_eq!(waits, [200, 300, 200, 300, 200, 300, 200, 300, 1000]);
        assert_eq!(
            program
                .actions
                .iter()
                .filter(|action| action.kind == "ifImage")
                .count(),
            2
        );
        assert_closed_gathering(&program);
    }
    #[test]
    fn scaled_calibration_includes_delay_for_each_repeated_leg() {
        let profile = BssProfile {
            gather_seconds: 6,
            movement: Some(MovementCalibration::default()),
            pattern_width: 2.0,
            pattern_length: 3.0,
            pattern_repetitions: 2,
            ..BssProfile::default()
        };
        let (pattern, duration) = profile.gathering_pattern().unwrap();
        assert_eq!(duration, 5400);
        assert_eq!(
            pattern
                .iter()
                .filter(|action| action.kind == "keyDown")
                .count(),
            8
        );
        let program = profile.cycle("account", &[], (400, 300)).unwrap();
        assert_eq!(
            program
                .actions
                .iter()
                .map(|action| action.duration_ms)
                .sum::<u32>(),
            6000
        );
        assert_eq!(program.actions[program.actions.len() - 2].duration_ms, 600);
        assert_closed_gathering(&program);
    }
    #[test]
    fn every_scaled_snake_orientation_preserves_the_anchor_at_branches() {
        for rows in 1..=4 {
            for pattern_rotation in [0, 90, 180, 270] {
                for pattern_invert in [false, true] {
                    let program = BssProfile {
                        pattern: "snake".into(),
                        rows,
                        gather_seconds: 10,
                        move_ms: 100,
                        pattern_width: 1.25,
                        pattern_length: 0.75,
                        pattern_repetitions: 2,
                        pattern_rotation,
                        pattern_invert,
                        backpack_template_id: Some(7),
                        ..BssProfile::default()
                    }
                    .cycle("account", &[], (400, 300))
                    .unwrap();
                    assert_closed_gathering(&program);
                }
            }
        }
    }
    fn assert_closed_gathering(program: &Program) {
        let mut held = std::collections::HashSet::new();
        let mut position = (0i64, 0i64);
        for (index, action) in program.actions.iter().enumerate() {
            if action.tool_click_boundary == Some(ToolClickBoundary::End) {
                assert!(held.is_empty());
                assert_eq!(position, (0, 0));
            }
            match action.kind.as_str() {
                "keyDown" => {
                    assert!(held.insert(action.key));
                }
                "keyUp" => {
                    assert!(held.remove(&action.key));
                }
                "wait" => {
                    let duration = action.duration_ms as i64;
                    position.0 +=
                        duration * (i64::from(held.contains(&7)) - i64::from(held.contains(&4)));
                    position.1 +=
                        duration * (i64::from(held.contains(&26)) - i64::from(held.contains(&22)));
                }
                "ifImage" => {
                    assert!(held.is_empty());
                    assert_eq!(position, (0, 0));
                    assert_eq!(
                        program.actions[index + 1 + action.skip_count as usize].tool_click_boundary,
                        Some(ToolClickBoundary::End)
                    );
                }
                _ => {}
            }
        }
        assert!(held.is_empty());
        assert_eq!(position, (0, 0));
    }
    #[test]
    fn sprinkler_and_consumables_use_physical_hotbar_slots_with_balanced_edges() {
        let program = BssProfile {
            pattern: "stationary".into(),
            gather_seconds: 5,
            sprinkler_slot: Some(9),
            consumables: vec![
                HotbarConsumable {
                    slot: 3,
                    interval_seconds: 1,
                    enabled: true,
                    ..HotbarConsumable::default()
                },
                HotbarConsumable {
                    slot: 4,
                    interval_seconds: 1,
                    enabled: false,
                    ..HotbarConsumable::default()
                },
            ],
            backpack_template_id: Some(7),
            ..BssProfile::default()
        }
        .cycle("account", &[], (400, 300))
        .unwrap();
        assert_eq!(
            (&*program.actions[0].kind, program.actions[0].key),
            ("keyDown", 38)
        );
        assert_eq!(
            (&*program.actions[2].kind, program.actions[2].key),
            ("keyUp", 38)
        );
        assert_eq!(
            program.actions[3].tool_click_boundary,
            Some(ToolClickBoundary::Begin)
        );
        let mut elapsed = 0;
        let mut uses = Vec::new();
        for action in &program.actions {
            if matches!(action.gather_timing, Some(GatherTiming::HotbarTap(_))) {
                assert_eq!(action.key, 32);
                uses.push(elapsed - hotbar::TAP_MS);
            }
            elapsed += action.duration_ms;
        }
        assert_eq!(uses, [1000, 2080, 3160, 4240]);
        assert_eq!(elapsed, 5080);
        assert_closed_gathering(&program);
    }
    #[test]
    fn consumables_wait_for_whole_patterns_and_do_not_burst_missed_intervals() {
        let program = BssProfile {
            gather_seconds: 6,
            consumables: vec![HotbarConsumable {
                slot: 1,
                interval_seconds: 1,
                enabled: true,
                ..HotbarConsumable::default()
            }],
            backpack_template_id: Some(7),
            ..BssProfile::default()
        }
        .cycle("account", &[], (400, 300))
        .unwrap();
        let mut elapsed = 0;
        let mut uses = Vec::new();
        for action in &program.actions {
            if action.gather_timing == Some(GatherTiming::HotbarTap(0)) {
                assert_eq!(action.key, 30);
                uses.push(elapsed);
            }
            elapsed += action.duration_ms;
        }
        assert_eq!(uses, [2800, 5680]);
        assert_eq!(elapsed, 6000);
        assert_closed_gathering(&program);
    }
    #[test]
    fn an_already_due_hotbar_tap_does_not_displace_the_only_full_pattern() {
        let profile = BssProfile {
            gather_seconds: 3,
            move_ms: 750,
            consumables: vec![HotbarConsumable {
                enabled: true,
                ..HotbarConsumable::default()
            }],
            ..BssProfile::default()
        };
        let (pattern, duration) = profile.gathering_pattern().unwrap();
        assert_eq!(duration, 3000);
        let (program, _) = profile
            .plan_cycle("account", &[], (100, 100), None, &[0])
            .unwrap();
        let tap = program
            .actions
            .iter()
            .position(|action| action.gather_timing == Some(GatherTiming::HotbarTap(0)))
            .unwrap();
        assert_eq!(program.actions[tap + 1..tap + 1 + pattern.len()], pattern);
        assert!(program.actions.iter().any(|action| {
            action.gather_timing == Some(GatherTiming::Checkpoint(3000 + hotbar::TAP_MS))
        }));
        assert_closed_gathering(&program);
    }
    #[test]
    fn pattern_and_hotbar_limits_reject_invalid_configuration() {
        for profile in [
            BssProfile {
                pattern_width: f64::NAN,
                ..BssProfile::default()
            },
            BssProfile {
                pattern_width: 0.0,
                ..BssProfile::default()
            },
            BssProfile {
                pattern_length: 10.1,
                ..BssProfile::default()
            },
            BssProfile {
                pattern_repetitions: 0,
                ..BssProfile::default()
            },
            BssProfile {
                pattern_repetitions: 21,
                ..BssProfile::default()
            },
            BssProfile {
                pattern_rotation: 45,
                ..BssProfile::default()
            },
            BssProfile {
                sprinkler_slot: Some(0),
                ..BssProfile::default()
            },
            BssProfile {
                sprinkler_slot: Some(10),
                ..BssProfile::default()
            },
        ] {
            assert!(profile.validate().is_err());
        }
        for rule in [
            HotbarConsumable {
                slot: 0,
                ..HotbarConsumable::default()
            },
            HotbarConsumable {
                slot: 10,
                ..HotbarConsumable::default()
            },
            HotbarConsumable {
                interval_seconds: 0,
                ..HotbarConsumable::default()
            },
            HotbarConsumable {
                interval_seconds: 86_401,
                ..HotbarConsumable::default()
            },
        ] {
            assert!(
                BssProfile {
                    consumables: vec![rule],
                    ..BssProfile::default()
                }
                .validate()
                .is_err()
            );
        }
        let duplicate = HotbarConsumable::default();
        assert!(
            BssProfile {
                consumables: vec![duplicate.clone(), duplicate],
                ..BssProfile::default()
            }
            .validate()
            .is_err()
        );
        assert!(
            BssProfile {
                consumables: (0..9).map(|_| HotbarConsumable::default()).collect(),
                ..BssProfile::default()
            }
            .validate()
            .is_err()
        );
    }
    #[test]
    fn gathering_still_rejects_excessive_generated_actions() {
        let error = BssProfile {
            gather_seconds: 3600,
            move_ms: 50,
            ..BssProfile::default()
        }
        .cycle("account", &[], (400, 300))
        .unwrap_err()
        .to_string();
        assert!(error.contains("action budget"));
    }
    #[test]
    fn default_and_partial_profiles_are_valid_without_routes() {
        BssProfile::default().validate().unwrap();
        let imported: BssProfile = serde_json::from_value(json!({"field":"Clover"})).unwrap();
        imported.validate().unwrap();
        assert_eq!(imported.convert_seconds, 0);
        assert_eq!(imported.pattern_width, 1.0);
        assert_eq!(imported.pattern_length, 1.0);
        assert_eq!(imported.pattern_repetitions, 1);
        assert_eq!(imported.pattern_rotation, 0);
        assert!(!imported.pattern_invert);
        assert!(imported.sprinkler_slot.is_none());
        assert!(imported.consumables.is_empty());
    }
    fn route(actions: Vec<Action>) -> Program {
        Program {
            version: 2,
            id: "route".into(),
            name: "Calibrated route".into(),
            description: String::new(),
            actions,
            speed: 1.0,
            loops: 1,
            account_id: Some("account".into()),
            extra: HashMap::new(),
        }
    }
    #[test]
    fn embedded_routes_cannot_leak_held_keys_or_buttons() {
        for action in [
            Action {
                kind: "keyDown".into(),
                key: 26,
                ..Action::default()
            },
            Action {
                kind: "mouseDown".into(),
                key: 1,
                ..Action::default()
            },
        ] {
            let program = route(vec![action]);
            let profile = BssProfile {
                loops: 1,
                route_program_id: Some(program.id.clone()),
                ..BssProfile::default()
            };
            assert!(
                profile
                    .cycle("account", &[json!(program)], (400, 300))
                    .is_err()
            );
        }
    }
    #[test]
    fn image_route_branches_must_preserve_input_ownership() {
        let down = Action {
            kind: "keyDown".into(),
            key: 26,
            ..Action::default()
        };
        let up = Action {
            kind: "keyUp".into(),
            key: 26,
            ..Action::default()
        };
        let branch = Action {
            kind: "ifImage".into(),
            template_id: 1,
            skip_count: 1,
            ..Action::default()
        };
        let unsafe_route = route(vec![down.clone(), branch, up.clone()]);
        unsafe_route.validate().unwrap();
        assert!(validate_route_inputs(&unsafe_route).is_err());
        let balanced_route = route(vec![
            Action {
                kind: "ifImage".into(),
                template_id: 1,
                skip_count: 2,
                ..Action::default()
            },
            down,
            up,
        ]);
        balanced_route.validate().unwrap();
        validate_route_inputs(&balanced_route).unwrap();
    }
    #[test]
    fn invalid_planter_intervals_rejected() {
        let mut profile = BssProfile {
            convert_seconds: 0,
            ..BssProfile::default()
        };
        profile.planters.push(Planter {
            interval_minutes: 0,
            ..Planter::default()
        });
        assert!(profile.validate().is_err());
        for timestamp in [-1, 8_640_000_000_000_001, 9_007_199_254_740_991] {
            profile.planters[0].interval_minutes = 120;
            profile.planters[0].next_due_at = timestamp;
            assert!(profile.validate().is_err());
        }
        profile.planters[0].next_due_at = 8_640_000_000_000_000;
        assert!(profile.validate().is_ok());
    }

    fn collection_profile() -> BssProfile {
        BssProfile {
            route_program_id: Some("outbound".into()),
            return_program_id: Some("inbound".into()),
            collections: vec![Collection {
                id: "collect".into(),
                name: "Blue dispenser".into(),
                program_id: "route".into(),
                category: CollectionCategory::Dispenser,
                enabled: true,
                ..Collection::default()
            }],
            ..BssProfile::default()
        }
    }

    #[test]
    fn old_profiles_default_to_no_collections_and_collection_records_are_bounded() {
        assert!(
            serde_json::from_value::<BssProfile>(json!({}))
                .unwrap()
                .collections
                .is_empty()
        );
        collection_profile().validate().unwrap();
        for change in 0..9 {
            let mut profile = collection_profile();
            match change {
                0 => profile.collections[0].id.clear(),
                1 => profile.collections[0].name = " ".into(),
                2 => profile.collections[0].interval_minutes = 0,
                3 => profile.collections[0].interval_minutes = 43_201,
                4 => profile.collections[0].next_due_at = -1,
                5 => profile.collections[0].program_id.clear(),
                6 => profile.collections.push(profile.collections[0].clone()),
                7 => {
                    profile.collections = (0..17)
                        .map(|i| Collection {
                            id: i.to_string(),
                            ..Collection::default()
                        })
                        .collect();
                }
                _ => profile.return_program_id = None,
            }
            assert!(profile.validate().is_err());
        }
        assert!(
            serde_json::from_value::<Collection>(json!({"category":"autonomousQuest"})).is_err()
        );
    }

    #[test]
    fn collection_routes_require_exact_account_one_pass_and_balanced_input_paths() {
        let valid = route(vec![Action::default()]);
        assert!(find_collection_program("route", "account", &[json!(valid)]).is_ok());
        for change in 0..6 {
            let mut invalid = valid.clone();
            match change {
                0 => invalid.account_id = Some("other".into()),
                1 => invalid.account_id = None,
                2 => invalid.loops = 2,
                3 => invalid.speed = 2.0,
                4 => {
                    invalid.actions = vec![Action {
                        kind: "keyDown".into(),
                        key: 26,
                        ..Action::default()
                    }]
                }
                _ => {
                    invalid.actions = vec![Action {
                        kind: "mouseUp".into(),
                        key: 1,
                        ..Action::default()
                    }]
                }
            }
            assert!(find_collection_program("route", "account", &[json!(invalid)]).is_err());
        }
    }

    #[test]
    fn collection_completion_is_durable_idempotent_and_preserves_other_profile_changes() {
        use super::super::{config::ConfigStore, paths::AppPaths};
        let directory = tempfile::tempdir().unwrap();
        let paths = AppPaths {
            data: directory.path().join("data"),
            roblox_logs: directory.path().join("logs"),
            legacy_configs: vec![],
            isolated: true,
        };
        let update = json!({"jobKind":"collection","jobId":"collect","accountId":"account","programId":"route","category":"dispenser","intervalMinutes":60,"enabled":true,"previousDueAt":0,"nextDueAt":3_601_000});
        let mut records = vec![profile_record("account", &collection_profile())];
        records[0]["profile"]["field"] = json!("Pepper");
        records[0]["profile"]["collections"][0]["name"] = json!("Renamed dispenser");
        merge_schedule_completion(&mut records, &update);
        assert_eq!(
            records[0]["profile"]["collections"][0]["nextDueAt"],
            3_601_000
        );
        assert_eq!(
            records[0]["profile"]["collections"][0]["name"],
            "Renamed dispenser"
        );
        assert_eq!(records[0]["profile"]["field"], "Pepper");
        let first = records.clone();
        merge_schedule_completion(&mut records, &update);
        assert_eq!(records, first);
        ConfigStore::open(paths.clone())
            .unwrap()
            .write("macros", json!(records))
            .unwrap();
        let saved = ConfigStore::open(paths).unwrap().read("macros").unwrap();
        assert_eq!(
            saved[0]["profile"]["collections"][0]["nextDueAt"],
            3_601_000
        );
    }

    #[test]
    fn stale_collection_completions_cannot_overwrite_rescheduling_route_or_account_edits() {
        let update = json!({"jobKind":"collection","jobId":"collect","accountId":"account","programId":"route","category":"dispenser","intervalMinutes":60,"enabled":true,"previousDueAt":0,"nextDueAt":3_601_000});
        for (key, value) in [
            ("nextDueAt", json!(9000)),
            ("programId", json!("new-route")),
            ("intervalMinutes", json!(90)),
        ] {
            let mut records = vec![profile_record("account", &collection_profile())];
            records[0]["profile"]["collections"][0][key] = value;
            let unchanged = records.clone();
            merge_schedule_completion(&mut records, &update);
            assert_eq!(records, unchanged);
        }
        let mut records = vec![profile_record("other", &collection_profile())];
        let unchanged = records.clone();
        merge_schedule_completion(&mut records, &update);
        assert_eq!(records, unchanged);
        let mut unknown = update;
        unknown["jobKind"] = json!("unknown");
        merge_schedule_completion(&mut records, &unknown);
        assert_eq!(records, unchanged);
    }
    #[test]
    fn completed_targets_keep_cooldowns_through_scheduling_edits() {
        for (kind, list, target) in [
            ("planter", "planters", "field"),
            ("collection", "collections", "builtin"),
        ] {
            let mut update = json!({"jobKind":kind,"jobId":"job","accountId":"account",
                "programId":"route","field":"Clover","builtin":null,"category":"dispenser",
                "intervalMinutes":60,"enabled":true,"previousDueAt":0,
                "nextDueAt":3_601_000,"completedAt":1000});
            let job = json!({"id":"job","programId":"route","field":"Clover","builtin":null,
                "category":"misc","name":"Renamed","intervalMinutes":90,"enabled":false,"nextDueAt":0});
            let mut record = json!({"kind":"bssProfile","accountId":"account","profile":{}});
            record["profile"][list] = json!([job]);
            let original = record.clone();
            let mut records = vec![record];
            assert!(merge_schedule_completion(&mut records, &update));
            assert_eq!(records[0]["profile"][list][0]["nextDueAt"], 5_401_000);
            assert_eq!(records[0]["profile"][list][0]["enabled"], false);
            assert_eq!(records[0]["profile"][list][0]["category"], "misc");
            for (key, value) in [("nextDueAt", json!(9000)), (target, json!("changed"))] {
                let mut records = vec![original.clone()];
                records[0]["profile"][list][0][key] = value;
                let unchanged = records.clone();
                assert!(!merge_schedule_completion(&mut records, &update));
                assert_eq!(records, unchanged);
            }
            update.as_object_mut().unwrap().remove("completedAt");
            let mut records = vec![original];
            assert!(!merge_schedule_completion(&mut records, &update));
            records[0]["profile"][list][0]["intervalMinutes"] = json!(60);
            assert!(merge_schedule_completion(&mut records, &update));
            assert_eq!(records[0]["profile"][list][0]["nextDueAt"], 3_601_000);
        }
    }
    #[test]
    fn closed_gather_patterns_return_to_the_route_anchor_and_click_inside_client() {
        for pattern in ["rectangle", "snake"] {
            let profile = BssProfile {
                pattern: pattern.into(),
                convert_seconds: 0,
                gather_seconds: 20,
                move_ms: 100,
                rows: 3,
                ..BssProfile::default()
            };
            let program = profile.cycle("account", &[], (400, 300)).unwrap();
            let count = |key| {
                program
                    .actions
                    .iter()
                    .filter(|action| action.kind == "keyDown" && action.key == key)
                    .count()
            };
            assert_eq!(count(26), count(22));
            assert_eq!(count(4), count(7));
            let begin = program
                .actions
                .iter()
                .find(|action| action.tool_click_boundary == Some(ToolClickBoundary::Begin))
                .unwrap();
            assert_eq!((begin.x, begin.y), (400, 300));
            assert_closed_gathering(&program);
        }
    }

    #[test]
    fn click_boundaries_leave_the_same_gather_timing_and_stay_outside_recorded_travel() {
        let records = [
            json!({"id":"out", "name":"out", "actions":[{"kind":"wait", "durationMs":121}]}),
            json!({"id":"home", "name":"home", "actions":[{"kind":"wait", "durationMs":122}]}),
        ];
        for pattern in ["stationary", "rectangle", "snake", "script"] {
            let mut profile = BssProfile {
                pattern: pattern.into(),
                script_pattern: (pattern == "script").then(|| ScriptPattern {
                    name: "Small script".into(),
                    source: "SetName('Small script') Walk(Right, 8) Walk(Left, 8)".into(),
                }),
                route_program_id: Some("out".into()),
                return_program_id: Some("home".into()),
                sprinkler_slot: Some(1),
                backpack_template_id: Some(7),
                loops: 1,
                gather_seconds: 3,
                move_ms: 100,
                ..BssProfile::default()
            };
            let mut enabled = profile
                .cycle("account", &records, (90, 44))
                .unwrap()
                .actions;
            assert_eq!(enabled[0].duration_ms, 121);
            assert_eq!(enabled[3].kind, "keyUp"); // Sprinkler is fully released.
            assert_eq!(
                enabled[4].tool_click_boundary,
                Some(ToolClickBoundary::Begin)
            );
            assert_eq!(
                enabled[enabled.len() - 2].tool_click_boundary,
                Some(ToolClickBoundary::End)
            );
            assert_eq!(enabled.last().unwrap().duration_ms, 122);
            for (index, action) in enabled
                .iter()
                .enumerate()
                .filter(|(_, a)| a.kind == "ifImage")
            {
                assert_eq!(index + 1 + action.skip_count as usize, enabled.len() - 2);
            }
            enabled.retain(|action| action.tool_click_boundary.is_none());
            profile.tool_clicks = false;
            let disabled = profile
                .cycle("account", &records, (90, 44))
                .unwrap()
                .actions;
            assert_eq!(enabled, disabled, "{pattern} timing and movement changed");
            assert!(
                !disabled
                    .iter()
                    .any(|action| action.kind.starts_with("mouse"))
            );
            for (index, action) in disabled
                .iter()
                .enumerate()
                .filter(|(_, a)| a.kind == "ifImage")
            {
                assert_eq!(index + 1 + action.skip_count as usize, disabled.len() - 1);
            }
        }
    }

    #[test]
    fn legacy_profiles_and_cards_default_to_clicks_on_and_shift_lock_off() {
        let old: BssProfile = serde_json::from_value(json!({
            "fieldRotation": [{"id":"old"}],
            "fieldDefaults": [{"id":"example", "toolClicks":false, "gatherShiftLock":true}],
        }))
        .unwrap();
        assert!(old.tool_clicks && !old.gather_shift_lock);
        assert!(old.field_rotation[0].tool_clicks && !old.field_rotation[0].gather_shift_lock);
        let settings = old.field_defaults[0].profile(&old);
        assert!(!settings.tool_clicks && settings.gather_shift_lock);
        let copied = GatherField::from_profile(&settings, "copy".into());
        assert_eq!(serde_json::to_value(copied).unwrap()["toolClicks"], false);
        assert_eq!(
            serde_json::to_value(settings).unwrap()["gatherShiftLock"],
            true
        );
    }

    #[test]
    fn legacy_positions_are_center_and_card_positions_round_trip_independently() {
        let mut profile: BssProfile = serde_json::from_value(json!({
            "automaticNavigation": true,
            "fieldRotation": [{"id":"old"}],
            "fieldDefaults": [{"id":"example", "field":"Clover"}],
        }))
        .unwrap();
        assert_eq!(profile.field_position, FieldPosition::Center);
        assert_eq!(profile.field_offset_studs, DEFAULT_FIELD_OFFSET_STUDS);
        assert_eq!(
            profile.field_rotation[0].field_position,
            FieldPosition::Center
        );
        assert_eq!(
            profile.field_defaults[0].field_offset_studs,
            DEFAULT_FIELD_OFFSET_STUDS
        );

        profile.field_rotation[0].field_position = FieldPosition::BottomLeft;
        profile.field_rotation[0].field_offset_studs = 12;
        profile.field_defaults[0].field_position = FieldPosition::Right;
        profile.validate().unwrap();
        let value = serde_json::to_value(profile).unwrap();
        assert_eq!(value["fieldRotation"][0]["fieldPosition"], "bottomLeft");
        assert_eq!(value["fieldDefaults"][0]["fieldPosition"], "right");
        let mut restored: BssProfile = serde_json::from_value(value).unwrap();
        let card = restored.field_rotation[0].profile(&restored);
        assert_eq!(card.field_position, FieldPosition::BottomLeft);
        assert_eq!(card.field_offset_studs, 12);
        restored.field_defaults[0].field_offset_studs = 17;
        assert!(restored.validate().is_err());
        assert!(serde_json::from_value::<GatherField>(json!({"fieldPosition": "far"})).is_err());
        assert!(serde_json::from_value::<GatherField>(json!({"fieldOffsetStuds": 1.5})).is_err());
    }

    #[test]
    fn field_positions_only_wrap_gather_and_both_exits_retrace_the_offset() {
        use FieldPosition::*;
        let calibration = MovementCalibration {
            speed_studs_per_second: 40.0,
            key_delay_ms: 23,
            leg_studs: 4.0,
        };
        let mut profile = BssProfile {
            automatic_navigation: true,
            gather_seconds: 3,
            movement: Some(calibration),
            pattern_rotation: 90,
            pattern_invert: true,
            field_offset_studs: 8,
            sprinkler_slot: Some(1),
            backpack_template_id: Some(7),
            consumables: vec![HotbarConsumable {
                enabled: true,
                slot: 3,
                interval_seconds: 1,
                ..Default::default()
            }],
            ..BssProfile::default()
        };
        for (pattern, tool_clicks) in [("rectangle", true), ("snake", true), ("stationary", false)]
        {
            profile.pattern = pattern.into();
            profile.tool_clicks = tool_clicks;
            profile.field_position = Center;
            let center = profile.cycle("account", &[], (80, 60)).unwrap();
            assert_eq!(center.actions[0].key, 30); // No walk before the sprinkler.
            for (position, outbound, inbound) in [
                (TopLeft, &[26, 4][..], &[22, 7][..]),
                (Top, &[26][..], &[22][..]),
                (TopRight, &[26, 7][..], &[22, 4][..]),
                (Left, &[4][..], &[7][..]),
                (Right, &[7][..], &[4][..]),
                (BottomLeft, &[22, 4][..], &[26, 7][..]),
                (Bottom, &[22][..], &[26][..]),
                (BottomRight, &[22, 7][..], &[26, 4][..]),
            ] {
                profile.field_position = position;
                let shifted = profile.cycle("account", &[], (80, 60)).unwrap();
                let leg_len = outbound.len() * 2 + 2;
                let cleanup = shifted.actions.len() - leg_len;
                // Movement, camera, click, image branch and hotbar actions
                // inside Gather are identical to the existing Center batch.
                assert_eq!(shifted.actions[leg_len..cleanup], center.actions);
                for (leg, keys) in [
                    (&shifted.actions[..leg_len], outbound),
                    (&shifted.actions[cleanup..], inbound),
                ] {
                    for (action, &key) in leg.iter().zip(keys) {
                        assert_eq!((action.kind.as_str(), action.key), ("keyDown", key));
                    }
                    assert_eq!(
                        leg[keys.len()].duration_ms,
                        if keys.len() == 2 { 283 } else { 200 }
                    );
                    for (action, &key) in leg[keys.len() + 1..].iter().zip(keys.iter().rev()) {
                        assert_eq!((action.kind.as_str(), action.key), ("keyUp", key));
                    }
                    assert_eq!(leg.last().unwrap().duration_ms, calibration.key_delay_ms);
                }
                for (index, action) in shifted
                    .actions
                    .iter()
                    .enumerate()
                    .filter(|(_, a)| a.kind == "ifImage")
                {
                    assert_eq!(
                        index + 1 + action.skip_count as usize,
                        cleanup - usize::from(tool_clicks)
                    );
                }
                super::super::macro_path_integrity::validate_closed(&shifted, &calibration)
                    .unwrap();
            }
        }
    }

    #[test]
    fn recorded_routes_and_lua_keep_their_original_gather_start() {
        let records = [
            json!({"id":"out", "name":"out", "actions":[{"kind":"wait", "durationMs":121}]}),
            json!({"id":"home", "name":"home", "actions":[{"kind":"wait", "durationMs":122}]}),
        ];
        let mut recorded = BssProfile {
            loops: 1,
            route_program_id: Some("out".into()),
            return_program_id: Some("home".into()),
            gather_seconds: 4,
            ..BssProfile::default()
        };
        let original = recorded.cycle("account", &records, (80, 60)).unwrap();
        recorded.field_position = FieldPosition::TopRight;
        assert_eq!(
            recorded
                .cycle("account", &records, (80, 60))
                .unwrap()
                .actions,
            original.actions
        );

        let mut script = BssProfile {
            automatic_navigation: true,
            pattern: "script".into(),
            script_pattern: Some(ScriptPattern {
                name: "Camera trace".into(),
                source: "KeyPress(Key.RotLeft) KeyPress(Key.RotRight) Sleep(500)".into(),
            }),
            gather_seconds: 3,
            ..BssProfile::default()
        };
        let original = script.cycle("account", &[], (80, 60)).unwrap();
        script.field_position = FieldPosition::BottomLeft;
        script.field_offset_studs = 16;
        assert_eq!(
            script.cycle("account", &[], (80, 60)).unwrap().actions,
            original.actions
        );
    }

    #[test]
    fn ordered_fields_validate_every_card_and_require_individual_routes() {
        let base = BssProfile {
            loops: 1,
            ..BssProfile::default()
        };
        let mut profile = base.clone();
        profile.field_rotation = vec![
            GatherField::from_profile(&base, "first".into()),
            GatherField::from_profile(&base, "second".into()),
        ];
        assert!(
            profile
                .validate()
                .unwrap_err()
                .to_string()
                .contains("both hive-to-field")
        );
        for card in &mut profile.field_rotation {
            card.route_program_id = Some("outbound".into());
            card.return_program_id = Some("inbound".into());
        }
        profile.validate().unwrap();
        profile.field_rotation[1].field = "Unknown field".into();
        assert!(profile.validate().is_err());
        profile.field_rotation[1].field = "Clover".into();
        profile.field_rotation[1].id = "first".into();
        assert!(
            profile
                .validate()
                .unwrap_err()
                .to_string()
                .contains("unique card")
        );
        profile.field_rotation[1].id = "second".into();
        profile.field_rotation.resize(17, GatherField::default());
        assert!(profile.validate().is_err());
    }

    #[test]
    fn planter_preflight_rejects_foreign_unbalanced_or_repeating_routes() {
        let profile = BssProfile {
            route_program_id: Some("out".into()),
            return_program_id: Some("back".into()),
            planters: vec![Planter {
                id: "slot".into(),
                name: "Paper".into(),
                field: "Clover".into(),
                program_id: "plant".into(),
                enabled: true,
                ..Planter::default()
            }],
            ..BssProfile::default()
        };
        let records: Vec<Value> = ["out", "back", "plant"].into_iter().map(|id| json!({"version":2,"id":id,"name":id,"accountId":"account","loops":1,"speed":1,"actions":[{"kind":"wait","durationMs":10}]})).collect();
        profile
            .validate_collection_routes("account", &records)
            .unwrap();
        for (key, value) in [
            ("loops", json!(2)),
            ("speed", json!(2)),
            ("accountId", json!("foreign")),
            ("accountId", Value::Null),
            ("actions", json!([{"kind":"keyDown","key":26}])),
        ] {
            let mut invalid = records.clone();
            invalid[2][key] = value;
            assert!(
                profile
                    .validate_collection_routes("account", &invalid)
                    .is_err()
            );
        }
    }

    #[test]
    fn preset_records_cannot_shadow_a_recorded_route_with_the_same_id() {
        let records = [
            json!({"kind":"bssPreset","id":"route","name":"Preset","profile":{}}),
            json!({"version":2,"id":"route","name":"Walk","actions":[{"kind":"wait","durationMs":10}],"speed":1,"loops":1}),
        ];
        assert_eq!(
            find_program("route", "account", &records).unwrap().name,
            "Walk"
        );
        assert!(find_program("route", "account", &records[..1]).is_err());
    }

    #[test]
    fn field_snapshots_round_trip_without_recursive_schedules_or_account_data() {
        let base = BssProfile::default();
        let mut card = GatherField::from_profile(&base, "pine".into());
        card.gather_seconds = 15;
        let value = json!(&card);
        assert!(value.get("fieldRotation").is_none());
        assert!(value.get("fieldDefaults").is_none());
        assert!(value.get("planters").is_none());
        assert!(value.get("loops").is_none());
        let decoded: GatherField = serde_json::from_value(value.clone()).unwrap();
        assert_eq!(decoded.profile(&base).gather_seconds, 15);
        let mut invalid = value;
        invalid["fieldRotation"] = json!([]);
        assert!(serde_json::from_value::<GatherField>(invalid).is_err());
        let legacy: BssProfile = serde_json::from_value(json!({"field":"Clover"})).unwrap();
        assert!(legacy.field_rotation.is_empty());
        assert!(legacy.field_defaults.is_empty());
        assert_eq!(legacy.field, "Clover");
    }

    #[test]
    fn saved_field_defaults_round_trip_with_independent_gather_settings() {
        let mut profile = BssProfile {
            loops: 1,
            ..BssProfile::default()
        };
        let mut saved = GatherField::from_profile(&profile, "clover-default".into());
        saved.field = "Clover".into();
        saved.pattern = "snake".into();
        saved.gather_seconds = 90;
        saved.minimum_gather_seconds = 30;
        saved.rows = 2;
        saved.pattern_width = 2.0;
        saved.pattern_length = 3.0;
        saved.pattern_repetitions = 4;
        saved.pattern_rotation = 90;
        saved.pattern_invert = true;
        saved.movement = Some(MovementCalibration {
            speed_studs_per_second: 40.0,
            key_delay_ms: 70,
            leg_studs: 12.0,
        });
        saved.sprinkler_slot = Some(4);
        saved.consumables.push(HotbarConsumable {
            id: "glitter".into(),
            slot: 5,
            interval_seconds: 120,
            enabled: true,
        });
        saved.script_pattern = Some(ScriptPattern {
            name: "Saved script".into(),
            source: "Sleep(10)".into(),
        });
        saved.script_alignment = -3.0;
        saved.script_start_yaw = 6;
        saved.script_high_alignment = true;
        saved.script_camera_taps = false;
        profile.field_defaults.push(saved);
        profile.validate().unwrap();

        let value = serde_json::to_value(&profile).unwrap();
        let decoded: BssProfile = serde_json::from_value(value.clone()).unwrap();
        decoded.validate().unwrap();
        assert_eq!(serde_json::to_value(&decoded).unwrap(), value);
        assert_eq!(decoded.field, "Pine Tree");
        assert_eq!(decoded.field_defaults[0].field, "Clover");
        assert_eq!(decoded.field_defaults[0].gather_seconds, 90);
        let applied = decoded.field_defaults[0].profile(&decoded);
        assert_eq!(applied.field, "Clover");
        assert!(applied.field_defaults.is_empty());
        assert!(applied.field_rotation.is_empty());
    }

    #[test]
    fn saved_field_defaults_validate_limits_and_settings_before_rotation_return() {
        let base = BssProfile {
            loops: 1,
            pattern: "stationary".into(),
            gather_seconds: 1,
            ..BssProfile::default()
        };
        let mut profile = base.clone();
        profile.field_rotation = vec![GatherField::from_profile(&base, "live-card".into())];
        profile.field_defaults = FIELDS
            .iter()
            .map(|field| {
                let mut saved = GatherField::from_profile(&base, format!("default-{field}"));
                saved.field = (*field).into();
                saved
            })
            .collect();
        profile.validate().unwrap();
        let valid = profile.clone();

        profile
            .field_defaults
            .push(profile.field_defaults[0].clone());
        assert!(
            profile
                .validate()
                .unwrap_err()
                .to_string()
                .contains("seventeen")
        );
        profile = valid.clone();
        profile.field_defaults[1].field = profile.field_defaults[0].field.clone();
        assert!(
            profile
                .validate()
                .unwrap_err()
                .to_string()
                .contains("one default")
        );

        for id in [" ".into(), "x".repeat(129)] {
            profile = valid.clone();
            profile.field_defaults[0].id = id;
            assert!(
                profile
                    .validate()
                    .unwrap_err()
                    .to_string()
                    .contains("card ID")
            );
        }
        profile = valid.clone();
        profile.field_defaults[0].field = "Unknown field".into();
        assert!(profile.validate().is_err());
        profile = valid;
        profile.field_defaults[0].gather_seconds = 0;
        assert!(profile.validate().is_err());
    }

    #[test]
    fn dormant_field_defaults_do_not_inherit_jobs_or_preflight_unused_routes() {
        let mut profile = BssProfile {
            route_program_id: Some("live-outbound".into()),
            return_program_id: Some("live-inbound".into()),
            planters: vec![Planter {
                id: "live-planter".into(),
                name: "Paper".into(),
                field: "Clover".into(),
                program_id: "live-planter-route".into(),
                enabled: true,
                ..Planter::default()
            }],
            ..BssProfile::default()
        };
        let mut saved = GatherField::from_profile(&BssProfile::default(), "future-default".into());
        saved.route_program_id = Some("not-recorded-yet".into());
        saved.return_program_id = None;
        profile.field_defaults.push(saved);
        profile.validate().unwrap();
        let records: Vec<Value> = ["live-outbound", "live-inbound", "live-planter-route"]
            .into_iter()
            .map(|id| {
                json!({"version":2,"id":id,"name":id,"accountId":"account","loops":1,"speed":1,
                "actions":[{"kind":"wait","durationMs":10}]})
            })
            .collect();
        profile
            .validate_collection_routes("account", &records)
            .unwrap();

        // Applying that default restores the live scheduling constraints and
        // route preflight, so dormant references cannot authorize playback.
        let applied = profile.field_defaults[0].profile(&profile);
        assert!(applied.validate().is_err());
        assert!(
            applied
                .validate_collection_routes("account", &records)
                .is_err()
        );
    }

    #[test]
    fn saved_defaults_reject_nested_defaults_rotation_and_shared_schedules() {
        let saved = GatherField::from_profile(&BssProfile::default(), "saved-default".into());
        let plain = serde_json::to_value(&saved).unwrap();
        for field in [
            "fieldDefaults",
            "fieldRotation",
            "planters",
            "collections",
            "loops",
        ] {
            let mut nested = plain.clone();
            nested[field] = if field == "loops" {
                json!(1)
            } else {
                json!([])
            };
            assert!(serde_json::from_value::<GatherField>(nested.clone()).is_err());
            assert!(
                serde_json::from_value::<BssProfile>(json!({"fieldDefaults":[nested]})).is_err()
            );
        }
    }

    #[test]
    fn field_rotation_preflights_later_routes_and_uses_first_card_for_direct_cycles() {
        let base = BssProfile {
            loops: 1,
            gather_seconds: 1,
            pattern: "stationary".into(),
            ..BssProfile::default()
        };
        let mut profile = base.clone();
        profile.field_rotation = ["Clover", "Pepper"]
            .into_iter()
            .enumerate()
            .map(|(index, field)| {
                let mut card = GatherField::from_profile(&base, index.to_string());
                card.field = field.into();
                card.route_program_id = Some(format!("out{index}"));
                card.return_program_id = Some(format!("back{index}"));
                card
            })
            .collect();
        let mut records: Vec<Value> = ["out0", "back0", "out1", "back1"]
            .into_iter()
            .map(|id| {
                json!({"version":2,"id":id,"name":id,"accountId":"account","loops":1,"speed":1,
            "actions":[{"kind":"wait","durationMs":10}]})
            })
            .collect();
        profile
            .validate_collection_routes("account", &records)
            .unwrap();
        let cycle = profile.cycle("account", &records, (400, 300)).unwrap();
        assert_eq!(cycle.name, "Gathering · Clover");
        records[3]["accountId"] = json!("other-account");
        assert!(
            profile
                .validate_collection_routes("account", &records)
                .is_err()
        );
        records[3]["accountId"] = json!("account");
        records[3]["speed"] = json!(2);
        assert!(
            profile
                .validate_collection_routes("account", &records)
                .is_err()
        );
    }

    #[test]
    fn planter_completion_preserves_concurrent_profile_edits_and_rescheduling() {
        let update = json!({"accountId":"account","planterId":"slot","programId":"route","field":"Clover","intervalMinutes":120,"enabled":true,"previousDueAt":0,"nextDueAt":5000});
        let mut records = vec![
            json!({"kind":"bssProfile","accountId":"account","profile":{"field":"Pepper","gatherSeconds":999,"planters":[{"id":"slot","programId":"route","field":"Clover","intervalMinutes":120,"enabled":true,"nextDueAt":0}]}}),
        ];
        merge_planter_completion(&mut records, &update);
        assert_eq!(records[0]["profile"]["planters"][0]["nextDueAt"], 5000);
        assert_eq!(records[0]["profile"]["gatherSeconds"], 999);
        records[0]["profile"]["planters"][0]["nextDueAt"] = json!(9000);
        merge_planter_completion(&mut records, &update);
        assert_eq!(records[0]["profile"]["planters"][0]["nextDueAt"], 9000);
    }
}
