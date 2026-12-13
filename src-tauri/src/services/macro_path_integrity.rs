//! Commanded return-anchor checks, not observed world coordinates.
//! The automatic return path assumes gathering ends where it began. Check the
//! full timed program and both outcomes of every forward image branch. Imported
//! patterns can be given a calibrated return leg before the next image check.
use super::{
    macro_motion::{self, Direction, MovementCalibration},
    macros::{Action, Program},
};
use crate::error::{AppError, Result};

const POSITION_TOLERANCE: f64 = 0.25;
fn timing_tolerance(speed: f64) -> f64 {
    // Each restored axis rounds by at most half a millisecond. Temporary
    // speeds above 200 need that finite timing resolution included in the
    // anchor tolerance; residuals still carry across passes rather than drift.
    POSITION_TOLERANCE.max(speed / 1000.0 * std::f64::consts::FRAC_1_SQRT_2 + 1e-6)
}
#[derive(Clone, Copy, Default, PartialEq)]
struct Boundary {
    x: f64,
    y: f64,
    yaw: u8,
    movement: u8,
}
impl Boundary {
    fn advance(&mut self, ms: u32, speed: f64) {
        let x = f64::from(i32::from(self.movement & 2 != 0) - i32::from(self.movement & 1 != 0));
        let y = f64::from(i32::from(self.movement & 4 != 0) - i32::from(self.movement & 8 != 0));
        let length = x.hypot(y);
        if length == 0.0 {
            return;
        }
        let distance = f64::from(ms) * speed / 1000.0 / length;
        let angle = f64::from(self.yaw) * std::f64::consts::FRAC_PI_4;
        self.x += (x * angle.cos() - y * angle.sin()) * distance;
        self.y += (x * angle.sin() + y * angle.cos()) * distance;
    }
    fn matches_mode(self, other: Self, tolerance: f64, check_xy: bool) -> bool {
        self.yaw == other.yaw
            && self.movement == other.movement
            && (!check_xy || (self.x - other.x).hypot(self.y - other.y) <= tolerance)
    }
    fn apply(&mut self, action: &Action, speed: f64) -> Result<()> {
        self.advance(action.delay_ms, speed);
        let bit = movement_bit(action.key);
        match action.kind.as_str() {
            "keyDown" => {
                self.movement |= bit;
                if action.key == 54 {
                    self.yaw = (self.yaw + 7) % 8;
                } else if action.key == 55 {
                    self.yaw = (self.yaw + 1) % 8;
                }
            }
            "keyUp" => self.movement &= !bit,
            "wait" => self.advance(action.duration_ms, speed),
            "waitImage" | "ifImage" if self.movement != 0 => {
                return Err(invalid(
                    "Automatic walk return cannot verify a pattern that waits for an image with movement keys held. Release movement before the check, or use recorded travel.",
                ));
            }
            _ => {}
        }
        Ok(())
    }
}
fn movement_bit(key: u32) -> u8 {
    match key {
        4 => 1,
        7 => 2,
        22 => 4,
        26 => 8,
        _ => 0,
    }
}
fn invalid(message: &str) -> AppError {
    AppError::InvalidInput(message.into())
}

/// Keeps rounding residuals across passes instead of multiplying the same
/// sub-millisecond displacement on every repetition. These are commanded
/// coordinates: the navigation observer still handles collisions and resets.
#[derive(Default)]
pub struct AnchorReturn {
    boundary: Boundary,
}
impl AnchorReturn {
    /// Close a linear compiled pattern before exposing its backpack exit. Its
    /// authored movement is retained, followed by camera and position recovery.
    /// The caller includes the added time in the gathering budget.
    pub fn finish_pass(
        &mut self,
        actions: &mut Vec<Action>,
        calibration: &MovementCalibration,
    ) -> Result<u64> {
        self.finish_pass_mode(actions, calibration, true)
    }
    /// Finish a wall-aligned pass by releasing held keys and restoring yaw to 0
    /// without injecting phantom X/Y walks over physical field boundaries.
    pub fn finish_yaw_only(
        &mut self,
        actions: &mut Vec<Action>,
        calibration: &MovementCalibration,
    ) -> Result<u64> {
        self.finish_pass_mode(actions, calibration, false)
    }
    fn finish_pass_mode(
        &mut self,
        actions: &mut Vec<Action>,
        calibration: &MovementCalibration,
        restore_xy: bool,
    ) -> Result<u64> {
        calibration.validate_effective()?;
        let speed = calibration.speed_studs_per_second;
        let tolerance = timing_tolerance(speed);
        for action in actions.iter() {
            if matches!(action.kind.as_str(), "ifImage" | "waitImage") {
                return Err(invalid(
                    "Pattern return planning requires a linear movement pass",
                ));
            }
            self.boundary.apply(action, speed)?;
        }
        if !restore_xy {
            self.boundary.x = 0.0;
            self.boundary.y = 0.0;
        }
        if self
            .boundary
            .matches_mode(Boundary::default(), tolerance, restore_xy)
        {
            return Ok(0);
        }
        let mut recovery = Vec::new();
        for key in [4, 7, 22, 26] {
            if self.boundary.movement & movement_bit(key) != 0 {
                recovery.push(Action {
                    kind: "keyUp".into(),
                    key,
                    ..Action::default()
                });
            }
        }
        let clockwise = (8 - self.boundary.yaw) % 8;
        let counterclockwise = self.boundary.yaw;
        let (key, turns) = if counterclockwise < clockwise {
            (54, counterclockwise)
        } else {
            (55, clockwise)
        };
        for _ in 0..turns {
            recovery.extend([
                Action {
                    kind: "keyDown".into(),
                    key,
                    ..Action::default()
                },
                Action {
                    duration_ms: 10,
                    ..Action::default()
                },
                Action {
                    kind: "keyUp".into(),
                    key,
                    ..Action::default()
                },
                Action {
                    duration_ms: calibration.key_delay_ms,
                    ..Action::default()
                },
            ]);
        }
        if restore_xy {
            // With the field camera restored, undo the two displacement components.
            // Split long legs to retain the native per-action duration limit.
            for (offset, positive, negative) in [
                (self.boundary.x, Direction::Left, Direction::Right),
                (self.boundary.y, Direction::Forward, Direction::Back),
            ] {
                let direction = if offset > 0.0 { positive } else { negative };
                let mut remaining_ms = (offset.abs() / speed * 1000.0).round() as u64;
                while remaining_ms > 0 {
                    let duration_ms = remaining_ms.min(3_600_000) as u32;
                    recovery.extend(macro_motion::walk_for_ms(
                        direction,
                        duration_ms,
                        calibration.key_delay_ms,
                    )?);
                    remaining_ms -= u64::from(duration_ms);
                }
            }
        }
        let mut added_ms = 0;
        for action in &recovery {
            self.boundary.apply(action, speed)?;
            added_ms += u64::from(action.delay_ms) + u64::from(action.duration_ms);
        }
        if !self
            .boundary
            .matches_mode(Boundary::default(), tolerance, restore_xy)
        {
            return Err(invalid(
                "The automatic pattern return could not restore its anchor",
            ));
        }
        actions.extend(recovery);
        Ok(added_ms)
    }
}
pub fn validate_closed(program: &Program, calibration: &MovementCalibration) -> Result<()> {
    program.validate()?;
    calibration.validate_effective()?;
    let wall_aligned = program
        .extra
        .get("allowWallAlignedAnchor")
        .and_then(|value| value.as_bool())
        .unwrap_or(false);
    let check_xy = !wall_aligned;
    let speed = calibration.speed_studs_per_second / program.speed;
    let tolerance = timing_tolerance(speed);
    let mut state = Boundary::default();
    let mut boundaries = Vec::with_capacity(program.actions.len() + 1);
    boundaries.push(state);
    for action in &program.actions {
        state.apply(action, speed)?;
        boundaries.push(state);
    }
    for (index, action) in program.actions.iter().enumerate() {
        if action.kind != "ifImage" {
            continue;
        }
        let target = (index + 1)
            .checked_add(action.skip_count as usize)
            .and_then(|target| boundaries.get(target))
            .ok_or_else(|| invalid("Invalid gathering image branch"))?;
        let origin = boundaries[index + 1];
        // Backpack branches jump to cleanup, which must add no displacement.
        // Accept separately rounded anchor returns without compounding their
        // error with another movement suffix after the branch target.
        let origin_restores = origin.matches_mode(Boundary::default(), tolerance, check_xy);
        let target_matches_end = if check_xy {
            *target == state
        } else {
            target.yaw == state.yaw && target.movement == state.movement
        };
        let branch_matches = origin.matches_mode(*target, tolerance, check_xy)
            || (origin_restores && target_matches_end);
        if !branch_matches {
            return Err(invalid(
                "An early image exit skips movement that restores the field starting point. Use a closed pattern or recorded travel.",
            ));
        }
    }
    if !state.matches_mode(Boundary::default(), tolerance, check_xy) {
        return Err(invalid(
            "This pattern finishes away from its field starting point. Automatic walk return requires a closed pattern; add its return movement or use recorded travel.",
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::{
        macro_bss::BssProfile,
        macro_motion::{self, Direction},
        macros::Action,
    };
    use std::collections::HashMap;
    fn program(actions: Vec<Action>) -> Program {
        Program {
            version: 2,
            id: "closed".into(),
            name: "closed".into(),
            description: String::new(),
            actions,
            speed: 1.0,
            loops: 1,
            account_id: None,
            extra: HashMap::new(),
        }
    }
    #[test]
    fn closed_walks_and_builtin_patterns_preserve_the_return_anchor() {
        let calibration = MovementCalibration::default();
        for pattern in ["rectangle", "snake", "stationary"] {
            for rotation in [0, 90, 180, 270] {
                for rows in [1, 2, 5] {
                    let profile = BssProfile {
                        pattern: pattern.into(),
                        gather_seconds: 60,
                        rows,
                        pattern_rotation: rotation,
                        movement: Some(calibration),
                        ..BssProfile::default()
                    };
                    let program = profile.cycle("test", &[], (0, 0)).unwrap();
                    validate_closed(&program, &calibration).unwrap();
                }
            }
        }
        let outward = macro_motion::walk(Direction::ForwardRight, 8.0, &calibration).unwrap();
        assert!(validate_closed(&program(outward.clone()), &calibration).is_err());
        let mut closed = outward;
        closed.extend(macro_motion::walk(Direction::BackLeft, 8.0, &calibration).unwrap());
        validate_closed(&program(closed), &calibration).unwrap();
    }
    #[test]
    fn an_image_branch_must_skip_a_closed_batch_even_if_the_full_program_closes() {
        let calibration = MovementCalibration::default();
        let mut outward = macro_motion::walk(Direction::Forward, 8.0, &calibration).unwrap();
        let count = outward.len() as u32;
        outward.extend(macro_motion::walk(Direction::Back, 8.0, &calibration).unwrap());
        let mut actions = vec![Action {
            kind: "ifImage".into(),
            template_id: 1,
            skip_count: outward.len() as u32,
            ..Action::default()
        }];
        actions.extend(outward);
        validate_closed(&program(actions.clone()), &calibration).unwrap();
        actions[0].skip_count = count;
        assert!(validate_closed(&program(actions), &calibration).is_err());
    }
    #[test]
    fn variable_image_waits_with_held_movement_cannot_prove_a_return_position() {
        let calibration = MovementCalibration::default();
        let actions = vec![
            Action {
                kind: "keyDown".into(),
                key: 26,
                ..Action::default()
            },
            Action {
                kind: "waitImage".into(),
                template_id: 1,
                duration_ms: 1000,
                ..Action::default()
            },
            Action {
                kind: "keyUp".into(),
                key: 26,
                ..Action::default()
            },
        ];
        assert!(validate_closed(&program(actions), &calibration).is_err());
    }
    #[test]
    fn wall_aligned_script_restores_yaw_without_phantom_cross_field_walks() {
        let calibration = MovementCalibration::default();
        let profile = BssProfile {
            automatic_navigation: true,
            pattern: "script".into(),
            script_pattern: Some(crate::services::macro_bss::ScriptPattern {
                name: "WallAlignTest".into(),
                source:
                    "SetName('WallAlignTest')\nWalkAlign(Left, 65)\nSetYaw(6)\nWalk(Forward, 12)"
                        .into(),
            }),
            gather_seconds: 15,
            movement: Some(calibration),
            ..BssProfile::default()
        };
        let compiled = profile.cycle("test", &[], (0, 0)).unwrap();
        assert_eq!(
            compiled.extra.get("allowWallAlignedAnchor"),
            Some(&serde_json::json!(true))
        );
        validate_closed(&compiled, &calibration).unwrap();
        let right_holds: u32 = compiled
            .actions
            .iter()
            .filter(|a| a.kind == "keyDown" && a.key == 7)
            .count() as u32;
        assert_eq!(
            right_holds, 0,
            "wall-aligned pass must not walk phantom Right distance back across the wall"
        );
        let yaw_taps: u32 = compiled
            .actions
            .iter()
            .filter(|a| a.kind == "keyDown" && matches!(a.key, 54 | 55))
            .count() as u32;
        assert_eq!(
            yaw_taps % 4,
            0,
            "SetYaw(6) + automatic yaw restore = 2+2 = 4 taps"
        );
    }
}
