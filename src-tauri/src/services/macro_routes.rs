//! Bounded BSS travel plans compiled from Sentra's native `.lua` route paths.
//!
//! This module reads compiled Sentra route data (`catalog.json`), resolves branch
//! conditions (`hive_slot`, `hive_bees`, `move_method`), and lowers them into
//! bounded USB HID input plans. Four studs equal one route tile; diagonal tiles
//! are path length.
use super::{macro_motion::MovementCalibration, macros::Action};
use crate::error::{AppError, Result};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, BTreeSet},
    sync::OnceLock,
};

pub const SOURCE_REPOSITORY: &str = "sentra-bss-routes";
pub const SOURCE_COMMIT: &str = "sentra-bss-routes-v1";
pub const STUDS_PER_TILE: f64 = 4.0;
pub const MAX_WAIT_CHUNK_MS: u32 = 250;
const MAX_STEPS: usize = 4096;
const CATALOG: &str = include_str!("../../../native/macro/routes/catalog.json");

pub const FIELD_NAMES: [&str; 17] = [
    "bamboo",
    "blueflower",
    "cactus",
    "clover",
    "coconut",
    "dandelion",
    "mountaintop",
    "mushroom",
    "pepper",
    "pinetree",
    "pineapple",
    "pumpkin",
    "rose",
    "spider",
    "strawberry",
    "stump",
    "sunflower",
];

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum RouteKind {
    Field,
    Return,
    Collect,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum MoveMethod {
    Walk,
    Cannon,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RouteContext {
    pub hive_slot: u8,
    pub hive_bees: u8,
    pub move_method: MoveMethod,
}

impl RouteContext {
    pub fn validate(self) -> Result<()> {
        if !(1..=6).contains(&self.hive_slot) || !(1..=50).contains(&self.hive_bees) {
            return Err(invalid("Routes require hive slot 1–6 and hive bees 1–50"));
        }
        Ok(())
    }
}

/// USB HID usage codes, independent of the platform's virtual key values.
/// Empty `Walk.keys` means keep the existing source-held movement keys down.
/// A nonempty `Walk.keys` presses those keys, travels, and releases those keys,
/// including a key already held by a previous `Down` (the source's semantics).
#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum RouteStep {
    Walk {
        tiles: f64,
        keys: Vec<u32>,
    },
    Tap {
        key: u32,
    },
    Down {
        key: u32,
    },
    Up {
        key: u32,
    },
    Wait {
        duration_ms: u32,
    },
    Camera {
        key: u32,
        taps: u32,
    },
    /// The caller performs the source cannon approach and confirms its prompt.
    CheckpointCannon,
    /// The caller executes `ramp_steps(context)` from a confirmed hive anchor.
    GoRamp,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RouteSource {
    pub repository: &'static str,
    pub commit: &'static str,
    pub file: String,
    pub sha256: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Catalog {
    commit: String,
    routes: BTreeMap<String, SourceRoute>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SourceRoute {
    file: String,
    sha256: String,
    steps: Option<Vec<Instruction>>,
    unsupported: Option<String>,
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", deny_unknown_fields)]
enum Instruction {
    Walk {
        tiles: Distance,
        keys: Vec<u32>,
    },
    Tap {
        key: u32,
    },
    Down {
        key: u32,
    },
    Up {
        key: u32,
    },
    Wait {
        ms: u32,
    },
    ExtraDelay {
        ms: u32,
    },
    Ramp,
    Cannon,
    If {
        condition: Condition,
        yes: Vec<Instruction>,
        no: Vec<Instruction>,
    },
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Distance {
    Fixed {
        fixed: f64,
    },
    HoneyDispenser {
        #[serde(rename = "honeyDispenser")]
        honey_dispenser: bool,
    },
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
enum Condition {
    Method { value: MoveMethod },
    BeesLess { value: u8 },
    BeesMore { value: u8 },
    HiveIs { value: u8 },
    Any { conditions: Vec<Condition> },
}

fn invalid(message: impl Into<String>) -> AppError {
    AppError::InvalidInput(message.into())
}

fn catalog() -> Result<&'static Catalog> {
    static PARSED: OnceLock<std::result::Result<Catalog, String>> = OnceLock::new();
    match PARSED.get_or_init(|| {
        let parsed: Catalog = serde_json::from_str(CATALOG).map_err(|error| error.to_string())?;
        if parsed.commit != SOURCE_COMMIT || parsed.routes.len() != 65 {
            return Err("The bundled route catalog has an unexpected source revision".into());
        }
        Ok(parsed)
    }) {
        Ok(catalog) => Ok(catalog),
        Err(error) => Err(invalid(format!("Invalid bundled route data: {error}"))),
    }
}

fn source_name(kind: RouteKind, name: &str) -> Result<String> {
    if name.is_empty()
        || name.len() > 64
        || !name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, ' ' | '-' | '_'))
    {
        return Err(invalid("Invalid BSS route name"));
    }
    let normalized: String = name
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .map(|c| c.to_ascii_lowercase())
        .collect();
    let prefix = match kind {
        RouteKind::Field => "field",
        RouteKind::Return => "return",
        RouteKind::Collect => "collect",
    };
    Ok(format!("{prefix}:{normalized}"))
}

pub fn route_source(kind: RouteKind, name: &str) -> Result<RouteSource> {
    let name = source_name(kind, name)?;
    let route = catalog()?
        .routes
        .get(&name)
        .ok_or_else(|| invalid("Unknown BSS route"))?;
    Ok(RouteSource {
        repository: SOURCE_REPOSITORY,
        commit: SOURCE_COMMIT,
        file: route.file.clone(),
        sha256: route.sha256.clone(),
    })
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RoutePreviewPoint {
    pub x: f64,
    pub y: f64,
    pub cannon: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RoutePreview {
    pub file: String,
    pub step_count: usize,
    pub uses_cannon: bool,
    pub uses_ramp: bool,
    pub estimated_seconds: f64,
    pub walk_seconds: f64,
    pub cannon_seconds: f64,
    pub points: Vec<RoutePreviewPoint>,
}

fn direction_delta(keys: &BTreeSet<u32>, yaw: i32) -> (f64, f64) {
    let mut local_x = 0.0f64;
    let mut local_y = 0.0f64;
    if keys.contains(&26) {
        local_y -= 1.0;
    }
    if keys.contains(&22) {
        local_y += 1.0;
    }
    if keys.contains(&4) {
        local_x -= 1.0;
    }
    if keys.contains(&7) {
        local_x += 1.0;
    }
    let norm = (local_x * local_x + local_y * local_y).sqrt();
    if norm <= f64::EPSILON {
        return (0.0, 0.0);
    }
    local_x /= norm;
    local_y /= norm;
    let angle = f64::from(yaw.rem_euclid(8)) * std::f64::consts::FRAC_PI_4;
    let (sin, cos) = angle.sin_cos();
    (local_x * cos - local_y * sin, local_x * sin + local_y * cos)
}

fn simulate_route(
    kind: RouteKind,
    name: &str,
    context: RouteContext,
    calibration: &MovementCalibration,
) -> Result<(usize, bool, bool, u64, Vec<RoutePreviewPoint>)> {
    let steps = compile_route(kind, name, context)?;
    let step_count = steps.len();
    let tiles_per_ms = calibration.speed_studs_per_second / (STUDS_PER_TILE * 1000.0);
    let (mut x, mut y) = (0.0, 0.0);
    let mut yaw = 0i32;
    let mut held = BTreeSet::new();
    let mut direction = (0.0, 0.0);
    let mut uses_cannon = false;
    let mut uses_ramp = false;
    let mut duration_ms = 0;
    let mut points = vec![RoutePreviewPoint {
        x,
        y,
        cannon: false,
    }];
    let mut advance = |ms: u64, (dx, dy): (f64, f64), cannon| {
        if ms == 0 || (dx == 0.0 && dy == 0.0) {
            return;
        }
        let tiles = ms as f64 * tiles_per_ms;
        x += dx * tiles;
        y += dy * tiles;
        points.push(RoutePreviewPoint {
            x: (x * 100.0).round() / 100.0,
            y: (y * 100.0).round() / 100.0,
            cannon,
        });
    };

    let mut flat = Vec::with_capacity(steps.len() + 8);
    for step in steps {
        if matches!(step, RouteStep::GoRamp) {
            uses_ramp = true;
            flat.extend(ramp_steps(context)?);
        } else {
            flat.push(step);
        }
    }

    for step in flat {
        if matches!(step, RouteStep::CheckpointCannon) {
            // No live approach or prompt here: keep the nominal allowance.
            uses_cannon = true;
            duration_ms += 4_000;
            continue;
        }

        // The input queue chunks waits for cancellation, not geometry. Draw
        // one segment per step and bearing, splitting only on a movement or
        // camera edge within the step. Ignore redundant edges like playback.
        let mut pending_ms = 0;
        for action in step_actions(&step, calibration)? {
            let delay = u64::from(action.delay_ms);
            let duration = u64::from(action.duration_ms);
            duration_ms += delay + duration;
            pending_ms += delay;

            let key = action.key;
            let changed = match action.kind.as_str() {
                "keyDown" if held.insert(key) => match key {
                    54 | 55 => {
                        yaw = (yaw + if key == 54 { -1 } else { 1 }).rem_euclid(8);
                        true
                    }
                    _ => movement_key(key),
                },
                "keyUp" => held.remove(&key) && movement_key(key),
                _ => false,
            };
            if changed {
                advance(std::mem::take(&mut pending_ms), direction, uses_cannon);
                direction = direction_delta(&held, yaw);
            }
            pending_ms += duration;
        }
        advance(pending_ms, direction, uses_cannon);
    }

    Ok((step_count, uses_cannon, uses_ramp, duration_ms, points))
}

/// Projects calibrated input timing and a top-down trace from a compiled
/// Sentra `.lua` route. It does not observe position or include live checks.
pub fn preview_route(
    kind: RouteKind,
    name: &str,
    context: RouteContext,
    move_speed: f64,
    key_delay_ms: u32,
) -> Result<RoutePreview> {
    if !move_speed.is_finite() || !(1.0..=200.0).contains(&move_speed) || key_delay_ms > 500 {
        return Err(invalid("Invalid calibration for route preview"));
    }
    let calibration = MovementCalibration {
        speed_studs_per_second: move_speed,
        key_delay_ms,
        ..MovementCalibration::default()
    };
    let source = route_source(kind, name)?;
    let (step_count, uses_cannon, uses_ramp, selected_ms, points) =
        simulate_route(kind, name, context, &calibration)?;
    let other_method = match context.move_method {
        MoveMethod::Walk => MoveMethod::Cannon,
        MoveMethod::Cannon => MoveMethod::Walk,
    };
    let (_, _, _, other_ms, _) = simulate_route(
        kind,
        name,
        RouteContext {
            move_method: other_method,
            ..context
        },
        &calibration,
    )?;
    let (walk_ms, cannon_ms) = match context.move_method {
        MoveMethod::Walk => (selected_ms, other_ms),
        MoveMethod::Cannon => (other_ms, selected_ms),
    };
    let seconds = |ms: u64| (ms as f64 / 100.0).round() / 10.0;
    Ok(RoutePreview {
        file: source.file,
        step_count,
        uses_cannon,
        uses_ramp,
        estimated_seconds: seconds(selected_ms),
        walk_seconds: seconds(walk_ms),
        cannon_seconds: seconds(cannon_ms),
        points,
    })
}

/// Compile only the immutable, bundled data subset, with bounded expansion.
/// Source branches use the real hive slot, bee count, and selected movement
/// method. Unsupported routes fail with a reason; no statement is skipped.
pub fn compile_route(kind: RouteKind, name: &str, context: RouteContext) -> Result<Vec<RouteStep>> {
    context.validate()?;
    let name = source_name(kind, name)?;
    let route = catalog()?
        .routes
        .get(&name)
        .ok_or_else(|| invalid("Unknown BSS route"))?;
    let instructions = route.steps.as_ref().ok_or_else(|| {
        invalid(format!(
            "Route {name} has unsupported source: {}",
            route.unsupported.as_deref().unwrap_or("missing steps")
        ))
    })?;
    let mut output = Vec::new();
    expand(instructions, context, 0, &mut 0, &mut output)?;
    validate_steps(&output)?;
    Ok(output)
}

fn condition_matches(condition: &Condition, context: RouteContext, depth: usize) -> Result<bool> {
    if depth > 16 {
        return Err(invalid("Route condition nesting exceeds its limit"));
    }
    Ok(match condition {
        Condition::Method { value } => *value == context.move_method,
        Condition::BeesLess { value } => context.hive_bees < *value,
        Condition::BeesMore { value } => context.hive_bees > *value,
        Condition::HiveIs { value } => context.hive_slot == *value,
        Condition::Any { conditions } => {
            if conditions.len() > 8 {
                return Err(invalid("Too many route conditions"));
            }
            let mut matched = false;
            for condition in conditions {
                matched |= condition_matches(condition, context, depth + 1)?;
            }
            matched
        }
    })
}

fn expand(
    instructions: &[Instruction],
    context: RouteContext,
    depth: usize,
    extra_delay: &mut u32,
    output: &mut Vec<RouteStep>,
) -> Result<()> {
    if depth > 16 {
        return Err(invalid("Route nesting exceeds its limit"));
    }
    for instruction in instructions {
        if output.len() >= MAX_STEPS {
            return Err(invalid("Route exceeds its step budget"));
        }
        let mut key_event = false;
        let step = match instruction {
            Instruction::If { condition, yes, no } => {
                expand(
                    if condition_matches(condition, context, 0)? {
                        yes
                    } else {
                        no
                    },
                    context,
                    depth + 1,
                    extra_delay,
                    output,
                )?;
                continue;
            }
            Instruction::Walk { tiles, keys } => RouteStep::Walk {
                tiles: match tiles {
                    Distance::Fixed { fixed } => *fixed,
                    Distance::HoneyDispenser {
                        honey_dispenser: true,
                    } => 9.2 * (7.0 - f64::from(context.hive_slot)) + 10.0,
                    _ => return Err(invalid("Invalid route distance expression")),
                },
                keys: keys.clone(),
            },
            Instruction::Tap { key } => {
                key_event = true;
                if matches!(key, 54 | 55) {
                    RouteStep::Camera { key: *key, taps: 1 }
                } else {
                    RouteStep::Tap { key: *key }
                }
            }
            Instruction::Down { key } => {
                key_event = true;
                RouteStep::Down { key: *key }
            }
            Instruction::Up { key } => {
                key_event = true;
                RouteStep::Up { key: *key }
            }
            Instruction::Wait { ms } => RouteStep::Wait { duration_ms: *ms },
            Instruction::ExtraDelay { ms } => {
                if *ms > 500 {
                    return Err(invalid("Route key delay exceeds its limit"));
                }
                *extra_delay = *ms;
                continue;
            }
            Instruction::Ramp => RouteStep::GoRamp,
            Instruction::Cannon => RouteStep::CheckpointCannon,
        };
        // The source's SetKeyDelay also applies inside nm_Walk, including
        // both edges of an already held key. Keep that explicit extra delay
        // while retaining a bare Walk's surrounding held-key state.
        if let RouteStep::Walk { tiles, keys } = &step
            && *extra_delay > 0
            && !keys.is_empty()
        {
            for key in keys {
                output.push(RouteStep::Down { key: *key });
                output.push(RouteStep::Wait {
                    duration_ms: *extra_delay,
                });
            }
            output.push(RouteStep::Walk {
                tiles: *tiles,
                keys: vec![],
            });
            for key in keys {
                output.push(RouteStep::Up { key: *key });
                output.push(RouteStep::Wait {
                    duration_ms: *extra_delay,
                });
            }
            continue;
        }
        output.push(step);
        if key_event && *extra_delay > 0 {
            output.push(RouteStep::Wait {
                duration_ms: *extra_delay,
            });
        }
    }
    Ok(())
}

fn movement_key(key: u32) -> bool {
    matches!(key, 4 | 7 | 22 | 26)
}
fn supported_key(key: u32) -> bool {
    movement_key(key) || matches!(key, 8 | 44 | 54 | 55 | 225)
}

fn validate_steps(steps: &[RouteStep]) -> Result<()> {
    let mut held = BTreeSet::new();
    if steps.is_empty() || steps.len() > MAX_STEPS {
        return Err(invalid("Invalid route step count"));
    }
    for step in steps {
        match step {
            RouteStep::Walk { tiles, keys } => {
                if !tiles.is_finite()
                    || !(0.01..=200.0).contains(tiles)
                    || keys.len() > 2
                    || keys.iter().any(|key| !movement_key(*key))
                    || keys.iter().collect::<BTreeSet<_>>().len() != keys.len()
                    || (keys.is_empty() && !held.iter().any(|key| movement_key(*key)))
                {
                    return Err(invalid("Invalid route walk or missing held movement key"));
                }
                for key in keys {
                    held.remove(key);
                }
            }
            RouteStep::Down { key } if supported_key(*key) => {
                held.insert(*key);
            }
            RouteStep::Up { key } | RouteStep::Tap { key } if supported_key(*key) => {
                held.remove(key);
            }
            RouteStep::Camera { key, taps }
                if matches!(key, 54 | 55) && (1..=20).contains(taps) => {}
            RouteStep::Wait { duration_ms } if *duration_ms <= 30_000 => {}
            RouteStep::GoRamp | RouteStep::CheckpointCannon if held.is_empty() => {}
            _ => return Err(invalid("Invalid route key, wait, or anchor transition")),
        }
    }
    if !held.is_empty() {
        return Err(invalid("Route leaves input keys held"));
    }
    Ok(())
}

pub fn ramp_steps(context: RouteContext) -> Result<Vec<RouteStep>> {
    context.validate()?;
    Ok(vec![
        RouteStep::Walk {
            tiles: 5.0,
            keys: vec![26],
        },
        RouteStep::Walk {
            tiles: 9.2 * f64::from(context.hive_slot) - 4.0,
            keys: vec![7],
        },
    ])
}

/// Facing the hive row, clamp to the wall and back out to pad depth without
/// changing slots. The same depth is used from spawn and to recheck a claim.
pub fn hive_pad_depth_steps() -> [RouteStep; 2] {
    [
        RouteStep::Walk {
            tiles: 22.0,
            keys: vec![26],
        },
        RouteStep::Walk {
            tiles: 4.0,
            keys: vec![22],
        },
    ]
}

/// Wall-clamped central spawn to each claim pad: walk straight forward into
/// the hive wall behind slot 3, back onto the pad walkway, then move laterally
/// along the hive row at exact 9.2-tile pad spacing.
pub fn spawn_to_hive_steps(hive_slot: u8) -> Result<Vec<RouteStep>> {
    if !(1..=6).contains(&hive_slot) {
        return Err(invalid("Hive slot must be 1–6"));
    }
    let mut steps = Vec::from(hive_pad_depth_steps());
    if hive_slot != 3 {
        let offset = f64::from((i16::from(hive_slot) - 3).abs()) * 9.2;
        let key = if hive_slot < 3 { 7 } else { 4 };
        steps.push(RouteStep::Walk {
            tiles: offset,
            keys: vec![key],
        });
    }
    Ok(steps)
}

/// Lower a primitive for the existing native input queue. Wait chunks permit
/// freshness/cancellation checks between batches. Speed is supplied by the
/// caller, so live buff observation can refresh calibration before each walk.
/// Anchor operations intentionally fail here and must be handled by the caller.
pub fn step_actions(step: &RouteStep, calibration: &MovementCalibration) -> Result<Vec<Action>> {
    calibration.validate_effective()?;
    let mut actions = Vec::new();
    let key_action = |kind: &str, key: u32| Action {
        kind: kind.into(),
        key,
        ..Action::default()
    };
    let tap = |key: u32, actions: &mut Vec<Action>| {
        actions.push(key_action("keyDown", key));
        append_wait(actions, 10);
        actions.push(key_action("keyUp", key));
        append_wait(actions, calibration.key_delay_ms);
    };
    match step {
        RouteStep::Walk { tiles, keys } => {
            if !tiles.is_finite()
                || !(0.01..=200.0).contains(tiles)
                || keys.len() > 2
                || keys.iter().any(|key| !movement_key(*key))
                || keys.iter().collect::<BTreeSet<_>>().len() != keys.len()
            {
                return Err(invalid("Invalid route walk"));
            }
            for key in keys {
                actions.push(key_action("keyDown", *key));
            }
            append_wait(
                &mut actions,
                (tiles * STUDS_PER_TILE / calibration.speed_studs_per_second * 1000.0)
                    .round()
                    .max(1.0) as u32,
            );
            for key in keys {
                actions.push(key_action("keyUp", *key));
            }
            if !keys.is_empty() {
                append_wait(&mut actions, calibration.key_delay_ms);
            }
        }
        RouteStep::Tap { key } if supported_key(*key) => tap(*key, &mut actions),
        RouteStep::Down { key } if supported_key(*key) => actions.push(key_action("keyDown", *key)),
        RouteStep::Up { key } if supported_key(*key) => actions.push(key_action("keyUp", *key)),
        RouteStep::Camera { key, taps } if matches!(key, 54 | 55) && (1..=20).contains(taps) => {
            for _ in 0..*taps {
                tap(*key, &mut actions);
            }
        }
        RouteStep::Wait { duration_ms } if *duration_ms <= 30_000 => {
            append_wait(&mut actions, *duration_ms)
        }
        RouteStep::GoRamp | RouteStep::CheckpointCannon => {
            return Err(invalid("Route anchor operations require the BSS navigator"));
        }
        _ => return Err(invalid("Unsupported route primitive")),
    }
    Ok(actions)
}

fn append_wait(actions: &mut Vec<Action>, mut duration_ms: u32) {
    while duration_ms > 0 {
        let chunk = duration_ms.min(MAX_WAIT_CHUNK_MS);
        actions.push(Action {
            duration_ms: chunk,
            ..Action::default()
        });
        duration_ms -= chunk;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use sha2::{Digest, Sha256};

    fn context(hive_slot: u8, hive_bees: u8, move_method: MoveMethod) -> RouteContext {
        RouteContext {
            hive_slot,
            hive_bees,
            move_method,
        }
    }

    fn audit_heading_and_input(steps: &[RouteStep]) -> (i32, usize) {
        let calibration = MovementCalibration::default();
        let mut held = BTreeSet::new();
        let mut yaw = 0i32;
        let mut shifts = 0;
        for step in steps {
            if matches!(step, RouteStep::GoRamp | RouteStep::CheckpointCannon) {
                assert!(held.is_empty(), "anchor checkpoint retained input");
                assert_eq!(yaw.rem_euclid(8), 0, "anchor has a rotated approach");
                continue;
            }
            if let RouteStep::Camera { key, taps } = step {
                yaw += if *key == 55 { 1 } else { -1 } * *taps as i32;
            }
            if matches!(step, RouteStep::Tap { key: 225 }) {
                shifts += 1;
            }
            // Idempotent down edges are intentional in the source. Lowering
            // must still release them at a checkpoint and at route completion.
            for action in step_actions(step, &calibration).unwrap() {
                match action.kind.as_str() {
                    "keyDown" => {
                        held.insert(action.key);
                    }
                    "keyUp" => {
                        held.remove(&action.key);
                    }
                    _ => {}
                }
            }
        }
        assert!(held.is_empty(), "lowered route retained input");
        (yaw.rem_euclid(8), shifts)
    }

    #[test]
    fn every_field_pair_restores_source_heading_and_releases_lowered_input() {
        // Check every supported bee count, not only branch boundary samples.
        // This is a source contract audit, not a claim that gated fields are
        // accessible with these configurations or that gameplay was observed.
        for field in FIELD_NAMES {
            for hive_slot in 1..=6 {
                for hive_bees in 1..=50 {
                    for method in [MoveMethod::Walk, MoveMethod::Cannon] {
                        let context = context(hive_slot, hive_bees, method);
                        let outbound = compile_route(RouteKind::Field, field, context).unwrap();
                        let returning = compile_route(RouteKind::Return, field, context).unwrap();
                        assert_eq!(
                            outbound
                                .iter()
                                .filter(|s| matches!(s, RouteStep::GoRamp))
                                .count(),
                            1
                        );
                        let (outbound_yaw, outbound_shift) = audit_heading_and_input(&outbound);
                        let (return_yaw, return_shift) = audit_heading_and_input(&returning);
                        assert_eq!(
                            (outbound_yaw + return_yaw).rem_euclid(8),
                            0,
                            "{field}/{hive_slot}/{hive_bees}/{method:?}"
                        );
                        assert_eq!((outbound_shift + return_shift) % 2, 0);
                    }
                }
            }
        }
    }

    #[test]
    fn only_pine_return_selects_the_shift_lock_glider_branch_by_move_method() {
        for field in FIELD_NAMES {
            for hive_slot in 1..=6 {
                for hive_bees in 1..=50 {
                    let walking = compile_route(
                        RouteKind::Return,
                        field,
                        context(hive_slot, hive_bees, MoveMethod::Walk),
                    )
                    .unwrap();
                    let cannon = compile_route(
                        RouteKind::Return,
                        field,
                        context(hive_slot, hive_bees, MoveMethod::Cannon),
                    )
                    .unwrap();
                    if field == "pinetree" && hive_bees >= 25 {
                        assert_ne!(walking, cannon);
                        assert_eq!(audit_heading_and_input(&walking).1, 0);
                        assert_eq!(audit_heading_and_input(&cannon).1, 2);
                        assert!(cannon.contains(&RouteStep::Wait { duration_ms: 3800 }));
                    } else {
                        assert_eq!(walking, cannon, "{field}/{hive_slot}/{hive_bees}");
                    }
                }
            }
        }
    }

    #[test]
    fn all_fields_and_returns_compile_for_every_source_branch_and_hive() {
        for field in FIELD_NAMES {
            for hive_slot in 1..=6 {
                for hive_bees in [1, 11, 12, 24, 25, 26, 50] {
                    for method in [MoveMethod::Walk, MoveMethod::Cannon] {
                        for kind in [RouteKind::Field, RouteKind::Return] {
                            compile_route(kind, field, context(hive_slot, hive_bees, method))
                                .unwrap_or_else(|error| panic!("{kind:?}/{field}/{hive_slot}/{hive_bees}/{method:?}: {error}"));
                        }
                    }
                }
            }
        }
    }

    #[test]
    fn every_supported_collect_has_balanced_inputs_for_all_branches() {
        let mut supported = 0;
        for (name, route) in &catalog().unwrap().routes {
            let Some(target) = name.strip_prefix("collect:") else {
                continue;
            };
            if route.steps.is_none() {
                continue;
            }
            supported += 1;
            for hive_slot in 1..=6 {
                for hive_bees in [1, 11, 12, 24, 25, 26, 50] {
                    for method in [MoveMethod::Walk, MoveMethod::Cannon] {
                        compile_route(
                            RouteKind::Collect,
                            target,
                            context(hive_slot, hive_bees, method),
                        )
                        .unwrap_or_else(|error| {
                            panic!("{name}/{hive_slot}/{hive_bees}/{method:?}: {error}")
                        });
                    }
                }
            }
        }
        assert_eq!(supported, 31);
    }

    #[test]
    fn bundled_sources_match_the_pinned_catalog_hashes() {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../native/macro/routes");
        for (name, route) in &catalog().unwrap().routes {
            assert!(
                route.file.starts_with("paths/") && route.file.ends_with(".lua"),
                "expected Sentra .lua path for {name}: {}",
                route.file
            );
            let path = root.join(&route.file);
            let hash = format!("{:x}", Sha256::digest(std::fs::read(path).unwrap()));
            assert_eq!(hash, route.sha256, "{name}");
        }
    }

    #[test]
    fn source_conditions_and_hive_distance_are_resolved_without_guessing() {
        let low = context(1, 11, MoveMethod::Walk);
        let high = context(6, 50, MoveMethod::Cannon);
        let honey1 = compile_route(RouteKind::Collect, "honeydis", low).unwrap();
        let honey6 = compile_route(RouteKind::Collect, "honeydis", high).unwrap();
        assert_eq!(
            honey1[1],
            RouteStep::Walk {
                tiles: 65.19999999999999,
                keys: vec![4]
            }
        );
        assert_eq!(
            honey6[1],
            RouteStep::Walk {
                tiles: 19.2,
                keys: vec![4]
            }
        );
        assert_eq!(
            ramp_steps(low).unwrap()[1],
            RouteStep::Walk {
                tiles: 5.199999999999999,
                keys: vec![7]
            }
        );
        assert!(
            compile_route(RouteKind::Field, "pine tree", high)
                .unwrap()
                .contains(&RouteStep::CheckpointCannon)
        );
        assert!(
            !compile_route(RouteKind::Field, "pine tree", low)
                .unwrap()
                .contains(&RouteStep::CheckpointCannon)
        );
        assert_ne!(
            compile_route(RouteKind::Return, "stump", low).unwrap(),
            compile_route(RouteKind::Return, "stump", high).unwrap()
        );
    }

    #[test]
    fn unknown_grammar_names_and_anchor_lowering_fail_closed() {
        let c = context(1, 25, MoveMethod::Walk);
        assert!(compile_route(RouteKind::Collect, "nightmm", c).is_ok());
        assert!(compile_route(RouteKind::Collect, "blueberrydis", c).is_ok());
        assert!(
            compile_route(
                RouteKind::Collect,
                "nightmm",
                context(1, 35, MoveMethod::Cannon)
            )
            .is_ok()
        );
        assert!(
            compile_route(
                RouteKind::Collect,
                "blueberrydis",
                context(1, 35, MoveMethod::Cannon)
            )
            .is_ok()
        );
        assert!(compile_route(RouteKind::Field, "missing", c).is_err());
        assert!(compile_route(RouteKind::Field, "../../sunflower", c).is_err());
        assert!(
            compile_route(
                RouteKind::Field,
                "sunflower",
                context(0, 25, MoveMethod::Walk)
            )
            .is_err()
        );
        assert!(
            step_actions(
                &RouteStep::CheckpointCannon,
                &MovementCalibration::default()
            )
            .is_err()
        );
        assert!(
            serde_json::from_str::<Instruction>(r#"{"op":"run","command":"anything"}"#).is_err()
        );
        assert!(validate_steps(&[RouteStep::Down { key: 26 }]).is_err());
    }

    #[test]
    fn distance_scaling_preserves_diagonal_and_explicit_hold_semantics() {
        let c = MovementCalibration {
            speed_studs_per_second: 32.0,
            key_delay_ms: 0,
            ..MovementCalibration::default()
        };
        let diagonal = step_actions(
            &RouteStep::Walk {
                tiles: 8.0,
                keys: vec![26, 7],
            },
            &c,
        )
        .unwrap();
        assert_eq!(diagonal.iter().map(|a| a.duration_ms).sum::<u32>(), 1000);
        assert!(diagonal.iter().all(|a| a.duration_ms <= MAX_WAIT_CHUNK_MS));
        let held = step_actions(
            &RouteStep::Walk {
                tiles: 8.0,
                keys: vec![],
            },
            &c,
        )
        .unwrap();
        assert!(held.iter().all(|a| a.kind == "wait"));
        assert_eq!(held.iter().map(|a| a.duration_ms).sum::<u32>(), 1000);
        let slower = MovementCalibration {
            speed_studs_per_second: 16.0,
            ..c
        };
        assert_eq!(
            step_actions(
                &RouteStep::Walk {
                    tiles: 8.0,
                    keys: vec![]
                },
                &slower
            )
            .unwrap()
            .iter()
            .map(|a| a.duration_ms)
            .sum::<u32>(),
            2000
        );
    }

    #[test]
    fn source_current_key_delay_assignment_preserves_the_explicit_increase() {
        let steps = compile_route(
            RouteKind::Return,
            "pinetree",
            context(1, 50, MoveMethod::Cannon),
        )
        .unwrap();
        // SetKeyDelay A_KeyDelay reads the current value; it does not restore
        // the value from before the source's 150+A_KeyDelay increase.
        assert_eq!(
            &steps[steps.len() - 5..],
            &[
                RouteStep::Down { key: 22 },
                RouteStep::Wait { duration_ms: 150 },
                RouteStep::Walk {
                    tiles: 4.0,
                    keys: vec![]
                },
                RouteStep::Up { key: 22 },
                RouteStep::Wait { duration_ms: 150 },
            ]
        );
    }

    #[test]
    fn route_preview_computes_lua_file_trace_and_walk_vs_cannon_times() {
        let pine = preview_route(
            RouteKind::Field,
            "Pine Tree",
            context(4, 35, MoveMethod::Cannon),
            32.0,
            50,
        )
        .unwrap();
        assert_eq!(pine.file, "paths/fields/pine_tree.lua");
        assert!(pine.uses_cannon && pine.uses_ramp);
        assert!(pine.points.len() >= 3);
        assert!(pine.cannon_seconds > 0.0 && pine.walk_seconds > pine.cannon_seconds);
        let night = preview_route(
            RouteKind::Collect,
            "nightmm",
            context(2, 25, MoveMethod::Walk),
            28.0,
            50,
        )
        .unwrap();
        assert_eq!(night.file, "paths/collections/night_memory_match.lua");
        assert!(night.estimated_seconds > 0.0);
    }

    #[test]
    fn route_preview_eta_matches_lowered_blender_approach_in_both_modes() {
        let calibration = MovementCalibration {
            speed_studs_per_second: 24.0,
            key_delay_ms: 500,
            ..MovementCalibration::default()
        };
        let planned_seconds = |context| {
            let steps = compile_route(RouteKind::Collect, "blender", context).unwrap();
            let elapsed_ms: u64 = steps
                .iter()
                .map(|step| {
                    if matches!(step, RouteStep::CheckpointCannon) {
                        return 4_000; // Preview allowance, not a planned input wait.
                    }
                    let steps = if matches!(step, RouteStep::GoRamp) {
                        ramp_steps(context).unwrap()
                    } else {
                        vec![step.clone()]
                    };
                    steps
                        .iter()
                        .flat_map(|step| step_actions(step, &calibration).unwrap())
                        .map(|action| u64::from(action.delay_ms) + u64::from(action.duration_ms))
                        .sum()
                })
                .sum();
            (elapsed_ms as f64 / 100.0).round() / 10.0
        };

        for hive_slot in 1..=6 {
            let walk = planned_seconds(context(hive_slot, 35, MoveMethod::Walk));
            let cannon = planned_seconds(context(hive_slot, 35, MoveMethod::Cannon));
            for (method, expected) in [(MoveMethod::Walk, walk), (MoveMethod::Cannon, cannon)] {
                let preview = preview_route(
                    RouteKind::Collect,
                    "blender",
                    context(hive_slot, 35, method),
                    calibration.speed_studs_per_second,
                    calibration.key_delay_ms,
                )
                .unwrap();
                assert_eq!(
                    preview.estimated_seconds, expected,
                    "Blender Hive {hive_slot} via {method:?}"
                );
                assert_eq!(preview.walk_seconds, walk);
                assert_eq!(preview.cannon_seconds, cannon);
            }
        }
    }

    #[test]
    fn route_preview_keeps_held_forward_during_ant_pass_side_step() {
        let preview = preview_route(
            RouteKind::Collect,
            "antpass",
            context(3, 35, MoveMethod::Walk),
            20.0,
            500,
        )
        .unwrap();
        let xy = |index: usize| (preview.points[index].x, preview.points[index].y);
        assert_eq!(xy(4), (-52.0, -7.5)); // Moving forward before the scoped right walk.
        assert_eq!(xy(5), (-48.46, -11.04)); // Forward and right are both down.
        assert_eq!(xy(6), (-48.46, -13.54)); // Only right releases before the key delay.
    }

    #[test]
    fn spawn_to_hive_steps_wall_clamp_and_reach_all_six_slots_with_balanced_keys() {
        let calibration = MovementCalibration::default();
        for slot in 1..=6u8 {
            let steps = spawn_to_hive_steps(slot).unwrap();
            assert!(
                matches!(
                    steps.first(),
                    Some(RouteStep::Walk { tiles, keys }) if *tiles >= 20.0 && keys == &[26]
                ),
                "slot {slot} must walk forward to clamp against the hive wall"
            );
            assert!(
                matches!(
                    steps.get(1),
                    Some(RouteStep::Walk { tiles, keys }) if (*tiles - 4.0).abs() < 1e-6 && keys == &[22]
                ),
                "slot {slot} must step back onto the hive pad row"
            );
            let mut held = BTreeSet::new();
            for step in &steps {
                for action in step_actions(step, &calibration).unwrap() {
                    if action.kind == "keyDown" {
                        held.insert(action.key);
                    } else if action.kind == "keyUp" {
                        held.remove(&action.key);
                    }
                }
            }
            assert!(held.is_empty(), "slot {slot} leaked held keys");
        }
        assert!(spawn_to_hive_steps(0).is_err());
        assert!(spawn_to_hive_steps(7).is_err());
    }
}
