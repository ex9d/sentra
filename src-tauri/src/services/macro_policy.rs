//! Independent, deterministic BSS decisions from explicitly supplied observations.
//!
//! Revolution 0.9d-hotfix2's installed engine-caps.json declares reachability,
//! confirmation, age, pick score, commitment, interruption, and zone concepts.
//! Its exact scoring formulas are not established by that declaration. These
//! configurable rules are Sentra's own implementation, not recovered formulas.
//! This module never captures a frame, invents observations, or dispatches input.
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct ConversionPolicy {
    pub min_gather_ms: u64,
    pub max_gather_ms: u64,
    pub backpack_percent: f64,
    pub max_frame_age_ms: u64,
}
impl Default for ConversionPolicy {
    fn default() -> Self {
        Self {
            min_gather_ms: 0,
            max_gather_ms: 600_000,
            backpack_percent: 90.0,
            max_frame_age_ms: 1000,
        }
    }
}
impl ConversionPolicy {
    pub fn validate(&self) -> Result<(), PolicyError> {
        if self.max_gather_ms == 0
            || self.min_gather_ms > self.max_gather_ms
            || !self.backpack_percent.is_finite()
            || !(0.0..=100.0).contains(&self.backpack_percent)
            || self.backpack_percent == 0.0
            || self.max_frame_age_ms == 0
        {
            return Err(PolicyError::InvalidConfiguration(
                "Invalid conversion duration, backpack threshold, or frame-age limit".into(),
            ));
        }
        Ok(())
    }
    /// Time gating alone. The caller must separately verify an actual full-bag image.
    pub fn allows_backpack_conversion(&self, elapsed_ms: u64) -> bool {
        elapsed_ms >= self.min_gather_ms
    }
    pub fn time_limit_reached(&self, elapsed_ms: u64) -> bool {
        elapsed_ms >= self.max_gather_ms
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct TokenPolicy {
    pub max_token_age_ms: u64,
    pub margin_required: f64,
    pub score_ratio: f64,
    pub required_streak: u32,
    pub prefer_multiplier: f64,
    pub avoid_multiplier: f64,
}
impl Default for TokenPolicy {
    fn default() -> Self {
        Self {
            max_token_age_ms: 5000,
            margin_required: 0.0,
            score_ratio: 1.15,
            required_streak: 3,
            prefer_multiplier: 1.1,
            avoid_multiplier: 0.5,
        }
    }
}
impl TokenPolicy {
    fn validate(&self) -> Result<(), PolicyError> {
        if self.max_token_age_ms == 0
            || !(1..=120).contains(&self.required_streak)
            || ![
                self.margin_required,
                self.score_ratio,
                self.prefer_multiplier,
                self.avoid_multiplier,
            ]
            .iter()
            .all(|value| value.is_finite())
            || self.margin_required < 0.0
            || self.score_ratio < 1.0
            || !(1.0..=10.0).contains(&self.prefer_multiplier)
            || !(0.0..=1.0).contains(&self.avoid_multiplier)
        {
            return Err(PolicyError::InvalidConfiguration(
                "Invalid token age, score, zone weight, or interrupt streak".into(),
            ));
        }
        Ok(())
    }
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Position {
    pub x: f64,
    pub y: f64,
}
impl Position {
    fn valid(self) -> bool {
        self.x.is_finite()
            && self.y.is_finite()
            && (0.0..=1.0).contains(&self.x)
            && (0.0..=1.0).contains(&self.y)
    }
}
#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ZoneKind {
    Prefer,
    Avoid,
    NoTravel,
    HubBand,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ZoneRect {
    pub kind: ZoneKind,
    pub min: Position,
    pub max: Position,
}
impl ZoneRect {
    fn valid(&self) -> bool {
        self.min.valid() && self.max.valid() && self.min.x < self.max.x && self.min.y < self.max.y
    }
    fn contains(&self, point: Position) -> bool {
        point.x >= self.min.x
            && point.x <= self.max.x
            && point.y >= self.min.y
            && point.y <= self.max.y
    }
    fn intersects(&self, from: Position, to: Position) -> bool {
        let (mut enter, mut leave) = (0.0_f64, 1.0_f64);
        for (origin, delta, low, high) in [
            (from.x, to.x - from.x, self.min.x, self.max.x),
            (from.y, to.y - from.y, self.min.y, self.max.y),
        ] {
            if delta == 0.0 {
                if origin < low || origin > high {
                    return false;
                }
            } else {
                let (first, second) = ((low - origin) / delta, (high - origin) / delta);
                enter = enter.max(first.min(second));
                leave = leave.min(first.max(second));
                if enter > leave {
                    return false;
                }
            }
        }
        true
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct Observation {
    /// Same monotonic millisecond clock as PolicyInput::now_ms. No wall-clock mixing.
    pub observed_at_ms: u64,
    pub backpack_percent: Option<f64>,
    pub disconnected: Option<bool>,
    pub dead: Option<bool>,
    pub player_position: Option<Position>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TokenCandidate {
    pub id: u64,
    pub confirmed: bool,
    pub can_reach: bool,
    pub age_ms: u64,
    pub pick_score: f64,
    pub preempt_tier: u32,
    pub position: Option<Position>,
}
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct Commitment {
    pub target_id: Option<u64>,
    pub score: f64,
    pub preempt_tier: u32,
    pub uninterruptible: bool,
}
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct PolicyRequest {
    pub now_ms: u64,
    pub elapsed_ms: u64,
    pub observation: Option<Observation>,
    pub candidates: Vec<TokenCandidate>,
    pub commitment: Commitment,
    pub zones: Vec<ZoneRect>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EvaluationBatch {
    #[serde(default)]
    pub conversion: ConversionPolicy,
    #[serde(default)]
    pub tokens: TokenPolicy,
    pub frames: Vec<PolicyRequest>,
}
pub fn inspect_batch(batch: EvaluationBatch) -> Result<Vec<Decision>, PolicyError> {
    if batch.frames.is_empty()
        || batch.frames.len() > 256
        || batch
            .frames
            .iter()
            .any(|frame| frame.candidates.len() > 512 || frame.zones.len() > 64)
    {
        return Err(PolicyError::InvalidConfiguration(
            "Provide 1–256 observations with at most 512 tokens and 64 zones per frame".into(),
        ));
    }
    let mut engine = PolicyEngine::new(batch.conversion, batch.tokens)?;
    batch
        .frames
        .iter()
        .map(|frame| engine.evaluate(frame.input()))
        .collect()
}
impl PolicyRequest {
    pub fn input(&self) -> PolicyInput<'_> {
        PolicyInput {
            now_ms: self.now_ms,
            elapsed_ms: self.elapsed_ms,
            observation: self.observation.as_ref(),
            candidates: &self.candidates,
            commitment: &self.commitment,
            zones: &self.zones,
        }
    }
}
pub struct PolicyInput<'a> {
    pub now_ms: u64,
    pub elapsed_ms: u64,
    pub observation: Option<&'a Observation>,
    pub candidates: &'a [TokenCandidate],
    pub commitment: &'a Commitment,
    pub zones: &'a [ZoneRect],
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Reason {
    MissingObservation,
    StaleObservation,
    FutureObservation,
    OutOfOrderObservation,
    MissingPosition,
    ForbiddenPosition,
    Disconnected,
    Dead,
    MaximumGatherDuration,
    BackpackThreshold,
    UninterruptibleCommitment,
    NoEligibleToken,
    CurrentTarget,
    ScoreMargin,
    InterruptStreak,
    EligibleToken,
    HigherPriorityToken,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Decision {
    /// No new motion is authorized. Callers must pause/release held input.
    Wait {
        reason: Reason,
    },
    /// Select the configured gathering strategy. Its actual route must still
    /// satisfy the caller's movement geometry and input ownership checks.
    Gather {
        reason: Reason,
    },
    Keep {
        reason: Reason,
    },
    Token {
        token_id: u64,
        score: f64,
        in_hub_band: bool,
        reason: Reason,
    },
    Convert {
        reason: Reason,
    },
    Recover {
        reason: Reason,
    },
}
#[derive(Clone, Debug, thiserror::Error, PartialEq, Eq)]
pub enum PolicyError {
    #[error("{0}")]
    InvalidConfiguration(String),
    #[error("{0}")]
    InvalidObservation(String),
}

pub struct PolicyEngine {
    conversion: ConversionPolicy,
    tokens: TokenPolicy,
    last_frame_ms: Option<u64>,
    pending: Option<(u64, u32)>,
    seen_ids: HashSet<u64>,
}
impl PolicyEngine {
    pub fn new(conversion: ConversionPolicy, tokens: TokenPolicy) -> Result<Self, PolicyError> {
        conversion.validate()?;
        tokens.validate()?;
        Ok(Self {
            conversion,
            tokens,
            last_frame_ms: None,
            pending: None,
            seen_ids: HashSet::new(),
        })
    }
    pub fn evaluate(&mut self, input: PolicyInput<'_>) -> Result<Decision, PolicyError> {
        let Some(frame) = input.observation else {
            self.pending = None;
            return Ok(Decision::Wait {
                reason: Reason::MissingObservation,
            });
        };
        let invalid = |message: &str| PolicyError::InvalidObservation(message.into());
        if frame
            .backpack_percent
            .is_some_and(|value| !value.is_finite() || !(0.0..=100.0).contains(&value))
            || frame
                .player_position
                .is_some_and(|position| !position.valid())
            || !input.commitment.score.is_finite()
            || input.commitment.score < 0.0
            || input.zones.len() > 64
            || input.zones.iter().any(|zone| !zone.valid())
            || input.candidates.len() > 4096
        {
            self.pending = None;
            return Err(invalid(
                "Invalid observation, commitment score, or zone geometry",
            ));
        }
        let wait_reason = if frame.observed_at_ms > input.now_ms {
            Some(Reason::FutureObservation)
        } else if input.now_ms - frame.observed_at_ms > self.conversion.max_frame_age_ms {
            Some(Reason::StaleObservation)
        } else if self
            .last_frame_ms
            .is_some_and(|previous| frame.observed_at_ms < previous)
        {
            Some(Reason::OutOfOrderObservation)
        } else {
            None
        };
        if let Some(reason) = wait_reason {
            self.pending = None;
            return Ok(Decision::Wait { reason });
        }
        let new_frame = self.last_frame_ms != Some(frame.observed_at_ms);
        self.last_frame_ms = Some(frame.observed_at_ms);
        if frame.disconnected == Some(true) {
            self.pending = None;
            return Ok(Decision::Recover {
                reason: Reason::Disconnected,
            });
        }
        if frame.dead == Some(true) {
            self.pending = None;
            return Ok(Decision::Recover {
                reason: Reason::Dead,
            });
        }
        if input.commitment.uninterruptible {
            self.pending = None;
            return Ok(Decision::Keep {
                reason: Reason::UninterruptibleCommitment,
            });
        }
        if self.conversion.time_limit_reached(input.elapsed_ms) {
            self.pending = None;
            return Ok(Decision::Convert {
                reason: Reason::MaximumGatherDuration,
            });
        }
        if self.conversion.allows_backpack_conversion(input.elapsed_ms)
            && frame
                .backpack_percent
                .is_some_and(|percent| percent >= self.conversion.backpack_percent)
        {
            self.pending = None;
            return Ok(Decision::Convert {
                reason: Reason::BackpackThreshold,
            });
        }
        if input
            .zones
            .iter()
            .any(|zone| zone.kind == ZoneKind::NoTravel)
        {
            let Some(position) = frame.player_position else {
                self.pending = None;
                return Ok(Decision::Wait {
                    reason: Reason::MissingPosition,
                });
            };
            if input
                .zones
                .iter()
                .any(|zone| zone.kind == ZoneKind::NoTravel && zone.contains(position))
            {
                self.pending = None;
                return Ok(Decision::Wait {
                    reason: Reason::ForbiddenPosition,
                });
            }
        }
        self.seen_ids.clear();
        let mut best: Option<(&TokenCandidate, f64, bool)> = None;
        for candidate in input.candidates {
            if !self.seen_ids.insert(candidate.id)
                || !candidate.pick_score.is_finite()
                || candidate.pick_score < 0.0
                || candidate.position.is_some_and(|point| !point.valid())
            {
                self.pending = None;
                return Err(invalid(
                    "Token identities, scores, and positions must be valid",
                ));
            }
            if !candidate.confirmed
                || !candidate.can_reach
                || candidate.age_ms > self.tokens.max_token_age_ms
            {
                continue;
            }
            let mut score = candidate.pick_score;
            let mut hub_band = false;
            let mut forbidden = false;
            if !input.zones.is_empty() {
                let Some(point) = candidate.position else {
                    continue;
                };
                for zone in input.zones {
                    if zone.kind == ZoneKind::NoTravel {
                        forbidden |= frame
                            .player_position
                            .is_some_and(|origin| zone.intersects(origin, point));
                    } else if zone.contains(point) {
                        match zone.kind {
                            ZoneKind::Prefer => score *= self.tokens.prefer_multiplier,
                            ZoneKind::Avoid => score *= self.tokens.avoid_multiplier,
                            ZoneKind::HubBand => hub_band = true,
                            ZoneKind::NoTravel => {}
                        }
                    }
                }
            }
            if !score.is_finite() {
                self.pending = None;
                return Err(invalid("Weighted token score is outside the numeric range"));
            }
            if forbidden {
                continue;
            }
            let replace = best.is_none_or(|(previous, previous_score, _)| {
                candidate.preempt_tier > previous.preempt_tier
                    || (candidate.preempt_tier == previous.preempt_tier
                        && (score > previous_score
                            || (score == previous_score
                                && (input.commitment.target_id == Some(candidate.id)
                                    || (input.commitment.target_id != Some(previous.id)
                                        && candidate.id < previous.id)))))
            });
            if replace {
                best = Some((candidate, score, hub_band));
            }
        }
        let Some((candidate, score, hub_band)) = best else {
            self.pending = None;
            return Ok(Decision::Gather {
                reason: Reason::NoEligibleToken,
            });
        };
        if input.commitment.target_id == Some(candidate.id) {
            self.pending = None;
            return Ok(Decision::Keep {
                reason: Reason::CurrentTarget,
            });
        }
        let higher_tier = candidate.preempt_tier > input.commitment.preempt_tier;
        if input.commitment.target_id.is_some() {
            if !higher_tier
                && (candidate.preempt_tier < input.commitment.preempt_tier
                    || score < input.commitment.score + self.tokens.margin_required
                    || score < input.commitment.score * self.tokens.score_ratio)
            {
                self.pending = None;
                return Ok(Decision::Keep {
                    reason: Reason::ScoreMargin,
                });
            }
            let streak = match self.pending {
                Some((id, count)) if id == candidate.id => {
                    count.saturating_add(u32::from(new_frame))
                }
                _ => u32::from(new_frame),
            };
            self.pending = Some((candidate.id, streak));
            if streak < self.tokens.required_streak {
                return Ok(Decision::Keep {
                    reason: Reason::InterruptStreak,
                });
            }
        }
        self.pending = None;
        Ok(Decision::Token {
            token_id: candidate.id,
            score,
            in_hub_band: hub_band,
            reason: if higher_tier {
                Reason::HigherPriorityToken
            } else {
                Reason::EligibleToken
            },
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn frame(at: u64) -> Observation {
        Observation {
            observed_at_ms: at,
            ..Observation::default()
        }
    }
    fn candidate(id: u64, score: f64) -> TokenCandidate {
        TokenCandidate {
            id,
            confirmed: true,
            can_reach: true,
            age_ms: 0,
            pick_score: score,
            preempt_tier: 0,
            position: None,
        }
    }
    fn engine() -> PolicyEngine {
        PolicyEngine::new(
            ConversionPolicy {
                min_gather_ms: 5000,
                max_gather_ms: 10_000,
                ..ConversionPolicy::default()
            },
            TokenPolicy::default(),
        )
        .unwrap()
    }
    fn request(at: u64) -> PolicyRequest {
        PolicyRequest {
            now_ms: at,
            observation: Some(frame(at)),
            ..PolicyRequest::default()
        }
    }
    #[test]
    fn missing_and_stale_observations_never_authorize_motion() {
        let mut engine = engine();
        let mut input = request(2000);
        input.observation = None;
        assert_eq!(
            engine.evaluate(input.input()).unwrap(),
            Decision::Wait {
                reason: Reason::MissingObservation
            }
        );
        input.observation = Some(frame(1));
        assert_eq!(
            engine.evaluate(input.input()).unwrap(),
            Decision::Wait {
                reason: Reason::StaleObservation
            }
        );
        input.observation = Some(frame(2001));
        assert_eq!(
            engine.evaluate(input.input()).unwrap(),
            Decision::Wait {
                reason: Reason::FutureObservation
            }
        );
    }
    #[test]
    fn conversion_honors_minimum_unknown_capacity_and_maximum() {
        let mut engine = engine();
        let mut input = request(1000);
        input.elapsed_ms = 4999;
        input.observation.as_mut().unwrap().backpack_percent = Some(100.0);
        assert!(matches!(
            engine.evaluate(input.input()).unwrap(),
            Decision::Gather { .. }
        ));
        input.elapsed_ms = 5000;
        assert_eq!(
            engine.evaluate(input.input()).unwrap(),
            Decision::Convert {
                reason: Reason::BackpackThreshold
            }
        );
        input.observation.as_mut().unwrap().backpack_percent = None;
        assert!(matches!(
            engine.evaluate(input.input()).unwrap(),
            Decision::Gather { .. }
        ));
        input.elapsed_ms = 10_000;
        assert_eq!(
            engine.evaluate(input.input()).unwrap(),
            Decision::Convert {
                reason: Reason::MaximumGatherDuration
            }
        );
    }
    #[test]
    fn unconfirmed_unreachable_and_old_tokens_are_excluded() {
        let mut engine = engine();
        let mut input = request(1000);
        let mut unconfirmed = candidate(1, 100.0);
        unconfirmed.confirmed = false;
        let mut unreachable = candidate(2, 90.0);
        unreachable.can_reach = false;
        let mut old = candidate(3, 80.0);
        old.age_ms = 5001;
        input.candidates = vec![unconfirmed, unreachable, old, candidate(4, 1.0)];
        assert!(matches!(
            engine.evaluate(input.input()).unwrap(),
            Decision::Token { token_id: 4, .. }
        ));
    }
    #[test]
    fn interruption_requires_margin_and_distinct_frame_streak() {
        let mut engine = engine();
        let mut input = request(1000);
        input.commitment = Commitment {
            target_id: Some(1),
            score: 10.0,
            ..Commitment::default()
        };
        input.candidates = vec![candidate(2, 11.0)];
        assert_eq!(
            engine.evaluate(input.input()).unwrap(),
            Decision::Keep {
                reason: Reason::ScoreMargin
            }
        );
        input.candidates[0].pick_score = 12.0;
        input.now_ms = 1001;
        input.observation = Some(frame(1001));
        assert_eq!(
            engine.evaluate(input.input()).unwrap(),
            Decision::Keep {
                reason: Reason::InterruptStreak
            }
        );
        assert_eq!(
            engine.evaluate(input.input()).unwrap(),
            Decision::Keep {
                reason: Reason::InterruptStreak
            }
        );
        input.now_ms = 1002;
        input.observation = Some(frame(1002));
        assert_eq!(
            engine.evaluate(input.input()).unwrap(),
            Decision::Keep {
                reason: Reason::InterruptStreak
            }
        );
        input.now_ms = 1003;
        input.observation = Some(frame(1003));
        assert!(matches!(
            engine.evaluate(input.input()).unwrap(),
            Decision::Token { token_id: 2, .. }
        ));
    }
    #[test]
    fn uninterruptible_commitment_survives_ordinary_decisions_but_not_disconnect() {
        let mut engine = engine();
        let mut input = request(1000);
        input.commitment.uninterruptible = true;
        input.elapsed_ms = 20_000;
        assert_eq!(
            engine.evaluate(input.input()).unwrap(),
            Decision::Keep {
                reason: Reason::UninterruptibleCommitment
            }
        );
        input.observation.as_mut().unwrap().disconnected = Some(true);
        assert_eq!(
            engine.evaluate(input.input()).unwrap(),
            Decision::Recover {
                reason: Reason::Disconnected
            }
        );
    }
    #[test]
    fn forbidden_zone_blocks_crossing_paths_and_missing_geometry() {
        let mut engine = engine();
        let mut input = request(1000);
        input.zones = vec![ZoneRect {
            kind: ZoneKind::NoTravel,
            min: Position { x: 0.4, y: 0.0 },
            max: Position { x: 0.6, y: 1.0 },
        }];
        input.candidates = vec![TokenCandidate {
            position: Some(Position { x: 0.9, y: 0.5 }),
            ..candidate(2, 100.0)
        }];
        assert_eq!(
            engine.evaluate(input.input()).unwrap(),
            Decision::Wait {
                reason: Reason::MissingPosition
            }
        );
        input.observation.as_mut().unwrap().player_position = Some(Position { x: 0.1, y: 0.5 });
        assert_eq!(
            engine.evaluate(input.input()).unwrap(),
            Decision::Gather {
                reason: Reason::NoEligibleToken
            }
        );
    }
    #[test]
    fn zone_weights_and_hub_membership_use_actual_coordinates() {
        let mut engine = engine();
        let mut input = request(1000);
        let zone = ZoneRect {
            kind: ZoneKind::HubBand,
            min: Position { x: 0.0, y: 0.0 },
            max: Position { x: 0.5, y: 0.5 },
        };
        input.zones = vec![
            zone.clone(),
            ZoneRect {
                kind: ZoneKind::Prefer,
                ..zone
            },
        ];
        input.candidates = vec![
            TokenCandidate {
                position: Some(Position { x: 0.2, y: 0.2 }),
                ..candidate(1, 10.0)
            },
            TokenCandidate {
                position: Some(Position { x: 0.8, y: 0.8 }),
                ..candidate(2, 10.5)
            },
        ];
        assert!(matches!(
            engine.evaluate(input.input()).unwrap(),
            Decision::Token {
                token_id: 1,
                in_hub_band: true,
                ..
            }
        ));
    }
    #[test]
    fn rejects_invalid_configuration_and_detector_values() {
        assert!(
            PolicyEngine::new(
                ConversionPolicy {
                    min_gather_ms: 20_000,
                    max_gather_ms: 1,
                    ..ConversionPolicy::default()
                },
                TokenPolicy::default()
            )
            .is_err()
        );
        let mut engine = engine();
        let mut input = request(1000);
        input.observation.as_mut().unwrap().backpack_percent = Some(f64::NAN);
        assert!(engine.evaluate(input.input()).is_err());
    }
}
