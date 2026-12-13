//! Pure BSS navigation lifecycle. The host owns frames, routes and OS input.
//!
//! An effect completion acknowledges a finite input batch, never a world
//! position. Hive anchors require fresh prompt evidence. Field arrival is only
//! an estimate after route playback and observed scene movement. Route runners
//! must verify their own intermediate checkpoints (including the cannon).
//!
//! `Reset` supersedes any previous batch: the host must stop/release that batch
//! before dispatching the reset menu keys. It must observe immediately after
//! those keys and confirm the fresh spawn or hive anchor before handing off.

pub(crate) const CANNON_MOTION_INTERVAL_MS: u64 = 50;
pub(crate) const NAV_FRAME_MAX_AGE_MS: u64 = 1_000;

#[derive(Clone, Debug)]
pub struct NavConfig {
    pub expected_window_id: u64,
    pub fields: Vec<String>,
    /// Explicit account calibration when the hive is already owned; preferred
    /// candidate when claiming a new hive. The slot is not visually inferred.
    pub preferred_hive_slot: u8,
    /// Only changes the empty-pad search order, never an owned-hive anchor.
    pub claim_first_available: bool,
    /// Full field-rotation rounds; zero continues until stopped.
    pub loops: u32,
    /// Includes the initial reset, and is shared by the entire run.
    pub max_resets: u32,
    pub phase_timeout_ms: u64,
    /// Optional per-card travel deadlines, computed from the actual route.
    pub outbound_timeouts_ms: Vec<u64>,
    pub return_timeouts_ms: Vec<u64>,
    pub gather_timeout_ms: u64,
    pub convert_timeout_ms: u64,
    /// Optional per-card deadlines in field order. Empty uses the shared value.
    /// Indexing preserves distinct settings for repeated cards of one field.
    pub convert_timeouts_ms: Vec<u64>,
    /// Minimum inspection window, measured from the first usable pad image.
    pub slot_timeout_ms: u64,
    /// Longest authored approach/transition, including any camera setup.
    /// It bounds each move independently, not the whole six-pad inspection.
    pub claim_move_timeout_ms: u64,
    pub max_frame_age_ms: u64,
    pub observation_interval_ms: u64,
    pub observation_timeout_ms: u64,
    pub stuck_timeout_ms: u64,
    /// Normalized mean scene difference, not measured world displacement.
    pub minimum_movement_delta: f64,
}

impl Default for NavConfig {
    fn default() -> Self {
        Self {
            expected_window_id: 0,
            fields: Vec::new(),
            preferred_hive_slot: 1,
            claim_first_available: false,
            loops: 0,
            max_resets: 5,
            phase_timeout_ms: 120_000,
            outbound_timeouts_ms: Vec::new(),
            return_timeouts_ms: Vec::new(),
            gather_timeout_ms: 630_000,
            convert_timeout_ms: 120_000,
            convert_timeouts_ms: Vec::new(),
            slot_timeout_ms: 1_000,
            claim_move_timeout_ms: 120_000,
            max_frame_age_ms: NAV_FRAME_MAX_AGE_MS,
            observation_interval_ms: 250,
            observation_timeout_ms: 3_000,
            stuck_timeout_ms: 8_000,
            minimum_movement_delta: 0.01,
        }
    }
}

impl NavConfig {
    fn validate(&self) -> Result<(), String> {
        if self.expected_window_id == 0
            || self.fields.is_empty()
            || self.fields.len() > 64
            || self
                .fields
                .iter()
                .any(|field| field.trim().is_empty() || field.len() > 128)
            || !(1..=6).contains(&self.preferred_hive_slot)
            || !(1..=5).contains(&self.max_resets)
            || self.phase_timeout_ms == 0
            || self.phase_timeout_ms > 120_000
            || [&self.outbound_timeouts_ms, &self.return_timeouts_ms]
                .into_iter()
                .any(|deadlines| {
                    !deadlines.is_empty()
                        && (deadlines.len() != self.fields.len()
                            || deadlines
                                .iter()
                                .any(|deadline| *deadline == 0 || *deadline > 600_000))
                })
            || self.gather_timeout_ms == 0
            || self.gather_timeout_ms > 86_400_000
            || self.convert_timeout_ms == 0
            || self.convert_timeout_ms > 3_600_000
            || (!self.convert_timeouts_ms.is_empty()
                && (self.convert_timeouts_ms.len() != self.fields.len()
                    || self
                        .convert_timeouts_ms
                        .iter()
                        .any(|timeout| *timeout == 0 || *timeout > 3_600_000)))
            || self.slot_timeout_ms == 0
            || self.slot_timeout_ms > self.phase_timeout_ms
            || self.claim_move_timeout_ms == 0
            || self.claim_move_timeout_ms > 600_000
            || self.max_frame_age_ms == 0
            || self.max_frame_age_ms > 2_000
            || self.observation_interval_ms == 0
            || self.observation_timeout_ms == 0
            || self.observation_interval_ms > self.observation_timeout_ms
            || self.stuck_timeout_ms == 0
            || self.stuck_timeout_ms > self.phase_timeout_ms
            || !self.minimum_movement_delta.is_finite()
            || !(0.0..=1.0).contains(&self.minimum_movement_delta)
            || self.minimum_movement_delta == 0.0
        {
            return Err("Invalid bounded navigation configuration".into());
        }
        Ok(())
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum NavPhase {
    Preparing,
    Resetting,
    ClaimHive,
    TravelToField,
    VerifyFieldEstimate,
    Gather,
    ReturnToHive,
    VerifyHive,
    Convert,
    VerifyConversion,
    Completed,
    Stopped,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StopReason {
    Completed,
    Cancelled,
    Emergency,
    InvalidClock,
    UnsafeFrame,
    Disconnected,
    ObservationFailed,
    ObservationTimeout,
    ClaimUnconfirmed,
    RetryExhausted,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum NavEffectKind {
    Reset,
    ClaimMove {
        slot: u8,
    },
    ClaimPress,
    /// Reacquire the depth of the same pad without checking neighbors or pressing E.
    ClaimReapproach {
        slot: u8,
    },
    RouteToField {
        field: String,
    },
    Gather {
        field: String,
    },
    RouteHome {
        field: String,
    },
    /// Tap E only, then observe conversion rather than sleeping to success.
    Convert,
    Observe,
    Stop {
        reason: StopReason,
    },
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NavEffect {
    pub run_epoch: u64,
    pub sequence: u64,
    pub kind: NavEffectKind,
}

#[derive(Clone, Copy, Debug)]
pub struct FreshWindowFrame {
    pub window_id: u64,
    /// Native monotonic capture timestamp. No wall-clock comparisons.
    pub timestamp_ns: u64,
    /// Host monotonic capture request time, in the same clock as NavInput::now_ms.
    pub observed_at_ms: u64,
    pub focused: bool,
    pub visible: bool,
    /// The native batch is still playing or holds input. An in-flight effect
    /// can instead be parked waiting for a checkpoint, with all keys released.
    pub input_active: bool,
}

#[derive(Clone, Copy, Debug, Default)]
pub struct SceneObservation {
    /// Host confirmed a post-reset anchor with its camera probe and two fresh
    /// matches. A reset menu or health glyph is not proof of a world position.
    pub reset_anchor_confirmed: bool,
    /// Corroborated spawn color-area evidence after the reset lifecycle.
    pub spawn_anchor: bool,
    pub alive: bool,
    pub loading: bool,
    pub disconnected: bool,
    pub claim_prompt: bool,
    pub occupied_prompt: bool,
    pub honey_prompt: bool,
    /// A make-honey or collect-pollen prompt establishes an owned hive pad.
    pub hive_prompt: bool,
    /// The distinct collect-pollen prompt establishes an emptied backpack.
    pub conversion_complete: bool,
    pub cannon_prompt: bool,
    /// True only while a route chunk commands movement. Never set merely
    /// because gathering holds a mouse button or conversion is in progress.
    pub expect_movement: bool,
    /// Optional native cumulative accepted W/A/S/D hold time.
    /// This measures commanded input, not game pose or successful movement.
    pub movement_elapsed_ms: Option<u64>,
    pub movement_delta: Option<f64>,
}

impl SceneObservation {
    fn has_claim_prompt(self) -> bool {
        self.claim_prompt
            && !self.honey_prompt
            && !self.hive_prompt
            && !self.occupied_prompt
            && !self.cannon_prompt
    }

    fn has_owned_hive_prompt(self) -> bool {
        (self.hive_prompt || self.honey_prompt)
            && !(self.honey_prompt && self.conversion_complete)
            && !self.claim_prompt
            && !self.occupied_prompt
            && !self.cannon_prompt
    }

    fn has_occupied_hive_prompt(self) -> bool {
        self.occupied_prompt
            && !self.claim_prompt
            && !self.honey_prompt
            && !self.hive_prompt
            && !self.cannon_prompt
    }
}

#[derive(Clone, Debug)]
pub enum NavEvent {
    Poll,
    Frame {
        run_epoch: u64,
        /// Either the active batch or an outstanding Observe effect sequence.
        sequence: u64,
        frame: FreshWindowFrame,
        scene: SceneObservation,
    },
    Completed {
        run_epoch: u64,
        sequence: u64,
        success: bool,
    },
    ObservationFailed {
        run_epoch: u64,
        sequence: u64,
    },
    /// A host-owned collection detour superseded the pending hive departure.
    /// Stop/release that detour before handling the returned Reset effect.
    /// The host permits at most one detour per gathering visit.
    Reanchor {
        run_epoch: u64,
        sequence: u64,
    },
    /// The host has not submitted E and its fresh claim prompt disappeared.
    /// Reinspect the same candidate without acknowledging or replaying input.
    ClaimRecheck {
        run_epoch: u64,
        sequence: u64,
    },
    /// The host pauses/resumes native playback alongside these events.
    Pause,
    Resume,
    Stop,
    Emergency,
}

#[derive(Clone, Debug)]
pub struct NavInput {
    pub now_ms: u64,
    pub event: NavEvent,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum ClaimStep {
    NeedMove,
    Moving,
    Inspect,
    Pressing,
    Confirm,
    Reapproaching,
    ConfirmReapproach,
}

impl ClaimStep {
    fn confirms_ownership(self) -> bool {
        matches!(self, Self::Confirm | Self::ConfirmReapproach)
    }

    fn reads_pad(self) -> bool {
        self == Self::Inspect || self.confirms_ownership()
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum ResetPurpose {
    Recovery,
    RecoverOwnedHive,
    Detour,
    VerifyClaim { slot_hint: Option<u8> },
}

#[derive(Clone, Debug)]
struct InFlight {
    sequence: u64,
    kind: NavEffectKind,
}

/// No I/O, sleeps or implicit route lookup. At most one effect is emitted by a
/// tick. Poll again to obtain an observation while a finite batch is running.
pub struct NavController {
    config: NavConfig,
    run_epoch: u64,
    next_sequence: u64,
    phase: NavPhase,
    phase_started_ms: u64,
    last_now_ms: u64,
    paused_at_ms: Option<u64>,
    deferred_completion: Option<bool>,
    in_flight: Option<InFlight>,
    observation: Option<(u64, u64)>,
    last_observe_ms: Option<u64>,
    watching_cannon_motion: bool,
    latest: Option<(FreshWindowFrame, SceneObservation)>,
    last_frame_ns: u64,
    rejected_frame_since_ms: Option<u64>,
    phase_frame_floor: u64,
    resets: u32,
    reset_requested: bool,
    reset_purpose: ResetPurpose,
    reset_done: bool,
    reset_slot_discovered: bool,
    claim_slots: [u8; 6],
    claim_index: usize,
    claim_step: ClaimStep,
    slot_started_ms: u64,
    claim_arrival_ms: u64,
    claim_observed_since_ms: Option<u64>,
    claim_observations: u8,
    claim_rechecks: u8,
    claim_final_ownership_frame: Option<u64>,
    claim_ownership_seen: bool,
    unclaimed_streak: u8,
    claimed_slot: Option<u8>,
    // Only claim-pad confirmations populate this; setup assumptions do not.
    verified_claim_slot: Option<u8>,
    recovery_hive_slot: Option<u8>,
    field_index: usize,
    completed_cycles: u32,
    field_arrival_estimated: bool,
    hive_prompt_confirmed: bool,
    route_progress_seen: bool,
    stalled_movement_ms: u64,
    last_movement_observation_ms: Option<u64>,
    last_movement_elapsed_ms: Option<u64>,
    honey_streak: u8,
    occupied_streak: u8,
    stop_reason: Option<StopReason>,
    stop_detail: Option<&'static str>,
    recovery_detail: Option<&'static str>,
    claim_check_detail: Option<&'static str>,
}

impl NavController {
    pub fn new(config: NavConfig, run_epoch: u64, now_ms: u64) -> Result<Self, String> {
        config.validate()?;
        let first = if config.claim_first_available {
            1
        } else {
            config.preferred_hive_slot
        };
        let mut claim_slots = [first; 6];
        let mut index = 1;
        for slot in 1..=6 {
            if slot != first {
                claim_slots[index] = slot;
                index += 1;
            }
        }
        let configured_slot = config.preferred_hive_slot;
        Ok(Self {
            config,
            run_epoch,
            next_sequence: 1,
            phase: NavPhase::Preparing,
            phase_started_ms: now_ms,
            last_now_ms: now_ms,
            paused_at_ms: None,
            deferred_completion: None,
            in_flight: None,
            observation: None,
            last_observe_ms: None,
            watching_cannon_motion: false,
            latest: None,
            last_frame_ns: 0,
            rejected_frame_since_ms: None,
            phase_frame_floor: 0,
            resets: 0,
            reset_requested: false,
            reset_purpose: ResetPurpose::Recovery,
            reset_done: false,
            reset_slot_discovered: false,
            claim_slots,
            claim_index: 0,
            claim_step: ClaimStep::NeedMove,
            slot_started_ms: now_ms,
            claim_arrival_ms: now_ms,
            claim_observed_since_ms: None,
            claim_observations: 0,
            claim_rechecks: 0,
            claim_final_ownership_frame: None,
            claim_ownership_seen: false,
            unclaimed_streak: 0,
            claimed_slot: None,
            verified_claim_slot: None,
            recovery_hive_slot: Some(configured_slot),
            field_index: 0,
            completed_cycles: 0,
            field_arrival_estimated: false,
            hive_prompt_confirmed: false,
            route_progress_seen: false,
            stalled_movement_ms: 0,
            last_movement_observation_ms: None,
            last_movement_elapsed_ms: None,
            honey_streak: 0,
            occupied_streak: 0,
            stop_reason: None,
            stop_detail: None,
            recovery_detail: None,
            claim_check_detail: None,
        })
    }

    pub fn phase(&self) -> NavPhase {
        self.phase
    }
    pub fn run_epoch(&self) -> u64 {
        self.run_epoch
    }
    pub fn resets(&self) -> u32 {
        self.resets
    }
    pub fn completed_cycles(&self) -> u32 {
        self.completed_cycles
    }
    pub fn current_field(&self) -> &str {
        &self.config.fields[self.field_index]
    }
    pub fn current_field_index(&self) -> usize {
        self.field_index
    }
    /// Includes the compiled pattern's automatic return, which can extend past
    /// the gather timer. Refresh after applying live movement calibration.
    pub fn set_gather_timeout_ms(&mut self, timeout_ms: u64) -> Result<(), String> {
        if self.phase != NavPhase::Gather || timeout_ms == 0 || timeout_ms > 86_400_000 {
            return Err("Invalid gathering playback deadline".into());
        }
        self.config.gather_timeout_ms = timeout_ms;
        Ok(())
    }
    /// Extends the active field travel phase timeout when a collection detour
    /// runs longer than the direct hive-to-field path.
    pub fn set_travel_timeout_ms(&mut self, timeout_ms: u64) -> Result<(), String> {
        if self.phase != NavPhase::TravelToField || timeout_ms == 0 || timeout_ms > 600_000 {
            return Err("Invalid travel playback deadline".into());
        }
        if self.config.outbound_timeouts_ms.len() != self.config.fields.len() {
            self.config.outbound_timeouts_ms =
                vec![self.config.phase_timeout_ms; self.config.fields.len()];
        }
        if let Some(current) = self.config.outbound_timeouts_ms.get_mut(self.field_index) {
            *current = (*current).max(timeout_ms);
        }
        Ok(())
    }
    pub fn recovery_hive_slot(&self) -> Option<u8> {
        self.recovery_hive_slot
    }
    pub fn verifying_claim_after_reset(&self) -> bool {
        self.phase == NavPhase::Resetting
            && matches!(self.reset_purpose, ResetPurpose::VerifyClaim { .. })
    }
    pub fn reset_requires_owned_hive(&self) -> bool {
        self.phase == NavPhase::Resetting && self.reset_purpose != ResetPurpose::Recovery
    }
    pub fn claimed_slot(&self) -> Option<u8> {
        self.claimed_slot
    }
    pub fn verified_claim_slot(&self) -> Option<u8> {
        self.verified_claim_slot
    }
    /// Restore an owned-slot calibration without changing which empty pad is
    /// preferred when this run needs to claim a hive.
    pub fn set_recovery_hive_slot(&mut self, slot: u8) -> Result<(), String> {
        if self.phase != NavPhase::Preparing || !(1..=6).contains(&slot) {
            return Err("Set a calibrated hive slot before navigation starts".into());
        }
        self.recovery_hive_slot = Some(slot);
        Ok(())
    }
    /// Update the known hive slot after discovering the owned pad during Resetting.
    pub fn set_discovered_hive_slot(&mut self, slot: u8) -> Result<(), String> {
        if self.phase != NavPhase::Resetting || !(1..=6).contains(&slot) {
            return Err("Invalid discovered hive slot".into());
        }
        self.recovery_hive_slot = Some(slot);
        // Discovery can require a return walk. Don't publish the slot until
        // the host is back on a freshly confirmed owned anchor.
        self.reset_slot_discovered = true;
        Ok(())
    }
    pub fn field_arrival_estimated(&self) -> bool {
        self.field_arrival_estimated
    }
    pub fn hive_prompt_confirmed(&self) -> bool {
        self.hive_prompt_confirmed
    }
    pub fn is_paused(&self) -> bool {
        self.paused_at_ms.is_some()
    }
    pub fn is_terminal(&self) -> bool {
        self.stop_reason.is_some()
    }
    pub fn stop_reason(&self) -> Option<StopReason> {
        self.stop_reason
    }
    pub fn stop_detail(&self) -> Option<&'static str> {
        self.stop_detail
    }
    pub fn recovery_detail(&self) -> Option<&'static str> {
        self.recovery_detail
    }
    pub fn claim_check_detail(&self) -> Option<&'static str> {
        self.claim_check_detail
    }
    pub fn active_sequence(&self) -> Option<u64> {
        self.in_flight.as_ref().map(|p| p.sequence)
    }
    /// The host must not run a checkpoint using a frame rejected here.
    pub fn accepted_frame(&self, timestamp_ns: u64) -> bool {
        self.latest
            .is_some_and(|(frame, _)| frame.timestamp_ns == timestamp_ns)
    }

    /// The host is running a finite cannon approach. Stationary reads and all
    /// other phases keep the configured observation interval.
    pub fn watch_cannon_motion(&mut self, watching: bool) {
        self.watching_cannon_motion = watching;
    }

    pub fn tick(&mut self, input: NavInput) -> Option<NavEffect> {
        if self.is_terminal() {
            return None;
        }
        if matches!(input.event, NavEvent::Emergency) {
            return self.stop(StopReason::Emergency);
        }
        if matches!(input.event, NavEvent::Stop) {
            return self.stop(StopReason::Cancelled);
        }
        if input.now_ms < self.last_now_ms {
            return self.stop(StopReason::InvalidClock);
        }
        self.last_now_ms = input.now_ms;
        let received_frame = matches!(input.event, NavEvent::Frame { .. });
        match input.event {
            NavEvent::Pause => {
                self.paused_at_ms.get_or_insert(input.now_ms);
                self.observation = None;
                self.honey_streak = 0;
                self.occupied_streak = 0;
                self.unclaimed_streak = 0;
                self.claim_observations = 0;
                self.claim_final_ownership_frame = None;
                self.last_movement_observation_ms = None;
                self.last_movement_elapsed_ms = None;
                return None;
            }
            NavEvent::Resume => {
                if let Some(began) = self.paused_at_ms.take() {
                    let elapsed = input.now_ms - began;
                    self.phase_started_ms = self.phase_started_ms.saturating_add(elapsed);
                    self.slot_started_ms = self.slot_started_ms.saturating_add(elapsed);
                    self.claim_arrival_ms = self.claim_arrival_ms.saturating_add(elapsed);
                    self.claim_observed_since_ms = self
                        .claim_observed_since_ms
                        .map(|began| began.saturating_add(elapsed));
                    self.last_movement_observation_ms = None;
                    self.last_observe_ms = None;
                    // A frame acquired before a pause cannot authorize new input.
                    self.latest = None;
                    self.rejected_frame_since_ms = None;
                    if let Some(success) = self.deferred_completion.take()
                        && let Some(effect) = self.complete_active(success, input.now_ms)
                    {
                        return Some(effect);
                    }
                }
            }
            NavEvent::Completed {
                run_epoch,
                sequence,
                success,
            } => {
                if !self.matches_active(run_epoch, sequence) {
                    return None;
                }
                if self.is_paused() {
                    self.deferred_completion.get_or_insert(success);
                    return None;
                }
                if let Some(effect) = self.complete_active(success, input.now_ms) {
                    return Some(effect);
                }
            }
            NavEvent::Frame {
                run_epoch,
                sequence,
                frame,
                scene,
            } => {
                if self.is_paused() || !self.matches_frame(run_epoch, sequence) {
                    return None;
                }
                self.observation = None;
                if let Some(effect) = self.accept_frame(frame, scene, input.now_ms) {
                    return Some(effect);
                }
            }
            NavEvent::ObservationFailed {
                run_epoch,
                sequence,
            } => {
                if self.is_paused() || !self.matches_frame(run_epoch, sequence) {
                    return None;
                }
                return self.stop(StopReason::ObservationFailed);
            }
            NavEvent::Reanchor {
                run_epoch,
                sequence,
            } => {
                if self.is_paused()
                    || self.phase != NavPhase::TravelToField
                    || !self.matches_active(run_epoch, sequence)
                    || !self.in_flight.as_ref().is_some_and(|active| {
                        matches!(active.kind, NavEffectKind::RouteToField { .. })
                    })
                {
                    return None;
                }
                return self.begin_reset(input.now_ms, ResetPurpose::Detour);
            }
            NavEvent::ClaimRecheck {
                run_epoch,
                sequence,
            } => {
                if self.is_paused()
                    || self.phase != NavPhase::ClaimHive
                    || !self.matches_active(run_epoch, sequence)
                    || !self
                        .in_flight
                        .as_ref()
                        .is_some_and(|active| active.kind == NavEffectKind::ClaimPress)
                {
                    return None;
                }
                self.in_flight = None;
                self.observation = None;
                self.last_observe_ms = None;
                self.claim_step = ClaimStep::Inspect;
                self.slot_started_ms = self.claim_arrival_ms;
                self.phase_frame_floor = self.last_frame_ns;
                self.claim_observations = 0;
                self.claim_rechecks = self.claim_rechecks.saturating_add(1);
                self.claim_final_ownership_frame = None;
                self.honey_streak = 0;
                self.occupied_streak = 0;
            }
            NavEvent::Poll | NavEvent::Stop | NavEvent::Emergency => {}
        }
        if self.is_paused() {
            return None;
        }
        if self.phase == NavPhase::Resetting
            && self.reset_requested
            && input.now_ms.saturating_sub(self.phase_started_ms)
                >= self
                    .config
                    .observation_timeout_ms
                    .min(self.config.phase_timeout_ms)
        {
            if self.verifying_claim_after_reset() {
                return self.stop_unconfirmed_claim();
            }
            self.stop_detail = Some(
                "The Roblox view did not become readable in time. No new reset input was sent.",
            );
            return self.stop(StopReason::ObservationTimeout);
        }
        if self.rejected_frame_since_ms.is_some_and(|began| {
            input.now_ms.saturating_sub(began) >= self.config.observation_timeout_ms
        }) {
            return self.stop(StopReason::ObservationTimeout);
        }
        if self.observation.is_some_and(|(_, began)| {
            input.now_ms.saturating_sub(began) >= self.config.observation_timeout_ms
        }) {
            return self.stop(StopReason::ObservationTimeout);
        }
        if self.phase == NavPhase::ClaimHive {
            let limit = match self.claim_step {
                ClaimStep::Moving | ClaimStep::Reapproaching => {
                    Some(self.config.claim_move_timeout_ms)
                }
                ClaimStep::Pressing => Some(self.claim_confirmation_timeout_ms()),
                _ => None,
            };
            if limit.is_some_and(|limit| input.now_ms.saturating_sub(self.slot_started_ms) >= limit)
            {
                if matches!(
                    self.claim_step,
                    ClaimStep::Pressing | ClaimStep::Reapproaching
                ) {
                    return self.stop_unconfirmed_claim();
                }
                return self.recover_for(input.now_ms, "The bounded hive approach did not finish.");
            }
        } else if input.now_ms.saturating_sub(self.phase_started_ms) >= self.phase_timeout_ms() {
            return self.recover_for(
                input.now_ms,
                "The navigation stage timed out before its visual check completed.",
            );
        }
        // A frame can produce a state transition or safety stop immediately,
        // but a slow capture must not queue another capture in place of the
        // host's checkpoint work. Only request the next frame on a later tick.
        self.drive(input.now_ms).or_else(|| {
            if received_frame {
                None
            } else {
                self.observe(input.now_ms)
            }
        })
    }

    fn phase_timeout_ms(&self) -> u64 {
        match self.phase {
            NavPhase::TravelToField => self
                .config
                .outbound_timeouts_ms
                .get(self.field_index)
                .copied()
                .unwrap_or(self.config.phase_timeout_ms),
            NavPhase::ReturnToHive => self
                .config
                .return_timeouts_ms
                .get(self.field_index)
                .copied()
                .unwrap_or(self.config.phase_timeout_ms),
            NavPhase::Gather => self.config.gather_timeout_ms,
            NavPhase::Convert | NavPhase::VerifyConversion => self.conversion_timeout_ms(),
            _ => self.config.phase_timeout_ms,
        }
    }

    fn matches_active(&self, epoch: u64, sequence: u64) -> bool {
        epoch == self.run_epoch
            && self
                .in_flight
                .as_ref()
                .is_some_and(|p| p.sequence == sequence)
    }

    fn conversion_timeout_ms(&self) -> u64 {
        self.config
            .convert_timeouts_ms
            .get(self.field_index)
            .copied()
            .unwrap_or(self.config.convert_timeout_ms)
    }
    fn claim_inspection_timeout_ms(&self) -> u64 {
        // Slower configured capture rates still get several chances to see a
        // newly rendered prompt before ruling out the pad.
        self.config
            .slot_timeout_ms
            .max(self.config.observation_interval_ms.saturating_mul(3))
    }
    fn claim_confirmation_timeout_ms(&self) -> u64 {
        self.claim_inspection_timeout_ms().max(10_000)
    }

    fn claim_reapproach_timeout_ms(&self) -> u64 {
        self.claim_inspection_timeout_ms().max(2_000)
    }

    fn matches_frame(&self, epoch: u64, sequence: u64) -> bool {
        epoch == self.run_epoch
            && (self.matches_active(epoch, sequence)
                || self.observation.is_some_and(|(id, _)| id == sequence))
    }

    fn emit(&mut self, kind: NavEffectKind) -> NavEffect {
        let effect = NavEffect {
            run_epoch: self.run_epoch,
            sequence: self.next_sequence,
            kind,
        };
        self.next_sequence = self.next_sequence.saturating_add(1);
        effect
    }

    fn dispatch(&mut self, kind: NavEffectKind) -> Option<NavEffect> {
        let effect = self.emit(kind.clone());
        self.in_flight = Some(InFlight {
            sequence: effect.sequence,
            kind,
        });
        self.observation = None;
        self.last_observe_ms = None;
        self.stalled_movement_ms = 0;
        self.last_movement_observation_ms = None;
        self.last_movement_elapsed_ms = None;
        Some(effect)
    }

    fn stop(&mut self, reason: StopReason) -> Option<NavEffect> {
        self.in_flight = None;
        self.observation = None;
        self.deferred_completion = None;
        self.field_arrival_estimated = false;
        if reason != StopReason::Completed {
            self.hive_prompt_confirmed = false;
        }
        self.stop_reason = Some(reason);
        self.phase = if reason == StopReason::Completed {
            NavPhase::Completed
        } else {
            NavPhase::Stopped
        };
        Some(self.emit(NavEffectKind::Stop { reason }))
    }

    fn enter(&mut self, phase: NavPhase, now: u64) {
        self.phase = phase;
        self.phase_started_ms = now;
        self.phase_frame_floor = self.last_frame_ns;
        self.honey_streak = 0;
        self.occupied_streak = 0;
        self.stalled_movement_ms = 0;
        self.last_movement_observation_ms = None;
        self.last_movement_elapsed_ms = None;
        if matches!(phase, NavPhase::Resetting | NavPhase::ClaimHive) {
            self.claim_check_detail = None;
        }
        if phase == NavPhase::ClaimHive {
            self.slot_started_ms = now;
            self.claim_arrival_ms = now;
            self.claim_observed_since_ms = None;
            self.claim_observations = 0;
            self.claim_rechecks = 0;
            self.claim_final_ownership_frame = None;
            self.claim_ownership_seen = false;
            self.unclaimed_streak = 0;
        }
    }

    fn recover(&mut self, now: u64) -> Option<NavEffect> {
        if self.verifying_claim_after_reset() {
            return self.stop_unconfirmed_claim();
        }
        if self.resets >= self.config.max_resets {
            return self.stop(StopReason::RetryExhausted);
        }
        let purpose = if self.claimed_slot.is_some() || self.reset_requires_owned_hive() {
            ResetPurpose::RecoverOwnedHive
        } else {
            ResetPurpose::Recovery
        };
        self.begin_reset(now, purpose)
    }
    fn recover_for(&mut self, now: u64, detail: &'static str) -> Option<NavEffect> {
        self.recovery_detail = Some(detail);
        self.recover(now)
    }

    fn stop_unconfirmed_claim(&mut self) -> Option<NavEffect> {
        self.stop_detail = Some(
            "Sentra could not confirm the claim. Check your hive in Roblox before restarting. No other pad was checked after this attempt.",
        );
        self.stop(StopReason::ClaimUnconfirmed)
    }

    fn begin_reset(&mut self, now: u64, purpose: ResetPurpose) -> Option<NavEffect> {
        if purpose == ResetPurpose::Detour {
            self.recovery_detail = None;
        }
        self.in_flight = None;
        self.observation = None;
        self.deferred_completion = None;
        self.recovery_hive_slot = if let ResetPurpose::VerifyClaim { slot_hint } = purpose {
            // Prefer the candidate that actually showed ownership, not the
            // configured pad. Without that evidence a slot must be discovered.
            slot_hint
        } else {
            self.claimed_slot.or(self.recovery_hive_slot)
        };
        self.claimed_slot = None;
        self.field_arrival_estimated = false;
        self.hive_prompt_confirmed = false;
        self.enter(NavPhase::Resetting, now);
        self.reset_requested = true;
        self.reset_purpose = purpose;
        self.reset_done = false;
        self.reset_slot_discovered = false;
        self.drive(now)
    }

    fn accept_frame(
        &mut self,
        frame: FreshWindowFrame,
        scene: SceneObservation,
        now: u64,
    ) -> Option<NavEffect> {
        let age = now.saturating_sub(frame.observed_at_ms);
        let fatal = if frame.window_id != self.config.expected_window_id {
            Some("wrong_window")
        } else if !frame.focused {
            Some("not_focused")
        } else if !frame.visible {
            Some("not_visible")
        } else if frame.observed_at_ms > now {
            Some("future_receive_time")
        } else if age > self.config.max_frame_age_ms && frame.input_active {
            Some("stale_frame_during_input")
        } else {
            None
        };
        if let Some(reason) = fatal {
            self.stop_detail = Some(match reason {
                "wrong_window" => {
                    "The captured window changed. Select the intended Roblox client and start again."
                }
                "not_focused" => {
                    "Roblox lost focus. Keep the selected Roblox window in front while the macro runs."
                }
                "not_visible" => {
                    "The selected Roblox window is hidden or minimized. Restore it and start again."
                }
                "future_receive_time" => "The capture time is ahead of the navigation clock.",
                _ => "Screen capture was too old during playback. Input was released.",
            });
            eprintln!(
                "UnsafeFrame: {reason}; window={} expected={} focused={} visible={} stamp={} previous={} age_ms={}",
                frame.window_id,
                self.config.expected_window_id,
                frame.focused,
                frame.visible,
                frame.timestamp_ns,
                self.last_frame_ns,
                age
            );
            return self.stop(StopReason::UnsafeFrame);
        }
        let retry = if frame.timestamp_ns == 0 {
            Some("zero_timestamp")
        } else if frame.timestamp_ns <= self.last_frame_ns {
            Some("duplicate_or_out_of_order")
        } else if age > self.config.max_frame_age_ms {
            Some("stale_frame")
        } else if scene
            .movement_delta
            .is_some_and(|d| !d.is_finite() || !(0.0..=1.0).contains(&d))
        {
            Some("invalid_movement_delta")
        } else if scene.alive && scene.loading {
            Some("contradictory_scene")
        } else {
            None
        };
        if let Some(reason) = retry {
            eprintln!(
                "Rejected frame: {reason}; stamp={} previous={} age_ms={}",
                frame.timestamp_ns, self.last_frame_ns, age
            );
            self.latest = None;
            self.honey_streak = 0;
            self.occupied_streak = 0;
            self.unclaimed_streak = 0;
            self.last_movement_observation_ms = None;
            self.last_movement_elapsed_ms = None;
            let began = *self.rejected_frame_since_ms.get_or_insert(now);
            if now.saturating_sub(began) >= self.config.observation_timeout_ms {
                return self.stop(StopReason::ObservationTimeout);
            }
            // No rejected frame can authorize a new input batch.
            return None;
        }
        self.rejected_frame_since_ms = None;
        self.last_frame_ns = frame.timestamp_ns;
        self.latest = Some((frame, scene));
        if scene.disconnected {
            return self.stop(StopReason::Disconnected);
        }
        if !scene.alive || scene.loading {
            self.honey_streak = 0;
            self.occupied_streak = 0;
            self.unclaimed_streak = 0;
            self.last_movement_observation_ms = None;
            self.last_movement_elapsed_ms = None;
            return None;
        }
        let movement_elapsed_ms = scene.movement_elapsed_ms.map(|elapsed| {
            self.last_movement_elapsed_ms
                .replace(elapsed)
                .map_or(0, |previous| elapsed.saturating_sub(previous))
        });
        if scene.movement_elapsed_ms.is_none() {
            self.last_movement_elapsed_ms = None;
        }
        if self.phase == NavPhase::VerifyConversion {
            if scene.alive
                && scene.conversion_complete
                && !scene.honey_prompt
                && scene.has_owned_hive_prompt()
                && frame.timestamp_ns > self.phase_frame_floor
            {
                self.honey_streak = self.honey_streak.saturating_add(1);
            } else {
                // Loading, a full backpack or contradictory prompts break the
                // pair. Separated completion frames must not finish a cycle.
                self.honey_streak = 0;
            }
        }
        let moving = self.in_flight.as_ref().is_some_and(|p| {
            matches!(
                p.kind,
                NavEffectKind::RouteToField { .. }
                    | NavEffectKind::RouteHome { .. }
                    | NavEffectKind::Gather { .. }
            )
        });
        if moving
            && scene.alive
            && (scene.expect_movement || movement_elapsed_ms.is_some_and(|elapsed| elapsed > 0))
        {
            if scene
                .movement_delta
                .is_some_and(|delta| delta >= self.config.minimum_movement_delta)
            {
                self.stalled_movement_ms = 0;
                self.route_progress_seen = true;
            } else if let Some(elapsed) = movement_elapsed_ms {
                self.stalled_movement_ms = self.stalled_movement_ms.saturating_add(elapsed);
            } else if let Some(previous) = self.last_movement_observation_ms {
                self.stalled_movement_ms = self
                    .stalled_movement_ms
                    .saturating_add(now.saturating_sub(previous));
            }
            self.last_movement_observation_ms = scene.expect_movement.then_some(now);
            if self.stalled_movement_ms >= self.config.stuck_timeout_ms {
                return self.recover_for(now, "Walking stopped making visible progress.");
            }
        } else {
            // Legacy libraries need consecutive moving observations. Native
            // cumulative timing also retains short legs between captured frames.
            self.last_movement_observation_ms = None;
        }
        if self.phase == NavPhase::VerifyFieldEstimate
            && scene
                .movement_delta
                .is_some_and(|delta| delta >= self.config.minimum_movement_delta)
        {
            self.route_progress_seen = true;
        }
        if self.phase == NavPhase::ClaimHive
            && self.claim_step.reads_pad()
            && frame.timestamp_ns > self.phase_frame_floor
        {
            if scene.alive {
                self.claim_observed_since_ms
                    .get_or_insert(frame.observed_at_ms);
                self.claim_observations = self.claim_observations.saturating_add(1);
            }
            let confirming = self.claim_step.confirms_ownership();
            if scene.alive && scene.has_owned_hive_prompt() {
                self.honey_streak = self.honey_streak.saturating_add(1);
                self.claim_ownership_seen |= confirming;
            } else if !confirming
                || !scene.alive
                || scene.claim_prompt
                || scene.occupied_prompt
                || scene.cannon_prompt
                || scene.honey_prompt && scene.conversion_complete
            {
                // After E, a readable frame without a label is not evidence
                // against ownership. Conflicts and interrupted captures break
                // the pair, but a real prior owned read still prevents leaving.
                self.honey_streak = 0;
            }
            if scene.alive && scene.has_occupied_hive_prompt() {
                self.occupied_streak = self.occupied_streak.saturating_add(1);
            } else {
                self.occupied_streak = 0;
            }
            if confirming && scene.alive && scene.has_claim_prompt() {
                self.unclaimed_streak = self.unclaimed_streak.saturating_add(1);
            } else {
                self.unclaimed_streak = 0;
            }
        }
        None
    }

    fn complete_active(&mut self, success: bool, now: u64) -> Option<NavEffect> {
        let active = self.in_flight.take()?;
        self.observation = None;
        self.last_observe_ms = None;
        if !success {
            if matches!(
                active.kind,
                NavEffectKind::ClaimPress | NavEffectKind::ClaimReapproach { .. }
            ) {
                return self.stop_unconfirmed_claim();
            }
            return self.recover_for(now, "The route input batch did not complete successfully.");
        }
        match active.kind {
            NavEffectKind::Reset => {
                self.reset_done = true;
                self.recovery_detail = None;
            }
            NavEffectKind::ClaimMove { .. } => {
                self.claim_step = ClaimStep::Inspect;
                self.slot_started_ms = now;
                self.claim_arrival_ms = now;
                self.claim_observed_since_ms = None;
                self.claim_observations = 0;
                self.claim_rechecks = 0;
                self.claim_final_ownership_frame = None;
                self.claim_ownership_seen = false;
                self.unclaimed_streak = 0;
                self.phase_frame_floor = self.last_frame_ns;
                self.honey_streak = 0;
                self.occupied_streak = 0;
                self.claim_check_detail = None;
            }
            NavEffectKind::ClaimPress | NavEffectKind::ClaimReapproach { .. } => {
                if active.kind == NavEffectKind::ClaimPress {
                    self.claim_step = ClaimStep::Confirm;
                    self.claim_ownership_seen = false;
                } else {
                    // Frames from before this walk do not count toward its
                    // ownership pair. A prior owned read remains a slot hint
                    // only if we eventually have to reset.
                    self.claim_step = ClaimStep::ConfirmReapproach;
                }
                self.slot_started_ms = now;
                self.claim_observed_since_ms = None;
                self.claim_observations = 0;
                self.claim_final_ownership_frame = None;
                self.unclaimed_streak = 0;
                self.phase_frame_floor = self.last_frame_ns;
                self.honey_streak = 0;
                self.occupied_streak = 0;
            }
            NavEffectKind::RouteToField { .. } => self.enter(NavPhase::VerifyFieldEstimate, now),
            NavEffectKind::Gather { .. } => {
                self.field_arrival_estimated = false;
                self.enter(NavPhase::ReturnToHive, now);
            }
            NavEffectKind::RouteHome { .. } => self.enter(NavPhase::VerifyHive, now),
            NavEffectKind::Convert => {
                // Preserve the single conversion deadline across playback and
                // visual verification. No read before completion counts.
                self.phase = NavPhase::VerifyConversion;
                self.phase_frame_floor = self.last_frame_ns;
                self.honey_streak = 0;
            }
            NavEffectKind::Observe | NavEffectKind::Stop { .. } => {}
        }
        None
    }

    fn fresh_scene(&self, now: u64) -> Option<(FreshWindowFrame, SceneObservation)> {
        self.latest.filter(|(frame, _)| {
            now.saturating_sub(frame.observed_at_ms) <= self.config.max_frame_age_ms
        })
    }

    fn observe(&mut self, now: u64) -> Option<NavEffect> {
        let watched = self.watching_cannon_motion
            && self
                .in_flight
                .as_ref()
                .is_some_and(|active| matches!(active.kind, NavEffectKind::RouteToField { .. }));
        let interval = if watched {
            self.config
                .observation_interval_ms
                .min(CANNON_MOTION_INTERVAL_MS)
        } else {
            self.config.observation_interval_ms
        };
        // A slightly early watchdog tick should not cost a whole extra tick
        // while watching the cannon approach or inspecting a stationary pad.
        let jitter = if watched || self.phase == NavPhase::ClaimHive && self.claim_step.reads_pad()
        {
            (interval / 10).min(20)
        } else {
            0
        };
        if self.observation.is_some()
            || self
                .last_observe_ms
                .is_some_and(|last| now.saturating_sub(last) < interval - jitter)
        {
            return None;
        }
        let effect = self.emit(NavEffectKind::Observe);
        self.observation = Some((effect.sequence, now));
        self.last_observe_ms = Some(now);
        Some(effect)
    }

    fn next_claim_candidate(&mut self, now: u64, detail: &'static str) -> Option<NavEffect> {
        self.claim_check_detail = Some(detail);
        self.claim_index += 1;
        if self.claim_index >= self.claim_slots.len() {
            return self.recover_for(
                now,
                "All six hive checks finished without confirming an available hive.",
            );
        }
        self.claim_step = ClaimStep::NeedMove;
        self.slot_started_ms = now;
        self.claim_observed_since_ms = None;
        self.claim_observations = 0;
        self.claim_rechecks = 0;
        self.claim_final_ownership_frame = None;
        self.claim_ownership_seen = false;
        self.unclaimed_streak = 0;
        self.honey_streak = 0;
        self.occupied_streak = 0;
        self.drive(now)
    }

    fn drive(&mut self, now: u64) -> Option<NavEffect> {
        if self.in_flight.is_some() || self.rejected_frame_since_ms.is_some() {
            return None;
        }
        let scene = self.fresh_scene(now);
        match self.phase {
            NavPhase::Preparing => {
                if scene.is_some_and(|(_, s)| s.alive && !s.loading) {
                    return self.recover(now);
                }
            }
            NavPhase::Resetting => {
                if self.reset_requested && scene.is_some_and(|(_, s)| s.alive && !s.loading) {
                    if self.reset_purpose != ResetPurpose::Detour {
                        if self.resets >= self.config.max_resets {
                            if self.verifying_claim_after_reset() {
                                return self.stop_unconfirmed_claim();
                            }
                            return self.stop(StopReason::RetryExhausted);
                        }
                        self.resets += 1;
                    }
                    self.reset_requested = false;
                    self.reset_done = false;
                    // Time spent waiting for a readable view is not part of
                    // the reset/respawn budget. Only issuing Reset starts it.
                    self.phase_started_ms = now;
                    self.phase_frame_floor = self.last_frame_ns;
                    return self.dispatch(NavEffectKind::Reset);
                }
                if self.reset_done
                    && scene.is_some_and(|(f, s)| {
                        s.reset_anchor_confirmed
                            && f.timestamp_ns > self.phase_frame_floor
                            && s.alive
                            && !s.loading
                            && (s.has_owned_hive_prompt()
                                || (s.spawn_anchor && !self.reset_requires_owned_hive()))
                    })
                {
                    if scene.is_some_and(|(_, s)| s.has_owned_hive_prompt())
                        && let Some(slot) = self.recovery_hive_slot
                    {
                        self.claimed_slot = Some(slot);
                        if self.verifying_claim_after_reset() || self.reset_slot_discovered {
                            self.verified_claim_slot = Some(slot);
                        }
                        self.hive_prompt_confirmed = true;
                        self.enter(NavPhase::TravelToField, now);
                        return self.drive(now);
                    }
                    if self.reset_requires_owned_hive() {
                        return None;
                    }
                    self.enter(NavPhase::ClaimHive, now);
                    self.claim_index = 0;
                    self.claim_step = ClaimStep::NeedMove;
                    return self.drive(now);
                }
            }
            NavPhase::ClaimHive => {
                if self.claim_step == ClaimStep::NeedMove
                    && scene.is_some_and(|(_, s)| s.alive && !s.loading)
                {
                    self.claim_step = ClaimStep::Moving;
                    self.slot_started_ms = now;
                    return self.dispatch(NavEffectKind::ClaimMove {
                        slot: self.claim_slots[self.claim_index],
                    });
                }
                if self.claim_step == ClaimStep::NeedMove
                    && now.saturating_sub(self.slot_started_ms)
                        >= self.config.observation_timeout_ms
                {
                    self.stop_detail = Some(
                        "The hive area could not be read before the next candidate. No replacement movement was sent.",
                    );
                    return self.stop(StopReason::ObservationTimeout);
                }
                if self.claim_step.reads_pad() {
                    let readable = scene.is_some_and(|(frame, scene)| {
                        frame.timestamp_ns > self.phase_frame_floor && scene.alive && !scene.loading
                    });
                    if readable && self.honey_streak >= 2 {
                        self.claimed_slot = Some(self.claim_slots[self.claim_index]);
                        self.verified_claim_slot = self.claimed_slot;
                        self.hive_prompt_confirmed = true;
                        self.enter(NavPhase::TravelToField, now);
                        return self.drive(now);
                    }
                    if readable
                        && self.claim_step == ClaimStep::Inspect
                        && self.occupied_streak >= 2
                    {
                        return self.next_claim_candidate(
                            now,
                            "The hive is occupied; checking the next candidate.",
                        );
                    }
                    if self.claim_step == ClaimStep::Inspect
                        && self.claim_rechecks < 3
                        && readable
                        && scene.is_some_and(|(_, s)| s.has_claim_prompt())
                    {
                        self.claim_step = ClaimStep::Pressing;
                        self.slot_started_ms = now;
                        return self.dispatch(NavEffectKind::ClaimPress);
                    }
                    let limit = match self.claim_step {
                        ClaimStep::Confirm => self.claim_confirmation_timeout_ms(),
                        ClaimStep::ConfirmReapproach => self.claim_reapproach_timeout_ms(),
                        _ => self.claim_inspection_timeout_ms(),
                    };
                    let rechecks_exhausted = self.claim_rechecks >= 3;
                    if let Some((frame, current)) = scene
                        && readable
                        && self.claim_observations >= 2
                        // Polling past the deadline is not a new image. Give a
                        // prompt that appeared on the deadline frame a chance.
                        && (rechecks_exhausted
                            || self.claim_observed_since_ms.is_some_and(|began| {
                                frame.observed_at_ms.saturating_sub(began) >= limit
                            }))
                    {
                        // If the first ownership read arrives on the deadline,
                        // hold position for its second frame. Grant this once
                        // per candidate, not on every alternating hit/miss.
                        if self.honey_streak == 1
                            && current.has_owned_hive_prompt()
                            && *self
                                .claim_final_ownership_frame
                                .get_or_insert(frame.timestamp_ns)
                                == frame.timestamp_ns
                        {
                            return None;
                        }
                        if self.claim_step == ClaimStep::Confirm
                            && (self.claim_ownership_seen
                                || (self.occupied_streak < 2 && self.unclaimed_streak < 2))
                        {
                            // Input may have succeeded even though the label
                            // vanished. Re-align depth at the same pad once,
                            // without resetting or issuing interaction input.
                            self.claim_step = ClaimStep::Reapproaching;
                            self.slot_started_ms = now;
                            return self.dispatch(NavEffectKind::ClaimReapproach {
                                slot: self.claim_slots[self.claim_index],
                            });
                        }
                        if self.claim_step == ClaimStep::ConfirmReapproach {
                            // Don't resume the empty-pad search from an
                            // inconclusive re-approach; verify only ownership.
                            return self.begin_reset(
                                now,
                                ResetPurpose::VerifyClaim {
                                    slot_hint: self
                                        .claim_ownership_seen
                                        .then(|| self.claim_slots[self.claim_index]),
                                },
                            );
                        }
                        let detail = if rechecks_exhausted {
                            "The claim prompt changed repeatedly; checking another candidate."
                        } else if self.claim_step != ClaimStep::Confirm {
                            "No unambiguous claim prompt was recognized; trying another candidate."
                        } else if self.occupied_streak >= 2 {
                            "Two fresh frames still show an occupied hive after E; checking the next candidate."
                        } else {
                            "Two fresh frames still show Claim Hive after E; checking the next candidate."
                        };
                        return self.next_claim_candidate(now, detail);
                    }
                    if !readable
                        && now.saturating_sub(self.slot_started_ms)
                            >= limit.saturating_add(self.config.observation_timeout_ms)
                    {
                        self.stop_detail = Some(
                            "Fresh hive availability could not be read. The run stopped instead of repeatedly resetting or pressing an unverified prompt.",
                        );
                        return self.stop(StopReason::ObservationTimeout);
                    }
                }
            }
            NavPhase::TravelToField => {
                if self.claimed_slot.is_some()
                    && self.hive_prompt_confirmed
                    && scene.is_some_and(|(_, s)| s.alive && !s.loading)
                {
                    self.route_progress_seen = false;
                    self.hive_prompt_confirmed = false;
                    return self.dispatch(NavEffectKind::RouteToField {
                        field: self.current_field().into(),
                    });
                }
            }
            NavPhase::VerifyFieldEstimate => {
                if self.route_progress_seen
                    && scene.is_some_and(|(f, s)| {
                        f.timestamp_ns > self.phase_frame_floor && s.alive && !s.loading
                    })
                {
                    self.field_arrival_estimated = true;
                    self.enter(NavPhase::Gather, now);
                    return self.drive(now);
                }
            }
            NavPhase::Gather => {
                if self.field_arrival_estimated && scene.is_some_and(|(_, s)| s.alive && !s.loading)
                {
                    return self.dispatch(NavEffectKind::Gather {
                        field: self.current_field().into(),
                    });
                }
            }
            NavPhase::ReturnToHive => {
                if scene.is_some_and(|(_, s)| s.alive && !s.loading) {
                    self.route_progress_seen = false;
                    return self.dispatch(NavEffectKind::RouteHome {
                        field: self.current_field().into(),
                    });
                }
            }
            NavPhase::VerifyHive => {
                if scene.is_some_and(|(f, s)| {
                    f.timestamp_ns > self.phase_frame_floor
                        && s.alive
                        && !s.loading
                        && s.has_owned_hive_prompt()
                }) {
                    self.hive_prompt_confirmed = true;
                    if scene.is_some_and(|(_, s)| s.conversion_complete) {
                        self.enter(NavPhase::VerifyConversion, now);
                        return None;
                    }
                    self.enter(NavPhase::Convert, now);
                    return self.dispatch(NavEffectKind::Convert);
                }
            }
            NavPhase::VerifyConversion => {
                if self.honey_streak >= 2 {
                    self.hive_prompt_confirmed = true;
                    self.field_index += 1;
                    if self.field_index == self.config.fields.len() {
                        self.field_index = 0;
                        self.completed_cycles = self.completed_cycles.saturating_add(1);
                    }
                    if self.config.loops > 0 && self.completed_cycles >= self.config.loops {
                        return self.stop(StopReason::Completed);
                    }
                    self.enter(NavPhase::TravelToField, now);
                    return self.drive(now);
                }
            }
            NavPhase::Convert | NavPhase::Completed | NavPhase::Stopped => {}
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn first_available_claim_order_does_not_change_owned_hive_calibration() {
        let config = NavConfig {
            expected_window_id: 1,
            fields: vec!["Sunflower".into()],
            preferred_hive_slot: 6,
            claim_first_available: true,
            ..NavConfig::default()
        };
        let first = NavController::new(config.clone(), 1, 0).unwrap();
        assert_eq!(first.claim_slots, [1, 2, 3, 4, 5, 6]);
        assert_eq!(first.recovery_hive_slot(), Some(6));
        let preferred = NavController::new(
            NavConfig {
                claim_first_available: false,
                ..config
            },
            2,
            0,
        )
        .unwrap();
        assert_eq!(preferred.claim_slots, [6, 1, 2, 3, 4, 5]);
    }

    struct Rig {
        nav: NavController,
        now: u64,
        stamp: u64,
    }
    impl Rig {
        fn new(fields: &[&str], loops: u32) -> Self {
            let config = NavConfig {
                expected_window_id: 7,
                fields: fields.iter().map(|field| (*field).into()).collect(),
                preferred_hive_slot: 3,
                loops,
                observation_interval_ms: 1,
                ..NavConfig::default()
            };
            Self {
                nav: NavController::new(config, 41, 0).unwrap(),
                now: 0,
                stamp: 0,
            }
        }
        fn event(&mut self, event: NavEvent) -> Option<NavEffect> {
            self.now += 10;
            self.nav.tick(NavInput {
                now_ms: self.now,
                event,
            })
        }
        fn poll_after(&mut self, ms: u64) -> Option<NavEffect> {
            self.now += ms;
            self.nav.tick(NavInput {
                now_ms: self.now,
                event: NavEvent::Poll,
            })
        }
        fn frame(&mut self, scene: SceneObservation) -> Option<NavEffect> {
            self.deliver_frame(scene).or_else(|| self.poll_after(0))
        }
        fn deliver_frame(&mut self, scene: SceneObservation) -> Option<NavEffect> {
            if self.nav.in_flight.is_none() && self.nav.observation.is_none() {
                self.event(NavEvent::Poll);
            }
            let sequence = self
                .nav
                .in_flight
                .as_ref()
                .map(|active| active.sequence)
                .or_else(|| self.nav.observation.map(|(sequence, _)| sequence))
                .unwrap();
            self.now += 10;
            self.stamp += 1;
            self.nav.tick(NavInput {
                now_ms: self.now,
                event: NavEvent::Frame {
                    run_epoch: 41,
                    sequence,
                    frame: FreshWindowFrame {
                        window_id: 7,
                        timestamp_ns: self.stamp,
                        observed_at_ms: self.now,
                        focused: true,
                        visible: true,
                        input_active: false,
                    },
                    scene,
                },
            })
        }
        fn done(&mut self) -> Option<NavEffect> {
            let sequence = self.nav.active_sequence().unwrap();
            self.event(NavEvent::Completed {
                run_epoch: 41,
                sequence,
                success: true,
            })
        }
        fn claim(&mut self) {
            assert_eq!(
                self.event(NavEvent::Poll).unwrap().kind,
                NavEffectKind::Observe
            );
            assert_eq!(self.frame(alive()).unwrap().kind, NavEffectKind::Reset);
            self.done();
            assert_eq!(
                self.frame(reset_spawn()).unwrap().kind,
                NavEffectKind::ClaimMove {
                    slot: self.nav.config.preferred_hive_slot
                }
            );
        }
        fn finish_unconfirmed_reapproach(&mut self) -> NavEffectKind {
            self.done();
            assert_eq!(self.frame(alive()).unwrap().kind, NavEffectKind::Observe);
            self.now += self.nav.claim_reapproach_timeout_ms();
            self.frame(alive()).unwrap().kind
        }
        fn travel(&mut self) {
            self.claim();
            self.done();
            assert_eq!(self.frame(claim()).unwrap().kind, NavEffectKind::ClaimPress);
            self.done();
            assert_eq!(self.frame(honey()).unwrap().kind, NavEffectKind::Observe);
            assert!(matches!(
                self.frame(honey()).unwrap().kind,
                NavEffectKind::RouteToField { .. }
            ));
        }
        fn gather(&mut self) {
            self.travel();
            self.frame(moving());
            self.done();
            assert!(matches!(
                self.frame(moving()).unwrap().kind,
                NavEffectKind::Gather { .. }
            ));
        }
        fn convert(&mut self) {
            self.gather();
            assert!(matches!(
                self.done().unwrap().kind,
                NavEffectKind::RouteHome { .. }
            ));
            self.done();
            assert_eq!(self.frame(honey()).unwrap().kind, NavEffectKind::Convert);
            self.done();
        }
        fn finish_conversion(&mut self) -> NavEffect {
            self.frame(empty_hive());
            self.frame(empty_hive()).unwrap()
        }
    }
    fn alive() -> SceneObservation {
        SceneObservation {
            alive: true,
            ..SceneObservation::default()
        }
    }
    fn claim() -> SceneObservation {
        SceneObservation {
            claim_prompt: true,
            ..alive()
        }
    }
    fn reset_spawn() -> SceneObservation {
        SceneObservation {
            reset_anchor_confirmed: true,
            spawn_anchor: true,
            ..alive()
        }
    }
    fn loading() -> SceneObservation {
        SceneObservation {
            loading: true,
            ..SceneObservation::default()
        }
    }
    fn honey() -> SceneObservation {
        SceneObservation {
            honey_prompt: true,
            hive_prompt: true,
            ..alive()
        }
    }
    fn empty_hive() -> SceneObservation {
        SceneObservation {
            hive_prompt: true,
            conversion_complete: true,
            ..alive()
        }
    }
    fn moving() -> SceneObservation {
        SceneObservation {
            expect_movement: true,
            movement_delta: Some(0.1),
            ..alive()
        }
    }

    #[test]
    fn the_fast_cannon_cadence_only_applies_during_watched_outbound_batches() {
        let mut rig = Rig::new(&["Pine Tree"], 1);
        rig.travel();
        rig.nav.config.observation_interval_ms = 500;
        rig.nav.last_observe_ms = Some(rig.now);

        assert!(rig.poll_after(CANNON_MOTION_INTERVAL_MS).is_none());
        rig.nav.watch_cannon_motion(true);
        assert_eq!(rig.poll_after(0).unwrap().kind, NavEffectKind::Observe);
        assert!(rig.frame(moving()).is_none());

        rig.nav.watch_cannon_motion(false);
        assert!(rig.poll_after(CANNON_MOTION_INTERVAL_MS).is_none());
        assert_eq!(rig.poll_after(440).unwrap().kind, NavEffectKind::Observe);
        assert!(rig.frame(moving()).is_none());

        rig.done();
        rig.nav.watch_cannon_motion(true);
        assert!(rig.poll_after(CANNON_MOTION_INTERVAL_MS).is_none());
    }

    #[test]
    fn slow_frames_yield_to_checkpoint_work_before_requesting_more_images() {
        let mut rig = Rig::new(&["Pine Tree"], 1);
        rig.travel();
        rig.nav.config.observation_interval_ms = 500;
        assert_eq!(rig.poll_after(500).unwrap().kind, NavEffectKind::Observe);
        rig.now += 750;
        assert!(rig.deliver_frame(moving()).is_none());
        assert!(rig.nav.accepted_frame(rig.stamp));
        assert!(rig.nav.observation.is_none());
        assert_eq!(rig.poll_after(0).unwrap().kind, NavEffectKind::Observe);

        // If that read was fast only because we were moving, braking can
        // restore the configured stationary interval before requesting again.
        rig.nav.watch_cannon_motion(true);
        rig.now += 70;
        assert!(rig.deliver_frame(moving()).is_none());
        rig.nav.watch_cannon_motion(false);
        assert!(rig.poll_after(CANNON_MOTION_INTERVAL_MS).is_none());
        assert_eq!(rig.poll_after(400).unwrap().kind, NavEffectKind::Observe);
    }

    #[test]
    fn collection_reanchor_replaces_departure_and_requires_a_new_reset_lifecycle() {
        let mut rig = Rig::new(&["Pine Tree"], 0);
        rig.travel();
        let departure = rig.nav.active_sequence().unwrap();
        let resets = rig.nav.resets();
        let reset = rig
            .event(NavEvent::Reanchor {
                run_epoch: 41,
                sequence: departure,
            })
            .unwrap();
        assert_eq!(reset.kind, NavEffectKind::Reset);
        assert_ne!(reset.sequence, departure);
        assert_eq!(rig.nav.resets(), resets);
        assert_eq!(rig.nav.phase(), NavPhase::Resetting);
        assert_eq!(rig.nav.claimed_slot(), None);
        assert_eq!(rig.nav.recovery_hive_slot(), Some(3));
        assert!(!rig.nav.field_arrival_estimated());
        assert!(!rig.nav.hive_prompt_confirmed());

        assert!(
            rig.event(NavEvent::Completed {
                run_epoch: 41,
                sequence: departure,
                success: true,
            })
            .is_none()
        );
        assert_eq!(rig.nav.active_sequence(), Some(reset.sequence));
        assert_eq!(rig.done().unwrap().kind, NavEffectKind::Observe);
        assert_eq!(
            rig.frame(reset_spawn()).unwrap().kind,
            NavEffectKind::Observe
        );
        assert_eq!(rig.frame(honey()).unwrap().kind, NavEffectKind::Observe);
        assert_eq!(rig.nav.phase(), NavPhase::Resetting);
        assert!(matches!(
            rig.frame(SceneObservation {
                reset_anchor_confirmed: true,
                ..honey()
            })
            .unwrap()
            .kind,
            NavEffectKind::RouteToField { .. }
        ));
        assert_eq!(rig.nav.claimed_slot(), Some(3));
        assert_eq!(rig.nav.current_field_index(), 0);
        assert_eq!(rig.nav.completed_cycles(), 0);
    }

    #[test]
    fn collection_reanchor_ignores_stale_paused_terminal_and_other_phase_events() {
        let mut rig = Rig::new(&["Pine Tree"], 0);
        rig.travel();
        let sequence = rig.nav.active_sequence().unwrap();
        for (run_epoch, stale_sequence) in [(40, sequence), (41, sequence + 1)] {
            assert!(
                rig.event(NavEvent::Reanchor {
                    run_epoch,
                    sequence: stale_sequence,
                })
                .is_none()
            );
            assert_eq!(rig.nav.active_sequence(), Some(sequence));
            assert_eq!(rig.nav.phase(), NavPhase::TravelToField);
        }
        rig.event(NavEvent::Pause);
        assert!(
            rig.event(NavEvent::Reanchor {
                run_epoch: 41,
                sequence,
            })
            .is_none()
        );
        assert_eq!(rig.nav.active_sequence(), Some(sequence));
        assert!(rig.nav.is_paused());
        rig.event(NavEvent::Stop);
        assert!(
            rig.event(NavEvent::Reanchor {
                run_epoch: 41,
                sequence,
            })
            .is_none()
        );
        assert_eq!(rig.nav.stop_reason(), Some(StopReason::Cancelled));

        let mut rig = Rig::new(&["Pine Tree"], 0);
        rig.gather();
        let sequence = rig.nav.active_sequence().unwrap();
        assert!(
            rig.event(NavEvent::Reanchor {
                run_epoch: 41,
                sequence,
            })
            .is_none()
        );
        assert_eq!(rig.nav.active_sequence(), Some(sequence));
        assert_eq!(rig.nav.phase(), NavPhase::Gather);
    }

    #[test]
    fn intentional_collection_reset_does_not_refill_or_consume_failure_budget() {
        let mut rig = Rig::new(&["Pine Tree"], 0);
        rig.travel();
        rig.nav.resets = rig.nav.config.max_resets;
        let sequence = rig.nav.active_sequence().unwrap();
        let reset = rig
            .event(NavEvent::Reanchor {
                run_epoch: 41,
                sequence,
            })
            .unwrap();
        assert_eq!(reset.kind, NavEffectKind::Reset);
        assert_eq!(rig.nav.resets(), rig.nav.config.max_resets);
        assert_eq!(
            rig.event(NavEvent::Completed {
                run_epoch: 41,
                sequence: reset.sequence,
                success: false,
            })
            .unwrap()
            .kind,
            NavEffectKind::Stop {
                reason: StopReason::RetryExhausted
            }
        );
    }

    #[test]
    fn configuration_requires_a_real_target_and_bounded_budgets() {
        assert!(NavController::new(NavConfig::default(), 1, 0).is_err());
        let rig = Rig::new(&["Pine Tree"], 1);
        let mut config = rig.nav.config.clone();
        config.max_resets = 6;
        assert!(NavController::new(config, 1, 0).is_err());
        let mut config = rig.nav.config.clone();
        config.minimum_movement_delta = f64::NAN;
        assert!(NavController::new(config, 1, 0).is_err());
    }

    #[test]
    fn initial_frame_precedes_any_input_and_reset_completion_does_not_prove_respawn() {
        let mut rig = Rig::new(&["Pine Tree"], 1);
        assert_eq!(
            rig.event(NavEvent::Poll).unwrap().kind,
            NavEffectKind::Observe
        );
        assert_eq!(rig.frame(alive()).unwrap().kind, NavEffectKind::Reset);
        rig.done();
        for _ in 0..3 {
            assert_eq!(rig.frame(claim()).unwrap().kind, NavEffectKind::Observe);
        }
        assert_eq!(rig.nav.phase(), NavPhase::Resetting);
        assert_eq!(rig.nav.claimed_slot(), None);
        assert_eq!(rig.frame(loading()).unwrap().kind, NavEffectKind::Observe);
        assert!(matches!(
            rig.frame(reset_spawn()).unwrap().kind,
            NavEffectKind::ClaimMove { .. }
        ));
    }

    #[test]
    fn an_unreadable_start_never_sends_reset_input_until_playable() {
        let mut rig = Rig::new(&["Pine Tree"], 1);
        rig.event(NavEvent::Poll);
        assert_eq!(rig.frame(loading()).unwrap().kind, NavEffectKind::Observe);
        assert_eq!(rig.nav.resets(), 0);
        assert_eq!(rig.frame(claim()).unwrap().kind, NavEffectKind::Reset);
        assert_eq!(rig.nav.resets(), 1);
        rig.done();
        assert_eq!(rig.frame(claim()).unwrap().kind, NavEffectKind::Observe);
        assert!(matches!(
            rig.frame(reset_spawn()).unwrap().kind,
            NavEffectKind::ClaimMove { .. }
        ));
    }

    #[test]
    fn all_six_hives_are_tried_once_with_preferred_first_then_reset() {
        let mut rig = Rig::new(&["Pine Tree"], 1);
        rig.claim();
        assert_eq!(rig.nav.claim_slots, [3, 1, 2, 4, 5, 6]);
        for next in [1, 2, 4, 5, 6] {
            rig.done();
            rig.frame(alive());
            // Keep observations flowing while allowing the per-slot deadline.
            rig.now += rig.nav.config.slot_timeout_ms;
            assert_eq!(
                rig.frame(alive()).unwrap().kind,
                NavEffectKind::ClaimMove { slot: next }
            );
        }
        rig.done();
        rig.frame(alive());
        rig.now += rig.nav.config.slot_timeout_ms;
        assert_eq!(rig.frame(alive()).unwrap().kind, NavEffectKind::Reset);
        assert_eq!(rig.nav.resets(), 2);
    }

    #[test]
    fn claim_press_requires_two_new_honey_frames_before_travel() {
        let mut rig = Rig::new(&["Pine Tree"], 1);
        rig.claim();
        rig.done();
        assert_eq!(rig.frame(claim()).unwrap().kind, NavEffectKind::ClaimPress);
        rig.done();
        assert_eq!(rig.frame(claim()).unwrap().kind, NavEffectKind::Observe);
        assert_eq!(rig.frame(honey()).unwrap().kind, NavEffectKind::Observe);
        assert!(matches!(
            rig.frame(honey()).unwrap().kind,
            NavEffectKind::RouteToField { .. }
        ));
        assert_eq!(rig.nav.claimed_slot(), Some(3));
    }

    #[test]
    fn field_arrival_is_estimated_only_after_completed_route_and_fresh_motion_evidence() {
        let mut rig = Rig::new(&["Pine Tree"], 1);
        rig.travel();
        rig.done();
        assert_eq!(rig.frame(alive()).unwrap().kind, NavEffectKind::Observe);
        assert_eq!(rig.nav.phase(), NavPhase::VerifyFieldEstimate);
        assert!(!rig.nav.field_arrival_estimated());
        assert!(matches!(
            rig.frame(moving()).unwrap().kind,
            NavEffectKind::Gather { .. }
        ));
        assert!(rig.nav.field_arrival_estimated());
    }

    #[test]
    fn a_finite_cycle_returns_and_visually_finishes_conversion_before_stopping() {
        let mut rig = Rig::new(&["Pine Tree"], 1);
        rig.convert();
        assert_eq!(rig.nav.phase(), NavPhase::VerifyConversion);
        assert_eq!(rig.nav.completed_cycles(), 0);
        for frame in [honey(), alive(), honey(), honey()] {
            assert_eq!(rig.frame(frame).unwrap().kind, NavEffectKind::Observe);
        }
        assert_eq!(
            rig.finish_conversion().kind,
            NavEffectKind::Stop {
                reason: StopReason::Completed
            }
        );
        assert_eq!(rig.nav.completed_cycles(), 1);
        assert!(rig.nav.hive_prompt_confirmed());
    }

    #[test]
    fn return_dispatch_cannot_substitute_for_honey_prompt() {
        let mut rig = Rig::new(&["Pine Tree"], 1);
        rig.gather();
        rig.done();
        rig.done();
        assert_eq!(rig.frame(moving()).unwrap().kind, NavEffectKind::Observe);
        assert_eq!(rig.nav.phase(), NavPhase::VerifyHive);
        assert!(!rig.nav.hive_prompt_confirmed());
        assert_eq!(rig.frame(honey()).unwrap().kind, NavEffectKind::Convert);
    }

    #[test]
    fn rotations_count_global_rounds_and_continuous_mode_does_not_stop() {
        let mut rig = Rig::new(&["Clover", "Pine Tree"], 0);
        rig.convert();
        assert_eq!(
            rig.finish_conversion().kind,
            NavEffectKind::RouteToField {
                field: "Pine Tree".into()
            }
        );
        assert_eq!(rig.nav.completed_cycles(), 0);
        rig.frame(moving());
        rig.done();
        rig.frame(moving());
        rig.done();
        rig.done();
        rig.frame(honey());
        rig.done();
        assert_eq!(
            rig.finish_conversion().kind,
            NavEffectKind::RouteToField {
                field: "Clover".into()
            }
        );
        assert_eq!(rig.nav.completed_cycles(), 1);
        assert!(!rig.nav.is_terminal());
    }

    #[test]
    fn repeated_recovery_exhausts_one_global_reset_budget() {
        let mut rig = Rig::new(&["Pine Tree"], 1);
        rig.claim();
        for expected in 2..=5 {
            let sequence = rig.nav.active_sequence().unwrap();
            let effect = rig
                .event(NavEvent::Completed {
                    run_epoch: 41,
                    sequence,
                    success: false,
                })
                .unwrap();
            assert_eq!(effect.kind, NavEffectKind::Reset);
            assert_eq!(rig.nav.resets(), expected);
        }
        let sequence = rig.nav.active_sequence().unwrap();
        assert_eq!(
            rig.event(NavEvent::Completed {
                run_epoch: 41,
                sequence,
                success: false
            })
            .unwrap()
            .kind,
            NavEffectKind::Stop {
                reason: StopReason::RetryExhausted
            }
        );
    }

    #[test]
    fn expected_route_motion_stalls_but_stationary_gathering_does_not() {
        let mut rig = Rig::new(&["Pine Tree"], 1);
        rig.travel();
        let still = SceneObservation {
            expect_movement: true,
            movement_delta: Some(0.0),
            ..alive()
        };
        rig.frame(still);
        rig.now += rig.nav.config.stuck_timeout_ms;
        assert_eq!(rig.frame(still).unwrap().kind, NavEffectKind::Reset);
        let mut rig = Rig::new(&["Pine Tree"], 1);
        rig.gather();
        rig.now += rig.nav.config.stuck_timeout_ms;
        assert_eq!(rig.frame(alive()).unwrap().kind, NavEffectKind::Observe);
        assert_eq!(rig.nav.phase(), NavPhase::Gather);
    }

    #[test]
    fn blocked_gather_legs_accumulate_while_release_waits_suspend_the_watch() {
        let mut rig = Rig::new(&["Pine Tree"], 1);
        rig.gather();
        let still = SceneObservation {
            expect_movement: true,
            movement_delta: Some(0.0),
            ..alive()
        };
        rig.frame(still);
        rig.now += rig.nav.config.stuck_timeout_ms / 2;
        assert_eq!(rig.frame(still).unwrap().kind, NavEffectKind::Observe);
        rig.frame(alive()); // no movement key held
        rig.now += rig.nav.config.stuck_timeout_ms * 2;
        assert_eq!(rig.frame(alive()).unwrap().kind, NavEffectKind::Observe);
        assert_eq!(rig.frame(still).unwrap().kind, NavEffectKind::Observe);
        rig.now += rig.nav.config.stuck_timeout_ms / 2;
        assert_eq!(rig.frame(still).unwrap().kind, NavEffectKind::Reset);
    }

    #[test]
    fn bounded_gather_recovery_invalidates_the_old_batch_completion() {
        let mut rig = Rig::new(&["Pine Tree"], 1);
        rig.gather();
        let obsolete = rig.nav.active_sequence().unwrap();
        rig.now += rig.nav.config.gather_timeout_ms;
        assert_eq!(rig.frame(alive()).unwrap().kind, NavEffectKind::Reset);
        let reset = rig.nav.active_sequence();
        assert!(
            rig.event(NavEvent::Completed {
                run_epoch: 41,
                sequence: obsolete,
                success: true
            })
            .is_none()
        );
        assert_eq!(rig.nav.active_sequence(), reset);
        assert_eq!(rig.nav.completed_cycles(), 0);
    }

    #[test]
    fn recovery_with_only_loading_frames_stops_without_issuing_another_reset() {
        let mut rig = Rig::new(&["Pine Tree"], 1);
        rig.travel();
        let obsolete = rig.nav.active_sequence().unwrap();
        rig.now += rig.nav.config.phase_timeout_ms;
        assert!(rig.deliver_frame(loading()).is_none());
        assert_eq!(rig.nav.phase(), NavPhase::Resetting);
        assert_eq!(rig.nav.active_sequence(), None);
        assert_eq!(rig.nav.resets(), 1);
        let since = rig.nav.phase_started_ms;

        assert!(
            rig.event(NavEvent::Completed {
                run_epoch: 41,
                sequence: obsolete,
                success: true,
            })
            .is_none()
        );
        for offset in [1_000, 2_000] {
            rig.now = since + offset;
            assert!(rig.deliver_frame(loading()).is_none());
            assert_eq!(rig.nav.phase_started_ms, since);
            assert_eq!(rig.nav.active_sequence(), None);
        }
        let deadline = since + rig.nav.config.observation_timeout_ms;
        assert_eq!(
            rig.poll_after(deadline - rig.now).unwrap().kind,
            NavEffectKind::Stop {
                reason: StopReason::ObservationTimeout,
            }
        );
        assert!(
            rig.nav
                .stop_detail()
                .unwrap()
                .contains("No new reset input was sent")
        );
        assert_eq!(rig.nav.resets(), 1);
        assert_eq!(rig.nav.completed_cycles(), 0);
    }

    #[test]
    fn a_live_view_within_the_recovery_wait_starts_one_owned_only_reset() {
        let mut rig = Rig::new(&["Pine Tree"], 1);
        rig.travel();
        rig.now += rig.nav.config.phase_timeout_ms;
        assert!(rig.deliver_frame(loading()).is_none());
        rig.now += rig.nav.config.observation_timeout_ms - 50;
        assert_eq!(rig.frame(alive()).unwrap().kind, NavEffectKind::Reset);
        assert!(rig.nav.reset_requires_owned_hive());
        assert_eq!(rig.nav.resets(), 2);
        assert_eq!(rig.nav.phase_started_ms, rig.now);
        assert_eq!(rig.frame(loading()).unwrap().kind, NavEffectKind::Observe);
        assert!(rig.nav.active_sequence().is_some());
    }

    #[test]
    fn loading_breaks_the_native_movement_timing_baseline() {
        let mut rig = Rig::new(&["Pine Tree"], 1);
        rig.travel();
        let still = |elapsed| SceneObservation {
            expect_movement: true,
            movement_elapsed_ms: Some(elapsed),
            ..alive()
        };
        assert!(rig.deliver_frame(still(0)).is_none());
        let limit = rig.nav.config.stuck_timeout_ms;
        assert!(
            rig.deliver_frame(SceneObservation {
                movement_elapsed_ms: Some(limit),
                movement_delta: Some(0.5),
                ..loading()
            })
            .is_none()
        );
        assert!(rig.deliver_frame(still(limit * 2)).is_none());
        assert!(!rig.nav.route_progress_seen);
        assert_eq!(rig.nav.stalled_movement_ms, 0);
        assert_eq!(
            rig.deliver_frame(still(limit * 3)).unwrap().kind,
            NavEffectKind::Reset
        );
    }

    #[test]
    fn pause_freezes_phase_and_observation_deadlines_and_rejects_paused_frames() {
        let mut rig = Rig::new(&["Pine Tree"], 1);
        rig.travel();
        let started = rig.nav.phase_started_ms;
        rig.event(NavEvent::Pause);
        let paused = rig.now;
        rig.now += 1_000_000;
        assert!(rig.frame(moving()).is_none());
        assert!(rig.nav.is_paused());
        assert!(!rig.nav.route_progress_seen);
        rig.event(NavEvent::Resume);
        assert_eq!(rig.nav.phase_started_ms, started + rig.now - paused);
        assert!(!rig.nav.is_terminal());
        assert!(rig.nav.latest.is_none());
    }

    #[test]
    fn completion_during_pause_is_deferred_and_requires_a_new_frame_after_resume() {
        let mut rig = Rig::new(&["Pine Tree"], 1);
        rig.travel();
        rig.event(NavEvent::Pause);
        assert!(rig.done().is_none());
        assert_eq!(rig.nav.phase(), NavPhase::TravelToField);
        rig.event(NavEvent::Resume);
        assert_eq!(rig.nav.phase(), NavPhase::VerifyFieldEstimate);
        assert!(!rig.nav.field_arrival_estimated());
        assert!(matches!(
            rig.frame(moving()).unwrap().kind,
            NavEffectKind::Gather { .. }
        ));
    }

    #[test]
    fn stop_and_emergency_are_terminal_and_old_sequences_or_epochs_cannot_restart() {
        for (event, reason) in [
            (NavEvent::Stop, StopReason::Cancelled),
            (NavEvent::Emergency, StopReason::Emergency),
        ] {
            let mut rig = Rig::new(&["Pine Tree"], 1);
            rig.travel();
            let sequence = rig.nav.active_sequence().unwrap();
            assert_eq!(
                rig.event(event).unwrap().kind,
                NavEffectKind::Stop { reason }
            );
            assert!(
                rig.event(NavEvent::Completed {
                    run_epoch: 41,
                    sequence,
                    success: true
                })
                .is_none()
            );
            assert!(
                rig.event(NavEvent::Completed {
                    run_epoch: 42,
                    sequence,
                    success: true
                })
                .is_none()
            );
            assert!(rig.poll_after(1_000_000).is_none());
        }
    }

    #[test]
    fn duplicate_or_wrong_epoch_completions_are_idempotent() {
        let mut rig = Rig::new(&["Pine Tree"], 1);
        rig.travel();
        let sequence = rig.nav.active_sequence().unwrap();
        assert!(
            rig.event(NavEvent::Completed {
                run_epoch: 40,
                sequence,
                success: true
            })
            .is_none()
        );
        assert_eq!(rig.nav.phase(), NavPhase::TravelToField);
        rig.done();
        assert!(
            rig.event(NavEvent::Completed {
                run_epoch: 41,
                sequence,
                success: true
            })
            .is_none()
        );
        assert_eq!(rig.nav.phase(), NavPhase::VerifyFieldEstimate);
    }

    #[test]
    fn unsafe_current_frame_stops_while_late_foreign_frame_is_ignored() {
        for failure in [0, 2, 3, 4] {
            let mut rig = Rig::new(&["Pine Tree"], 1);
            rig.travel();
            let sequence = rig.nav.active_sequence().unwrap();
            rig.now += 10;
            let mut frame = FreshWindowFrame {
                window_id: 7,
                timestamp_ns: rig.stamp + 1,
                observed_at_ms: rig.now,
                focused: true,
                visible: true,
                input_active: false,
            };
            match failure {
                0 => frame.window_id = 8,
                1 => frame.timestamp_ns = rig.stamp,
                2 => frame.observed_at_ms = rig.now + 1,
                3 => frame.focused = false,
                _ => frame.visible = false,
            }
            assert_eq!(
                rig.nav
                    .tick(NavInput {
                        now_ms: rig.now,
                        event: NavEvent::Frame {
                            run_epoch: 41,
                            sequence,
                            frame,
                            scene: alive()
                        }
                    })
                    .unwrap()
                    .kind,
                NavEffectKind::Stop {
                    reason: StopReason::UnsafeFrame
                }
            );
        }
        let mut rig = Rig::new(&["Pine Tree"], 1);
        rig.travel();
        let frame = FreshWindowFrame {
            window_id: 8,
            timestamp_ns: 0,
            observed_at_ms: 0,
            focused: false,
            visible: false,
            input_active: false,
        };
        assert!(
            rig.event(NavEvent::Frame {
                run_epoch: 40,
                sequence: 1,
                frame,
                scene: alive()
            })
            .is_none()
        );
        assert!(!rig.nav.is_terminal());
    }

    #[test]
    fn duplicate_frame_is_retried_without_stopping() {
        let mut rig = Rig::new(&["Pine Tree"], 1);
        rig.travel();
        let sequence = rig.nav.active_sequence().unwrap();
        let frame = FreshWindowFrame {
            window_id: 7,
            timestamp_ns: rig.stamp,
            observed_at_ms: rig.now,
            focused: true,
            visible: true,
            input_active: false,
        };
        rig.event(NavEvent::Frame {
            run_epoch: 41,
            sequence,
            frame,
            scene: alive(),
        });
        assert!(!rig.nav.is_terminal());
        assert!(rig.nav.latest.is_none());
        rig.frame(moving());
        assert!(rig.nav.rejected_frame_since_ms.is_none());
        assert!(!rig.nav.is_terminal());
    }

    #[test]
    fn a_stale_frame_retries_an_in_flight_checkpoint_but_stops_native_playback() {
        for input_active in [false, true] {
            let mut rig = Rig::new(&["Pine Tree"], 1);
            rig.travel();
            let sequence = rig.nav.active_sequence().unwrap();
            let observed_at_ms = rig.now;
            rig.now += rig.nav.config.max_frame_age_ms;
            let stamp = rig.stamp + 1;
            let effect = rig.event(NavEvent::Frame {
                run_epoch: 41,
                sequence,
                frame: FreshWindowFrame {
                    window_id: 7,
                    timestamp_ns: stamp,
                    observed_at_ms,
                    focused: true,
                    visible: true,
                    input_active,
                },
                scene: moving(),
            });
            assert!(!rig.nav.accepted_frame(stamp));
            assert!(!rig.nav.route_progress_seen);
            if input_active {
                assert_eq!(
                    effect.unwrap().kind,
                    NavEffectKind::Stop {
                        reason: StopReason::UnsafeFrame
                    },
                );
            } else {
                assert!(effect.is_none());
                assert_eq!(rig.nav.active_sequence(), Some(sequence));
                assert!(rig.nav.rejected_frame_since_ms.is_some());
                assert_eq!(rig.frame(alive()).unwrap().kind, NavEffectKind::Observe);
                assert!(rig.nav.rejected_frame_since_ms.is_none());
            }
        }
    }

    #[test]
    fn a_frame_received_before_the_next_clock_tick_starts_reset() {
        let mut rig = Rig::new(&["Sunflower"], 1);
        let observation = rig.event(NavEvent::Poll).unwrap();
        let received_at = rig.now + 1;
        rig.now = received_at + 1;
        let effect = rig
            .nav
            .tick(NavInput {
                now_ms: rig.now,
                event: NavEvent::Frame {
                    run_epoch: 41,
                    sequence: observation.sequence,
                    frame: FreshWindowFrame {
                        window_id: 7,
                        timestamp_ns: 1,
                        observed_at_ms: received_at,
                        focused: true,
                        visible: true,
                        input_active: false,
                    },
                    scene: alive(),
                },
            })
            .unwrap();
        assert_eq!(effect.kind, NavEffectKind::Reset);
        assert!(!rig.nav.is_terminal());
    }

    #[test]
    fn a_fresh_post_reset_anchor_is_required_before_claiming() {
        let mut rig = Rig::new(&["Sunflower"], 1);
        rig.event(NavEvent::Poll);
        assert_eq!(rig.frame(alive()).unwrap().kind, NavEffectKind::Reset);
        rig.done();
        rig.frame(claim());
        assert_eq!(rig.nav.phase(), NavPhase::Resetting);
        // Losing an owned anchor must not fall back to a central-spawn path
        // merely because some other pad's claim banner is visible.
        rig.frame(SceneObservation {
            reset_anchor_confirmed: true,
            ..claim()
        });
        assert_eq!(rig.nav.phase(), NavPhase::Resetting);
        let effect = rig.frame(reset_spawn()).unwrap();
        assert_eq!(effect.kind, NavEffectKind::ClaimMove { slot: 3 });
    }

    #[test]
    fn a_confirmed_post_reset_anchor_can_resume_at_an_owned_hive() {
        let mut rig = Rig::new(&["Sunflower"], 1);
        rig.event(NavEvent::Poll);
        rig.frame(alive());
        rig.done();
        rig.frame(SceneObservation {
            reset_anchor_confirmed: true,
            ..Default::default()
        });
        assert_eq!(rig.nav.phase(), NavPhase::Resetting);
        let effect = rig
            .frame(SceneObservation {
                reset_anchor_confirmed: true,
                ..honey()
            })
            .unwrap();
        assert!(matches!(effect.kind, NavEffectKind::RouteToField { .. }));
        assert_eq!(rig.nav.claimed_slot(), Some(3));
    }

    #[test]
    fn unverified_initial_run_never_skips_claim_hive_without_reset_anchor_confirmation() {
        let mut rig = Rig::new(&["Pine Tree"], 0);
        rig.event(NavEvent::Poll);
        assert_eq!(rig.frame(alive()).unwrap().kind, NavEffectKind::Reset);
        rig.done();
        assert_eq!(rig.nav.phase(), NavPhase::Resetting);
        assert_eq!(rig.nav.verified_claim_slot(), None);
        assert_eq!(rig.frame(honey()).unwrap().kind, NavEffectKind::Observe);
        assert_eq!(rig.nav.phase(), NavPhase::Resetting);
    }

    #[test]
    fn missing_observations_and_disconnection_release_the_run() {
        let mut rig = Rig::new(&["Pine Tree"], 1);
        rig.event(NavEvent::Poll);
        assert_eq!(
            rig.poll_after(3_000).unwrap().kind,
            NavEffectKind::Stop {
                reason: StopReason::ObservationTimeout
            }
        );
        let mut rig = Rig::new(&["Pine Tree"], 1);
        rig.travel();
        assert_eq!(
            rig.frame(SceneObservation {
                disconnected: true,
                ..alive()
            })
            .unwrap()
            .kind,
            NavEffectKind::Stop {
                reason: StopReason::Disconnected
            }
        );
    }

    #[test]
    fn conversion_timeout_recovers_without_advancing_the_cycle() {
        let mut rig = Rig::new(&["Pine Tree"], 1);
        rig.convert();
        rig.now += rig.nav.config.convert_timeout_ms;
        assert_eq!(rig.frame(honey()).unwrap().kind, NavEffectKind::Reset);
        assert_eq!(rig.nav.completed_cycles(), 0);
    }

    #[test]
    fn conversion_completion_requires_consecutive_unambiguous_fresh_frames() {
        let complete = empty_hive();
        for interruption in [
            SceneObservation {
                movement_delta: Some(f64::NAN),
                ..alive()
            },
            SceneObservation {
                loading: true,
                ..alive()
            },
            SceneObservation {
                hive_prompt: true,
                ..honey()
            },
            SceneObservation {
                loading: true,
                ..SceneObservation::default()
            },
            SceneObservation {
                conversion_complete: true,
                hive_prompt: true,
                ..honey()
            },
            SceneObservation {
                occupied_prompt: true,
                ..complete
            },
        ] {
            let mut rig = Rig::new(&["Pine Tree"], 1);
            rig.convert();
            rig.frame(complete);
            rig.frame(interruption);
            assert_eq!(rig.nav.completed_cycles(), 0);
            assert_eq!(rig.frame(complete).unwrap().kind, NavEffectKind::Observe);
            assert_eq!(rig.nav.phase(), NavPhase::VerifyConversion);
            assert_eq!(
                rig.frame(complete).unwrap().kind,
                NavEffectKind::Stop {
                    reason: StopReason::Completed
                }
            );
        }
    }

    #[test]
    fn an_empty_backpack_at_the_conversion_gate_skips_e_but_still_needs_fresh_proof() {
        let mut rig = Rig::new(&["Pine Tree"], 1);
        rig.gather();
        rig.done();
        rig.done();
        assert_eq!(rig.frame(honey()).unwrap().kind, NavEffectKind::Convert);
        // The backpack emptied after the first decision, before the host
        // would have submitted E. The host completes the gate with no input.
        assert_eq!(
            rig.frame(empty_hive()).unwrap().kind,
            NavEffectKind::Observe
        );
        let deadline_start = rig.nav.phase_started_ms;
        rig.done();
        assert_eq!(rig.nav.phase_started_ms, deadline_start);
        assert_eq!(
            rig.frame(empty_hive()).unwrap().kind,
            NavEffectKind::Observe
        );
        assert_eq!(rig.nav.completed_cycles(), 0);
        assert_eq!(
            rig.frame(empty_hive()).unwrap().kind,
            NavEffectKind::Stop {
                reason: StopReason::Completed
            }
        );
    }

    #[test]
    fn duplicate_field_cards_keep_their_own_conversion_deadlines() {
        let mut rig = Rig::new(&["Clover", "Clover"], 0);
        rig.nav.config.convert_timeouts_ms = vec![1_000, 5_000];
        rig.nav.config.validate().unwrap();
        rig.convert();
        assert_eq!(rig.nav.conversion_timeout_ms(), 1_000);
        assert!(matches!(
            rig.finish_conversion().kind,
            NavEffectKind::RouteToField { .. }
        ));
        assert_eq!(rig.nav.current_field_index(), 1);
        assert_eq!(rig.nav.current_field(), "Clover");
        rig.frame(moving());
        rig.done();
        rig.frame(moving());
        rig.done();
        rig.done();
        rig.frame(honey());
        rig.done();
        assert_eq!(rig.nav.phase(), NavPhase::VerifyConversion);
        assert_eq!(rig.nav.conversion_timeout_ms(), 5_000);
        rig.now += 1_000;
        assert_eq!(rig.frame(honey()).unwrap().kind, NavEffectKind::Observe);
        rig.now += 4_000;
        assert_eq!(rig.frame(honey()).unwrap().kind, NavEffectKind::Reset);
        assert_eq!(rig.nav.current_field_index(), 1);
        assert_eq!(rig.nav.completed_cycles(), 0);
    }

    #[test]
    fn card_conversion_deadlines_require_matching_count_and_bounded_values() {
        let rig = Rig::new(&["Clover", "Clover"], 0);
        assert!(rig.nav.config.validate().is_ok());
        for invalid in [vec![1_000], vec![0, 5_000], vec![1_000, 3_600_001]] {
            let mut config = rig.nav.config.clone();
            config.convert_timeouts_ms = invalid;
            assert!(config.validate().is_err());
        }
    }

    #[test]
    fn a_long_authored_walk_keeps_its_deadline_instead_of_resetting_at_two_minutes() {
        let mut rig = Rig::new(&["Mountain Top"], 1);
        rig.nav.config.outbound_timeouts_ms = vec![180_000];
        rig.travel();
        for _ in 0..130 {
            rig.now += 990;
            rig.frame(moving());
            assert_eq!(rig.nav.phase(), NavPhase::TravelToField);
        }
        rig.now = rig.nav.phase_started_ms + 180_000;
        assert_eq!(rig.frame(moving()).unwrap().kind, NavEffectKind::Reset);
    }

    #[test]
    fn travel_deadlines_follow_card_index_and_leave_verification_bounded() {
        let mut rig = Rig::new(&["Clover", "Clover"], 1);
        rig.nav.config.outbound_timeouts_ms = vec![150_000, 240_000];
        rig.nav.config.return_timeouts_ms = vec![160_000, 250_000];
        rig.travel();
        assert_eq!(rig.nav.phase_timeout_ms(), 150_000);
        rig.nav.field_index = 1;
        assert_eq!(rig.nav.phase_timeout_ms(), 240_000);
        rig.nav.phase = NavPhase::ReturnToHive;
        assert_eq!(rig.nav.phase_timeout_ms(), 250_000);
        rig.nav.phase = NavPhase::VerifyHive;
        assert_eq!(rig.nav.phase_timeout_ms(), 120_000);
        for invalid in [vec![0, 1], vec![600_001, 1], vec![150_000]] {
            rig.nav.config.outbound_timeouts_ms = invalid;
            assert!(rig.nav.config.validate().is_err());
        }
    }

    #[test]
    fn occupied_hive_advances_to_next_candidate_and_resets_stall_clock_per_move() {
        let mut rig = Rig::new(&["Sunflower"], 1);
        rig.claim();
        rig.done();
        // Two fresh occupied observations on slot 3 advance immediately to slot 1
        // and reset stalled movement accumulators across candidate hive moves.
        assert_eq!(
            rig.frame(SceneObservation {
                occupied_prompt: true,
                ..alive()
            })
            .unwrap()
            .kind,
            NavEffectKind::Observe
        );
        let next_move = rig
            .frame(SceneObservation {
                occupied_prompt: true,
                ..alive()
            })
            .unwrap();
        assert_eq!(next_move.kind, NavEffectKind::ClaimMove { slot: 1 });
        assert_eq!(rig.nav.phase(), NavPhase::ClaimHive);
    }

    #[test]
    fn unreadable_frames_between_hives_do_not_restart_the_claim_search() {
        let mut rig = Rig::new(&["Sunflower"], 1);
        rig.claim();
        let occupied = SceneObservation {
            occupied_prompt: true,
            ..alive()
        };
        for next in [1, 2] {
            let walking = rig.nav.active_sequence();
            assert_eq!(rig.frame(loading()).unwrap().kind, NavEffectKind::Observe);
            assert_eq!(rig.nav.active_sequence(), walking);
            rig.done();
            rig.frame(occupied);
            rig.frame(loading());
            assert_eq!(rig.frame(occupied).unwrap().kind, NavEffectKind::Observe);
            assert_eq!(
                rig.frame(occupied).unwrap().kind,
                NavEffectKind::ClaimMove { slot: next }
            );
        }
        rig.done();
        assert_eq!(rig.frame(claim()).unwrap().kind, NavEffectKind::ClaimPress);
        rig.done();
        rig.frame(honey());
        assert!(matches!(
            rig.frame(honey()).unwrap().kind,
            NavEffectKind::RouteToField { .. }
        ));
        assert_eq!(rig.nav.claimed_slot(), Some(2));
        assert_eq!(rig.nav.resets(), 1);
    }

    #[test]
    fn bounded_hive_moves_finish_all_candidates_without_wall_contact_resets() {
        let mut rig = Rig::new(&["Sunflower"], 1);
        rig.claim();
        for (index, next) in [1, 2, 4, 5, 6].into_iter().enumerate() {
            // This authored wall-clamped move has no scene change. Each move
            // stays within its own deadline even after the whole search has
            // exceeded the unrelated two-minute phase budget.
            rig.now += 90_000;
            rig.frame(SceneObservation {
                expect_movement: true,
                movement_elapsed_ms: Some((index as u64 + 1) * 90_000),
                movement_delta: Some(0.0),
                ..alive()
            });
            assert_eq!(rig.nav.phase(), NavPhase::ClaimHive);
            assert_eq!(rig.nav.resets(), 1);
            rig.done();
            let occupied = SceneObservation {
                occupied_prompt: true,
                ..alive()
            };
            rig.frame(occupied);
            assert_eq!(
                rig.frame(occupied).unwrap().kind,
                NavEffectKind::ClaimMove { slot: next }
            );
        }
    }

    #[test]
    fn first_fresh_availability_check_starts_the_inspection_window() {
        let mut rig = Rig::new(&["Sunflower"], 1);
        rig.claim();
        rig.done();
        rig.now += rig.nav.config.slot_timeout_ms + 100;
        assert_eq!(rig.frame(alive()).unwrap().kind, NavEffectKind::Observe);
        assert_eq!(rig.frame(alive()).unwrap().kind, NavEffectKind::Observe);
        assert_eq!(rig.nav.resets(), 1);
        rig.now += rig.nav.config.slot_timeout_ms;
        assert_eq!(
            rig.frame(alive()).unwrap().kind,
            NavEffectKind::ClaimMove { slot: 1 }
        );
        assert_eq!(rig.nav.resets(), 1);
    }

    #[test]
    fn pad_inspection_is_short_but_respects_the_configured_capture_rate() {
        let mut rig = Rig::new(&["Sunflower"], 1);
        for (interval, window) in [(250, 1_000), (500, 1_500), (1_000, 3_000)] {
            rig.nav.config.observation_interval_ms = interval;
            assert_eq!(rig.nav.claim_inspection_timeout_ms(), window);
            assert_eq!(rig.nav.claim_confirmation_timeout_ms(), 10_000);
        }
    }

    #[test]
    fn stationary_watchdog_jitter_does_not_skip_a_poll() {
        let mut rig = Rig::new(&["Sunflower"], 1);
        rig.claim();
        rig.nav.config.observation_interval_ms = 250;
        assert_eq!(rig.frame(alive()).unwrap().kind, NavEffectKind::Observe);
        assert!(
            rig.poll_after(249).is_none(),
            "walk capture rate is unchanged"
        );
        assert_eq!(rig.done().unwrap().kind, NavEffectKind::Observe);
        assert!(rig.frame(alive()).is_none());
        assert_eq!(rig.poll_after(239).unwrap().kind, NavEffectKind::Observe);
    }

    #[test]
    fn miss_deadline_does_not_skip_a_pad_without_a_new_read() {
        let mut rig = Rig::new(&["Sunflower"], 1);
        rig.claim();
        assert_eq!(rig.frame(claim()).unwrap().kind, NavEffectKind::Observe);
        assert_eq!(rig.done().unwrap().kind, NavEffectKind::Observe);
        rig.frame(alive());
        rig.now += 500;
        rig.frame(alive());
        // Polling past the deadline with a recent, but pre-deadline, miss
        // cannot advance the candidate. The new deadline frame can claim it.
        rig.poll_after(500);
        assert_eq!(rig.nav.active_sequence(), None);
        assert_eq!(rig.nav.claim_index, 0);
        assert_eq!(rig.frame(claim()).unwrap().kind, NavEffectKind::ClaimPress);
    }

    #[test]
    fn submitted_claim_gets_a_separate_confirmation_window() {
        let mut rig = Rig::new(&["Sunflower"], 1);
        rig.claim();
        rig.done();
        assert_eq!(rig.frame(claim()).unwrap().kind, NavEffectKind::ClaimPress);
        rig.done();
        rig.frame(alive());
        rig.now += rig.nav.config.slot_timeout_ms;
        assert_eq!(rig.frame(alive()).unwrap().kind, NavEffectKind::Observe);
        assert_eq!(rig.nav.phase(), NavPhase::ClaimHive);
        rig.frame(honey());
        assert!(matches!(
            rig.frame(honey()).unwrap().kind,
            NavEffectKind::RouteToField { .. }
        ));
    }

    #[test]
    fn one_owned_read_with_the_reported_miss_sequences_reacquires_the_candidate() {
        // The logs give counts, not frame order. In both reports the claim
        // was submitted, one frame read owned, and almost every other read
        // was blank. End each synthetic sequence just past the deadline.
        for (slot, misses, tick_delay) in [(2, 39, 240), (4, 40, 235)] {
            let mut rig = Rig::new(&["Pine Tree"], 1);
            rig.nav = NavController::new(
                NavConfig {
                    preferred_hive_slot: 1,
                    ..rig.nav.config.clone()
                },
                41,
                0,
            )
            .unwrap();
            rig.claim();
            for next in 2..=slot {
                rig.done();
                assert_eq!(rig.frame(alive()).unwrap().kind, NavEffectKind::Observe);
                rig.now += rig.nav.claim_inspection_timeout_ms();
                assert_eq!(
                    rig.frame(alive()).unwrap().kind,
                    NavEffectKind::ClaimMove { slot: next }
                );
            }
            rig.done();
            assert_eq!(rig.frame(claim()).unwrap().kind, NavEffectKind::ClaimPress);
            if slot == 4 {
                // The second pre-input read accounts for the extra Claim Hive.
                assert_eq!(rig.frame(claim()).unwrap().kind, NavEffectKind::Observe);
            }
            rig.done();
            assert_eq!(rig.frame(claim()).unwrap().kind, NavEffectKind::Observe);
            rig.now += tick_delay;
            assert_eq!(rig.frame(honey()).unwrap().kind, NavEffectKind::Observe);
            for miss in 1..=misses {
                rig.now += tick_delay;
                assert_eq!(
                    rig.frame(alive()).unwrap().kind,
                    if miss == misses {
                        NavEffectKind::ClaimReapproach { slot }
                    } else {
                        NavEffectKind::Observe
                    },
                    "hive {slot}, blank read {miss}"
                );
            }

            assert_eq!(rig.nav.resets(), 1);
            assert_eq!(rig.finish_unconfirmed_reapproach(), NavEffectKind::Reset);
            assert!(rig.nav.verifying_claim_after_reset());
            assert_eq!(rig.nav.recovery_hive_slot(), Some(slot));
            assert_eq!(rig.nav.claimed_slot(), None);
            assert_eq!(rig.nav.verified_claim_slot(), None);
            assert_eq!(rig.nav.resets(), 2);
            rig.done();
            assert_eq!(
                rig.frame(reset_spawn()).unwrap().kind,
                NavEffectKind::Observe
            );
            assert_eq!(rig.frame(honey()).unwrap().kind, NavEffectKind::Observe);
            assert_eq!(
                rig.frame(SceneObservation {
                    reset_anchor_confirmed: true,
                    ..honey()
                })
                .unwrap()
                .kind,
                NavEffectKind::RouteToField {
                    field: "Pine Tree".into()
                }
            );
            assert_eq!(rig.nav.claimed_slot(), Some(slot));
            assert_eq!(rig.nav.verified_claim_slot(), Some(slot));
            rig.frame(moving());
            rig.done();
            assert_eq!(
                rig.frame(moving()).unwrap().kind,
                NavEffectKind::Gather {
                    field: "Pine Tree".into()
                }
            );
        }
    }

    #[test]
    fn no_owned_reads_in_reported_hive_two_sequence_rechecks_and_leaves_the_same_pad() {
        let mut rig = Rig::new(&["Pine Tree"], 1);
        rig.nav = NavController::new(
            NavConfig {
                preferred_hive_slot: 1,
                ..rig.nav.config.clone()
            },
            41,
            0,
        )
        .unwrap();
        rig.claim();
        rig.done();
        rig.frame(alive());
        rig.now += rig.nav.claim_inspection_timeout_ms();
        assert_eq!(
            rig.frame(alive()).unwrap().kind,
            NavEffectKind::ClaimMove { slot: 2 }
        );
        rig.done();
        assert_eq!(rig.frame(claim()).unwrap().kind, NavEffectKind::ClaimPress);
        // The counts in the report don't identify frame order. Model two
        // Claim Hive reads before E and two after, then 39 readable misses.
        assert_eq!(rig.frame(claim()).unwrap().kind, NavEffectKind::Observe);
        rig.done();
        assert_eq!(rig.frame(claim()).unwrap().kind, NavEffectKind::Observe);
        rig.now += 240;
        assert_eq!(rig.frame(claim()).unwrap().kind, NavEffectKind::Observe);
        for miss in 1..=39 {
            rig.now += 240;
            assert_eq!(
                rig.frame(alive()).unwrap().kind,
                if miss == 39 {
                    NavEffectKind::ClaimReapproach { slot: 2 }
                } else {
                    NavEffectKind::Observe
                },
                "blank read {miss}"
            );
        }
        let collect_pollen = SceneObservation {
            hive_prompt: true,
            conversion_complete: true,
            ..alive()
        };
        // Neither the movement nor a prompt while still moving verifies a slot.
        assert_eq!(
            rig.frame(collect_pollen).unwrap().kind,
            NavEffectKind::Observe
        );
        rig.done();
        assert_eq!(
            rig.frame(collect_pollen).unwrap().kind,
            NavEffectKind::Observe
        );
        assert_eq!(rig.nav.verified_claim_slot(), None);
        assert_eq!(
            rig.frame(collect_pollen).unwrap().kind,
            NavEffectKind::RouteToField {
                field: "Pine Tree".into()
            }
        );
        assert_eq!(rig.nav.claimed_slot(), Some(2));
        assert_eq!(rig.nav.verified_claim_slot(), Some(2));
        rig.frame(moving());
        rig.done();
        assert_eq!(
            rig.frame(moving()).unwrap().kind,
            NavEffectKind::Gather {
                field: "Pine Tree".into()
            }
        );
        assert_eq!(
            rig.done().unwrap().kind,
            NavEffectKind::RouteHome {
                field: "Pine Tree".into()
            }
        );
        assert_eq!(rig.nav.claimed_slot(), Some(2));
        assert_eq!(rig.nav.resets(), 1);
    }

    #[test]
    fn post_press_ownership_tolerates_blank_reads_but_not_contradiction_or_loading() {
        for interruption in [alive(), claim(), loading()] {
            let mut rig = Rig::new(&["Pine Tree"], 1);
            rig.claim();
            rig.done();
            assert_eq!(rig.frame(claim()).unwrap().kind, NavEffectKind::ClaimPress);
            // Evidence captured during the E hold is not post-press evidence.
            rig.frame(honey());
            rig.done();
            assert_eq!(rig.frame(honey()).unwrap().kind, NavEffectKind::Observe);
            assert_eq!(
                rig.frame(interruption).unwrap().kind,
                NavEffectKind::Observe
            );
            let mut next = rig.frame(honey()).unwrap().kind;
            if interruption.claim_prompt || interruption.loading {
                assert_eq!(next, NavEffectKind::Observe);
                next = rig.frame(honey()).unwrap().kind;
            }
            assert_eq!(
                next,
                NavEffectKind::RouteToField {
                    field: "Pine Tree".into()
                }
            );
            assert_eq!(rig.nav.resets(), 1);
        }
    }

    #[test]
    fn unknown_claim_result_without_an_owned_read_cannot_reuse_the_preferred_slot() {
        let mut rig = Rig::new(&["Pine Tree"], 1);
        rig.claim();
        rig.done();
        assert_eq!(rig.frame(claim()).unwrap().kind, NavEffectKind::ClaimPress);
        rig.done();
        rig.frame(alive());
        rig.now += rig.nav.claim_confirmation_timeout_ms();
        assert_eq!(
            rig.frame(alive()).unwrap().kind,
            NavEffectKind::ClaimReapproach { slot: 3 }
        );
        assert_eq!(rig.finish_unconfirmed_reapproach(), NavEffectKind::Reset);
        assert_eq!(rig.nav.recovery_hive_slot(), None);
        rig.done();
        let owned = SceneObservation {
            reset_anchor_confirmed: true,
            ..honey()
        };
        assert_eq!(rig.frame(owned).unwrap().kind, NavEffectKind::Observe);
        rig.nav.set_discovered_hive_slot(5).unwrap();
        assert_eq!(rig.nav.verified_claim_slot(), None);
        assert!(matches!(
            rig.frame(owned).unwrap().kind,
            NavEffectKind::RouteToField { .. }
        ));
        assert_eq!(rig.nav.verified_claim_slot(), Some(5));
    }

    #[test]
    fn an_unconfirmed_claim_recovery_is_bounded_and_cannot_replay_e() {
        for max_resets in [1, 5] {
            let mut rig = Rig::new(&["Pine Tree"], 1);
            rig.nav.config.max_resets = max_resets;
            rig.claim();
            rig.done();
            assert_eq!(rig.frame(claim()).unwrap().kind, NavEffectKind::ClaimPress);
            rig.done();
            rig.frame(honey());
            rig.event(NavEvent::Pause);
            rig.event(NavEvent::Resume);
            assert_eq!(rig.frame(honey()).unwrap().kind, NavEffectKind::Observe);
            rig.now += rig.nav.claim_confirmation_timeout_ms();
            assert_eq!(
                rig.frame(alive()).unwrap().kind,
                NavEffectKind::ClaimReapproach { slot: 3 }
            );
            let mut effect = rig.finish_unconfirmed_reapproach();
            if max_resets > 1 {
                assert_eq!(effect, NavEffectKind::Reset);
                rig.done();
                assert_eq!(
                    rig.frame(reset_spawn()).unwrap().kind,
                    NavEffectKind::Observe
                );
                rig.now += rig.nav.config.phase_timeout_ms;
                effect = rig.frame(reset_spawn()).unwrap().kind;
            }
            assert_eq!(
                effect,
                NavEffectKind::Stop {
                    reason: StopReason::ClaimUnconfirmed
                }
            );
            assert_eq!(rig.nav.verified_claim_slot(), None);
            assert_eq!(rig.nav.claim_index, 0);
        }
    }

    #[test]
    fn trade_during_confirmation_does_not_shorten_the_post_press_window() {
        let mut rig = Rig::new(&["Sunflower"], 1);
        rig.claim();
        rig.done();
        assert_eq!(rig.frame(claim()).unwrap().kind, NavEffectKind::ClaimPress);
        rig.done();
        let occupied = SceneObservation {
            occupied_prompt: true,
            ..alive()
        };
        rig.frame(occupied);
        assert_eq!(rig.frame(occupied).unwrap().kind, NavEffectKind::Observe);
        assert_eq!(rig.nav.claim_index, 0);
        rig.now += rig.nav.claim_confirmation_timeout_ms();
        assert_eq!(
            rig.frame(occupied).unwrap().kind,
            NavEffectKind::ClaimMove { slot: 1 }
        );
    }

    #[test]
    fn ownership_on_the_confirmation_deadline_gets_one_more_fresh_read() {
        for second_read in [honey(), alive()] {
            let mut rig = Rig::new(&["Sunflower"], 1);
            rig.claim();
            rig.done();
            assert_eq!(rig.frame(claim()).unwrap().kind, NavEffectKind::ClaimPress);
            rig.done();
            rig.frame(alive());
            rig.now += rig.nav.claim_confirmation_timeout_ms();
            assert_eq!(rig.frame(honey()).unwrap().kind, NavEffectKind::Observe);
            let next = rig.frame(second_read).unwrap().kind;
            if second_read.honey_prompt {
                assert!(matches!(next, NavEffectKind::RouteToField { .. }));
            } else {
                assert_eq!(next, NavEffectKind::ClaimReapproach { slot: 3 });
                assert_eq!(rig.nav.resets(), 1);
            }
        }
    }

    #[test]
    fn a_disconnect_during_the_same_pad_recheck_stops_without_another_input() {
        let mut rig = Rig::new(&["Pine Tree"], 1);
        rig.claim();
        rig.done();
        assert_eq!(rig.frame(claim()).unwrap().kind, NavEffectKind::ClaimPress);
        rig.done();
        rig.frame(alive());
        rig.now += rig.nav.claim_confirmation_timeout_ms();
        assert_eq!(
            rig.frame(alive()).unwrap().kind,
            NavEffectKind::ClaimReapproach { slot: 3 }
        );
        assert_eq!(
            rig.frame(SceneObservation {
                disconnected: true,
                ..honey()
            })
            .unwrap()
            .kind,
            NavEffectKind::Stop {
                reason: StopReason::Disconnected
            }
        );
        assert_eq!(rig.nav.resets(), 1);
        assert_eq!(rig.nav.verified_claim_slot(), None);
        assert!(rig.event(NavEvent::Poll).is_none());
    }

    #[test]
    fn a_lost_unsubmitted_claim_prompt_is_rechecked_without_reset_or_input_ack() {
        let mut rig = Rig::new(&["Sunflower"], 1);
        rig.claim();
        rig.done();
        let press = rig.frame(claim()).unwrap();
        assert_eq!(press.kind, NavEffectKind::ClaimPress);
        rig.event(NavEvent::ClaimRecheck {
            run_epoch: 41,
            sequence: press.sequence,
        });
        assert_eq!(rig.nav.claimed_slot(), None);
        assert_eq!(rig.nav.resets(), 1);
        let occupied = SceneObservation {
            occupied_prompt: true,
            ..alive()
        };
        rig.frame(occupied);
        assert_eq!(
            rig.frame(occupied).unwrap().kind,
            NavEffectKind::ClaimMove { slot: 1 }
        );
        assert_eq!(rig.nav.resets(), 1);
    }
}
