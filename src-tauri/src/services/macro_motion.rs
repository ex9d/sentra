//! Distance-aware input planning from explicit user calibration. These timings
//! estimate commanded movement and do not establish observed game position.
use super::macros::Action;
use crate::error::{AppError, Result};
use serde::{Deserialize, Serialize};

pub(crate) const MAX_EFFECTIVE_SPEED: f64 = 2000.0;

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct MovementCalibration {
    pub speed_studs_per_second: f64,
    pub key_delay_ms: u32,
    pub leg_studs: f64,
}

impl Default for MovementCalibration {
    fn default() -> Self {
        Self {
            speed_studs_per_second: 32.0,
            key_delay_ms: 50,
            leg_studs: 8.0,
        }
    }
}

impl MovementCalibration {
    pub fn validate(&self) -> Result<()> {
        if !self.speed_studs_per_second.is_finite()
            || !(1.0..=200.0).contains(&self.speed_studs_per_second)
            || self.key_delay_ms > 500
            || !self.leg_studs.is_finite()
            || !(0.25..=200.0).contains(&self.leg_studs)
        {
            return Err(AppError::InvalidInput(
                "Movement calibration requires speed 1–200 studs/s, legs 0.25–200 studs, and key delay 0–500 ms".into(),
            ));
        }
        Ok(())
    }

    /// Host-derived temporary buffs can exceed the account's unbuffed cap.
    /// Keep persisted/user calibration validation separate from this planner.
    pub(crate) fn validate_effective(&self) -> Result<()> {
        if !self.speed_studs_per_second.is_finite()
            || !(1.0..=MAX_EFFECTIVE_SPEED).contains(&self.speed_studs_per_second)
        {
            return Err(AppError::InvalidInput(
                "Effective movement speed is outside the supported range".into(),
            ));
        }
        Self {
            speed_studs_per_second: self.speed_studs_per_second.min(200.0),
            ..*self
        }
        .validate()
    }

    pub fn leg_duration_ms(&self) -> Result<u32> {
        self.duration_ms(self.leg_studs)
    }

    fn duration_ms(&self, distance_studs: f64) -> Result<u32> {
        self.validate()?;
        self.distance_duration_ms(distance_studs)
    }

    fn distance_duration_ms(&self, distance_studs: f64) -> Result<u32> {
        if !distance_studs.is_finite() || !(0.25..=200.0).contains(&distance_studs) {
            return Err(AppError::InvalidInput(
                "Walk distance must be between 0.25 and 200 studs".into(),
            ));
        }
        Ok((distance_studs / self.speed_studs_per_second * 1000.0)
            .round()
            .max(1.0) as u32)
    }
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Direction {
    Forward,
    Back,
    Left,
    Right,
    ForwardLeft,
    ForwardRight,
    BackLeft,
    BackRight,
}

impl Direction {
    /// Mirror in the pattern's local horizontal axis, then rotate clockwise.
    /// This changes physical WASD headings; it does not move the game camera.
    pub fn oriented(self, rotation: u32, invert: bool) -> Result<Self> {
        let (mut x, mut y) = match self {
            Self::Forward => (0, -1),
            Self::Back => (0, 1),
            Self::Left => (-1, 0),
            Self::Right => (1, 0),
            Self::ForwardLeft => (-1, -1),
            Self::ForwardRight => (1, -1),
            Self::BackLeft => (-1, 1),
            Self::BackRight => (1, 1),
        };
        if invert {
            x = -x;
        }
        match rotation {
            0 => {}
            90 => (x, y) = (-y, x),
            180 => (x, y) = (-x, -y),
            270 => (x, y) = (y, -x),
            _ => {
                return Err(AppError::InvalidInput(
                    "Pattern rotation must be 0, 90, 180, or 270 degrees".into(),
                ));
            }
        }
        Ok(match (x, y) {
            (0, -1) => Self::Forward,
            (0, 1) => Self::Back,
            (-1, 0) => Self::Left,
            (1, 0) => Self::Right,
            (-1, -1) => Self::ForwardLeft,
            (1, -1) => Self::ForwardRight,
            (-1, 1) => Self::BackLeft,
            (1, 1) => Self::BackRight,
            _ => unreachable!("Orientation preserves a nonzero unit heading"),
        })
    }

    fn keys(self) -> &'static [u32] {
        match self {
            Self::Forward => &[26],
            Self::Back => &[22],
            Self::Left => &[4],
            Self::Right => &[7],
            Self::ForwardLeft => &[26, 4],
            Self::ForwardRight => &[26, 7],
            Self::BackLeft => &[22, 4],
            Self::BackRight => &[22, 7],
        }
    }
}

pub fn walk(
    direction: Direction,
    distance_studs: f64,
    calibration: &MovementCalibration,
) -> Result<Vec<Action>> {
    // Distance is total travel along a normalized heading, rather than distance
    // along each axis. Simultaneous diagonal keys therefore share one hold time.
    let duration_ms = calibration.duration_ms(distance_studs)?;
    walk_for_ms(direction, duration_ms, calibration.key_delay_ms)
}

pub(crate) fn walk_effective(
    direction: Direction,
    distance_studs: f64,
    calibration: &MovementCalibration,
) -> Result<Vec<Action>> {
    calibration.validate_effective()?;
    walk_for_ms(
        direction,
        calibration.distance_duration_ms(distance_studs)?,
        calibration.key_delay_ms,
    )
}

/// Plan one balanced input leg for legacy profiles calibrated in milliseconds.
pub fn walk_for_ms(
    direction: Direction,
    duration_ms: u32,
    key_delay_ms: u32,
) -> Result<Vec<Action>> {
    if !(1..=3_600_000).contains(&duration_ms) || key_delay_ms > 500 {
        return Err(AppError::InvalidInput(
            "Walk duration must be 1–3600000 ms and key delay 0–500 ms".into(),
        ));
    }
    let keys = direction.keys();
    let mut actions = Vec::with_capacity(keys.len() * 2 + 2);
    for key in keys {
        actions.push(Action {
            kind: "keyDown".into(),
            key: *key,
            ..Action::default()
        });
    }
    actions.push(Action {
        duration_ms,
        ..Action::default()
    });
    for key in keys.iter().rev() {
        actions.push(Action {
            kind: "keyUp".into(),
            key: *key,
            ..Action::default()
        });
    }
    if key_delay_ms > 0 {
        actions.push(Action {
            duration_ms: key_delay_ms,
            ..Action::default()
        });
    }
    Ok(actions)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn movement_duration_doubles_when_calibrated_speed_halves() {
        let mut calibration = MovementCalibration::default();
        assert_eq!(calibration.leg_duration_ms().unwrap(), 250);
        calibration.speed_studs_per_second /= 2.0;
        assert_eq!(calibration.leg_duration_ms().unwrap(), 500);
    }

    #[test]
    fn normalized_diagonal_has_balanced_edges_and_one_hold_interval() {
        let calibration = MovementCalibration {
            key_delay_ms: 0,
            ..MovementCalibration::default()
        };
        let diagonal = walk(Direction::ForwardLeft, 8.0, &calibration).unwrap();
        let kinds_and_keys: Vec<_> = diagonal
            .iter()
            .map(|action| (action.kind.as_str(), action.key))
            .collect();
        assert_eq!(
            kinds_and_keys,
            vec![
                ("keyDown", 26),
                ("keyDown", 4),
                ("wait", 0),
                ("keyUp", 4),
                ("keyUp", 26)
            ]
        );
        let cardinal = walk(Direction::Forward, 8.0, &calibration).unwrap();
        assert_eq!(diagonal[2].duration_ms, cardinal[1].duration_ms);
        assert_eq!(diagonal[2].duration_ms, 250);
    }

    #[test]
    fn key_delay_is_applied_after_releasing_the_direction() {
        let actions = walk(Direction::Back, 8.0, &MovementCalibration::default()).unwrap();
        assert_eq!(actions[2].kind, "keyUp");
        assert_eq!(actions[3].kind, "wait");
        assert_eq!(actions[3].duration_ms, 50);
    }

    #[test]
    fn orientation_changes_physical_headings_and_rejects_other_angles() {
        assert_eq!(Direction::Forward.oriented(90, false).unwrap().keys(), &[7]);
        assert_eq!(Direction::Right.oriented(90, true).unwrap().keys(), &[26]);
        assert_eq!(
            Direction::ForwardLeft.oriented(180, true).unwrap().keys(),
            &[22, 4]
        );
        assert!(Direction::Forward.oriented(45, false).is_err());
        assert!(walk_for_ms(Direction::Forward, 0, 0).is_err());
        assert!(walk_for_ms(Direction::Forward, 3_600_001, 0).is_err());
        assert!(walk_for_ms(Direction::Forward, 100, 501).is_err());
    }

    #[test]
    fn invalid_calibration_and_distance_are_rejected_before_input_planning() {
        for calibration in [
            MovementCalibration {
                speed_studs_per_second: f64::NAN,
                ..MovementCalibration::default()
            },
            MovementCalibration {
                speed_studs_per_second: 0.0,
                ..MovementCalibration::default()
            },
            MovementCalibration {
                leg_studs: 201.0,
                ..MovementCalibration::default()
            },
            MovementCalibration {
                key_delay_ms: 501,
                ..MovementCalibration::default()
            },
        ] {
            assert!(calibration.leg_duration_ms().is_err());
            assert!(walk(Direction::Forward, 8.0, &calibration).is_err());
        }
        for distance in [f64::NAN, f64::INFINITY, -1.0, 0.0, 200.1] {
            assert!(
                walk(
                    Direction::Forward,
                    distance,
                    &MovementCalibration::default()
                )
                .is_err()
            );
        }
    }
}
