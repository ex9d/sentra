//! Host orchestration for bounded, foreground BSS navigation. Routes estimate
//! field arrival; hive/cannon prompts and reset lifecycle use fresh frames.
use super::*;
use super::{collection_tasks, planter_tasks};
use crate::services::{
    macro_account_settings::{self, ClaimMethod, NavigationSettings},
    macro_bss::{BssProfile, Collection},
    macro_collection_vision,
    macro_motion::MovementCalibration,
    macro_navigation::{
        FreshWindowFrame, NAV_FRAME_MAX_AGE_MS, NavConfig, NavController, NavEffect, NavEffectKind,
        NavEvent, NavInput, NavPhase, StopReason,
    },
    macro_navigation_buffs::{BuffTracker, MovementBuffs},
    macro_navigation_vision::{self as vision, ProgressSignature},
    macro_path_integrity, macro_preferences,
    macro_routes::{self as routes, MoveMethod, RouteContext, RouteKind, RouteStep},
};
use std::collections::VecDeque;

static EPOCH: AtomicU64 = AtomicU64::new(1);

const CANNON_STRIDE_TILES: f64 = 1.5;
const CANNON_RIGHT_STEPS: u8 = 12;
const CANNON_LEFT_MARGIN_STEPS: u8 = 9;
const CANNON_SETTLE_MS: u32 = 100;
const CANNON_UNREADABLE_FRAMES: u8 = 3;
const HIVE_RETURN_STRIDE_TILES: f64 = 9.2;
const HIVE_RETURN_RIGHT_STRIDES: u8 = 6;
const GATHER_SHIFT_LOCK_READS: u8 = 6;
const NAV_FRAME_MAX_AGE: Duration = Duration::from_millis(NAV_FRAME_MAX_AGE_MS);

enum Operation {
    Batch(Vec<Action>, bool),
    Gather {
        actions: Vec<Action>,
        moving: bool,
        hotbar: Option<hotbar::Visit>,
        shift_lock: Option<ShiftLockCheck>,
    },
    ClaimPress,
    Convert,
    RouteSection(Vec<RouteStep>),
    Respawn {
        probe_after_ms: u64,
        health: ResetHealth,
    },
    ResetAnchor {
        previous: Option<ResetOrigin>,
    },
    DiscoverSlot {
        centered: bool,
        steps_right: u8,
        missed_streak: u8,
        return_needed: bool,
    },
    ShiftLock(ShiftLockCheck),
    Cannon {
        search: CannonSearch,
    },
    FindHive(HiveSearch),
    CollectionPrompt {
        checks: u8,
        streak: u8,
    },
    CollectionVerify {
        checks: u8,
        streak: u8,
    },
    PlanterCheck {
        stage: planter_tasks::Check,
        checks: u8,
        streak: u8,
    },
}

impl Operation {
    fn shift_lock_check(&self) -> Option<ShiftLockCheck> {
        match self {
            Self::ShiftLock(check) => Some(*check),
            Self::Gather { shift_lock, .. } => *shift_lock,
            _ => None,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum ShiftLockCheck {
    Travel { taps: u8 },
    Gather { reads_after_tap: Option<u8> },
}

#[derive(Debug, PartialEq, Eq)]
enum ShiftLockStep {
    Ready,
    Observe(ShiftLockCheck),
    Tap(ShiftLockCheck),
    Failed(&'static str),
}

impl ShiftLockCheck {
    fn after_tap(self) -> bool {
        matches!(
            self,
            Self::Travel { taps: 1.. }
                | Self::Gather {
                    reads_after_tap: Some(_)
                }
        )
    }

    fn observe(self, icon_on: bool) -> ShiftLockStep {
        use ShiftLockStep::*;
        match self {
            // Preserve the existing travel check: only a positive on-icon
            // authorizes a press. No match is not proof of an off state.
            Self::Travel { .. } if !icon_on => Ready,
            Self::Travel { taps: 2.. } => Failed("Shift Lock did not turn off"),
            Self::Travel { taps } => Tap(Self::Travel { taps: taps + 1 }),
            Self::Gather { .. } if icon_on => Ready,
            // The user opted in and the outbound route used its normal
            // off-state setup. Try once; never toggle again on a missed icon.
            Self::Gather {
                reads_after_tap: None,
            } => Tap(Self::Gather {
                reads_after_tap: Some(0),
            }),
            Self::Gather {
                reads_after_tap: Some(reads),
            } if reads + 1 < GATHER_SHIFT_LOCK_READS => Observe(Self::Gather {
                reads_after_tap: Some(reads + 1),
            }),
            Self::Gather { .. } => Failed(
                "Shift Lock could not be confirmed at the field. Enable Shift Lock Switch in Roblox settings or turn off Shift Lock for this field.",
            ),
        }
    }
}

#[derive(Default)]
struct CannonSearch {
    checked: bool,
    approached: bool,
    right_steps: u8,
    left_steps: u8,
    backtracking: bool,
    recheck_after_stop: bool,
    unreadable_frames: u8,
    streak: u8,
}

#[derive(Debug, PartialEq, Eq)]
enum CannonStep {
    CheckAgain,
    Confirmed,
    Approach,
    Stride(u32),
    Unreadable,
    Missing,
}

#[derive(Default)]
struct HiveSearch {
    swept_left: bool,
    right_strides: u8,
    streak: u8,
    blank_grace: u8,
}

#[derive(Debug, PartialEq, Eq)]
enum HiveSearchStep {
    CheckAgain,
    Confirmed,
    SweepLeft,
    StrideRight,
    Missing,
}

impl HiveSearch {
    fn invalidate(&mut self) {
        self.streak = 0;
        self.blank_grace = 0;
    }

    fn braked(&mut self) {
        // The moving template can stop the walk, not count as ownership.
        self.streak = 0;
        self.blank_grace = 1;
    }

    fn observe(&mut self, scene: &vision::SceneObservation) -> HiveSearchStep {
        if owned_hive_prompt_is_visible(scene) {
            self.streak += 1;
            self.blank_grace = 1;
            return if self.streak >= 2 {
                HiveSearchStep::Confirmed
            } else {
                HiveSearchStep::CheckAgain
            };
        }
        if !scene_is_alive(scene) {
            self.invalidate();
            return HiveSearchStep::CheckAgain;
        }
        if !hive_area_prompt(scene) && scene.cannon.is_none() && self.blank_grace != 0 {
            // A single readable miss can separate the two stationary reads.
            self.blank_grace -= 1;
            return HiveSearchStep::CheckAgain;
        }
        self.invalidate();
        if !self.swept_left {
            self.swept_left = true;
            HiveSearchStep::SweepLeft
        } else if self.right_strides < HIVE_RETURN_RIGHT_STRIDES {
            self.right_strides += 1;
            HiveSearchStep::StrideRight
        } else {
            HiveSearchStep::Missing
        }
    }
}

impl CannonSearch {
    fn interrupted_on_prompt(&mut self) {
        // The frame was taken before movement was released. It can stop the
        // batch, but can't count toward the stationary confirmation.
        self.streak = 0;
        self.recheck_after_stop = true;
        self.approached = true;
        self.backtracking = true;
    }

    fn observe(&mut self, matched: bool, brake_cue: bool) -> CannonStep {
        let recheck = std::mem::take(&mut self.recheck_after_stop);
        if matched {
            self.unreadable_frames = 0;
            self.streak += 1;
            return if self.streak >= 2 {
                CannonStep::Confirmed
            } else {
                CannonStep::CheckAgain
            };
        }
        let lost_prompt = std::mem::take(&mut self.streak) > 0;
        if brake_cue {
            // Don't step through a still-visible prompt because OCR missed it.
            // Another interaction can look like the cannon; never infer E.
            self.unreadable_frames += 1;
            return if self.unreadable_frames >= CANNON_UNREADABLE_FRAMES {
                CannonStep::Unreadable
            } else {
                CannonStep::CheckAgain
            };
        }
        self.unreadable_frames = 0;
        if recheck {
            // Allow the HUD to repaint after a native stop before stepping.
            return CannonStep::CheckAgain;
        }
        if !self.approached {
            self.approached = true;
            return CannonStep::Approach;
        }
        if !lost_prompt && !self.backtracking && self.right_steps < CANNON_RIGHT_STEPS {
            self.right_steps += 1;
            return CannonStep::Stride(7);
        }
        self.backtracking = true;
        // Retrace the search and allow the source's small leftward correction
        // even when there was no hit at all on the outward sweep.
        if self.left_steps < self.right_steps + CANNON_LEFT_MARGIN_STEPS {
            self.left_steps += 1;
            CannonStep::Stride(4)
        } else {
            CannonStep::Missing
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum ResetOrigin {
    Spawn,
    OwnedHive,
}

#[derive(Clone, Copy, Default)]
enum ResetHealth {
    #[default]
    Unseen,
    Candidate(vision::Detection),
    Confirmed,
}
impl ResetHealth {
    fn observe(self, hit: Option<vision::Detection>) -> Self {
        match (self, hit) {
            (Self::Confirmed, _) => Self::Confirmed,
            (Self::Candidate(previous), Some(hit))
                if previous.width == hit.width
                    && previous.height == hit.height
                    && previous.x.abs_diff(hit.x) <= 2
                    && previous.y.abs_diff(hit.y) <= 2 =>
            {
                Self::Confirmed
            }
            (_, Some(hit)) => Self::Candidate(hit),
            (_, None) => Self::Unseen,
        }
    }
}
struct CollectionAttempt {
    job: Collection,
    input_sent: bool,
    verified_attempt: bool,
}
impl CollectionAttempt {
    fn is_current(&self, saved: ScheduleView<'_>, now: i64) -> bool {
        saved.profile().ok().flatten().is_some_and(|profile| {
            profile.automatic_navigation && collection_tasks::still_due(&profile, &self.job, now)
        })
    }
}
struct Runner {
    effect: NavEffect,
    operations: VecDeque<Operation>,
    batch_running: bool,
    // Set only for Gather playback, not for the separate setup Shift tap.
    shift_lock_gather_playing: bool,
    expects_movement: bool,
    frame_floor_ns: u64,
    movement_by_action: Vec<bool>,
    hive_search_moving: bool,
    // Native cursor at which this batch starts watching for a brake. The
    // initial ramp departure and jump must complete even if a HUD is visible.
    cannon_watch_from: Option<u32>,
    confirmed_cannon: Option<CannonSearch>,
    route_interaction_window: Option<std::ops::RangeInclusive<u32>>,
    collection: Option<CollectionAttempt>,
    planter: Option<planter_tasks::Attempt>,
}

enum CannonLaunch {
    NotRequired,
    Verified,
    Recheck(CannonSearch),
}

impl Runner {
    fn is_after_batch(&self, timestamp_ns: u64) -> bool {
        !self.batch_running && timestamp_ns > self.frame_floor_ns
    }

    fn finish_batch_at(&mut self, timestamp_ns: u64) {
        self.batch_running = false;
        self.shift_lock_gather_playing = false;
        self.expects_movement = false;
        self.hive_search_moving = false;
        self.cannon_watch_from = None;
        self.frame_floor_ns = timestamp_ns;
    }

    fn take_checkpoint_frame(&mut self, timestamp_ns: u64, captured_at: Option<Instant>) -> bool {
        if !self.is_after_batch(timestamp_ns)
            || captured_at.is_none_or(|time| time.elapsed() > NAV_FRAME_MAX_AGE)
        {
            return false;
        }
        self.frame_floor_ns = timestamp_ns;
        true
    }

    fn take_ready_checkpoint(
        &mut self,
        timestamp_ns: u64,
        captured_at: Option<Instant>,
        alive: bool,
        cannon_brake: bool,
    ) -> bool {
        if !self.is_after_batch(timestamp_ns) {
            return false;
        }
        // Reset-health and anchor checks inspect their own evidence. A cannon
        // cue on a low-texture frame may park the search, never fire it.
        let can_read = alive
            || matches!(
                self.operations.front(),
                Some(Operation::Respawn { .. } | Operation::ResetAnchor { .. })
            )
            || (cannon_brake && self.at_cannon_checkpoint());
        if !self.take_checkpoint_frame(timestamp_ns, captured_at) || !can_read {
            self.invalidate_pending_confirmations(false);
            return false;
        }
        true
    }

    fn at_cannon_checkpoint(&self) -> bool {
        !self.batch_running
            && (self.confirmed_cannon.is_some()
                || matches!(self.operations.front(), Some(Operation::Cannon { .. })))
    }

    fn watching_cannon_motion(&self) -> bool {
        self.batch_running && self.cannon_watch_from.is_some()
    }

    fn can_brake_cannon(&self, status: &Status, purpose: CapturePurpose) -> bool {
        self.batch_running
            && status.state == purpose.playback_state()
            && self
                .cannon_watch_from
                .is_some_and(|first| status.index >= first)
    }

    fn stop_cannon_search(
        &mut self,
        timestamp_ns: u64,
        status_before_capture: &Status,
        purpose: CapturePurpose,
        stop: impl FnOnce() -> Result<()>,
    ) -> Result<bool> {
        if !self.can_brake_cannon(status_before_capture, purpose)
            || timestamp_ns <= self.frame_floor_ns
        {
            return Ok(false);
        }
        let Some(Operation::Cannon { search }) = self.operations.front_mut() else {
            return Ok(false);
        };
        stop()?;
        self.batch_running = false;
        self.expects_movement = false;
        self.cannon_watch_from = None;
        self.frame_floor_ns = timestamp_ns;
        search.interrupted_on_prompt();
        Ok(true)
    }

    fn invalidate_cannon_confirmation(&mut self) {
        if let Some(search) = self.confirmed_cannon.take() {
            self.operations.push_front(Operation::Cannon { search });
        }
        if let Some(Operation::Cannon { search }) = self.operations.front_mut() {
            search.recheck_after_stop |= std::mem::take(&mut search.streak) != 0;
            search.unreadable_frames = 0;
        }
    }

    fn stop_hive_search(
        &mut self,
        timestamp_ns: u64,
        stop: impl FnOnce() -> Result<()>,
    ) -> Result<bool> {
        if !self.batch_running || !self.hive_search_moving || timestamp_ns <= self.frame_floor_ns {
            return Ok(false);
        }
        let Some(Operation::FindHive(search)) = self.operations.front_mut() else {
            return Err(invalid("Missing the owned-hive return checkpoint"));
        };
        stop()?;
        search.braked();
        self.finish_batch_at(timestamp_ns);
        Ok(true)
    }

    fn invalidate_pending_confirmations(&mut self, paused: bool) {
        self.invalidate_cannon_confirmation();
        for operation in &mut self.operations {
            match operation {
                Operation::Respawn { health, .. } if paused => *health = ResetHealth::Unseen,
                Operation::ResetAnchor { previous } => *previous = None,
                Operation::FindHive(search) => search.invalidate(),
                Operation::DiscoverSlot { missed_streak, .. } => *missed_streak = 0,
                Operation::CollectionPrompt { checks, streak }
                | Operation::CollectionVerify { checks, streak }
                | Operation::PlanterCheck { checks, streak, .. } => {
                    if paused {
                        *checks = 0;
                    }
                    *streak = 0;
                }
                _ => {}
            }
        }
    }

    fn authorize_cannon_launch(
        &mut self,
        scene: Option<&vision::SceneObservation>,
    ) -> Result<CannonLaunch> {
        let Some(mut search) = self.confirmed_cannon.take() else {
            return Ok(CannonLaunch::NotRequired);
        };
        if scene.is_some_and(|scene| scene.cannon.is_some()) {
            return Ok(CannonLaunch::Verified);
        }
        if scene.is_some_and(|scene| scene.cannon_brake) {
            // The prompt still looks present, but the last check did not read
            // its label. Stay parked and start a new confirmation pair.
            search.streak = 0;
            search.unreadable_frames = 1;
            return Ok(CannonLaunch::Recheck(search));
        }
        Err(invalid(
            "The Red Cannon prompt disappeared before firing; E was not pressed",
        ))
    }

    fn matches_planter_frame(
        &self,
        scene: &vision::SceneObservation,
        frame: &vision::CapturedFrame,
    ) -> bool {
        self.is_after_batch(frame.timestamp_ns)
            && matches!(self.operations.front(), Some(Operation::PlanterCheck { stage, .. })
                if self.planter.as_ref().is_some_and(|attempt| attempt.matches(*stage, scene, frame)))
    }

    fn waiting_for_respawn(&self, timestamp_ns: u64) -> bool {
        self.effect.kind == NavEffectKind::Reset
            && !self.batch_running
            && timestamp_ns > self.frame_floor_ns
            && matches!(self.operations.front(), Some(Operation::Respawn { .. }))
    }

    fn at_hive_checkpoint(&self) -> bool {
        !self.batch_running
            && match self.operations.front() {
                Some(
                    Operation::ClaimPress
                    | Operation::Convert
                    | Operation::ResetAnchor { .. }
                    | Operation::DiscoverSlot { .. }
                    | Operation::FindHive(_),
                ) => true,
                None => self.effect.kind == NavEffectKind::Reset,
                _ => false,
            }
    }

    fn pause_interaction(
        &mut self,
        batch_completed: bool,
        stop: impl FnOnce() -> Result<()>,
    ) -> Result<bool> {
        let unverified_detour = self
            .planter
            .as_ref()
            .is_some_and(|attempt| attempt.input_sent() && !attempt.confirmed())
            || self
                .collection
                .as_ref()
                .is_some_and(|attempt| attempt.input_sent && !attempt.verified_attempt);
        let hive_interaction = matches!(
            self.effect.kind,
            NavEffectKind::ClaimPress | NavEffectKind::Convert
        );
        let shift_tap = self
            .operations
            .front()
            .and_then(Operation::shift_lock_check)
            .is_some_and(ShiftLockCheck::after_tap);
        let stop_native = self.batch_running
            && !batch_completed
            && (unverified_detour || hive_interaction || shift_tap);
        // Native Pause restores held keys on Resume. Never replay a Shift tap
        // or a submitted interaction against an older HUD.
        if stop_native {
            stop()?;
            self.finish_batch_at(self.frame_floor_ns);
        }
        if unverified_detour {
            // Released playback alone does not settle the visit. Frames seen
            // after Pause cannot finish verification of the interrupted visit.
            if let Some(attempt) = self.planter.as_mut() {
                attempt.interrupt();
            }
            self.operations.retain(|operation| {
                !matches!(
                    operation,
                    Operation::CollectionVerify { .. }
                        | Operation::PlanterCheck {
                            stage: planter_tasks::Check::Result,
                            ..
                        }
                )
            });
        }
        Ok(stop_native)
    }

    fn paused_during_route_interaction(&self, status: &Status) -> bool {
        self.batch_running
            && status.state == 2
            && self
                .route_interaction_window
                .as_ref()
                .is_some_and(|window| window.contains(&status.index))
    }
}

/// Per-pad counts only; never keep or report screenshots or OCR strings.
#[derive(Default)]
struct HiveReads {
    no_prompt: u8,
    generic_e: u8,
    partial: u8,
    occupied: u8,
    owned: u8,
    claim: u8,
    conflict: u8,
    unreadable: u8,
}

impl HiveReads {
    fn record(&mut self, scene: &vision::SceneObservation, alive: bool) {
        let claim = scene.hive_claim.is_some();
        let owned = scene.make_honey.is_some() || scene.collect_pollen.is_some();
        let occupied = scene.occupied_hive.is_some();
        let count = if !alive {
            &mut self.unreadable
        } else if (u8::from(claim) + u8::from(owned) + u8::from(occupied) > 1)
            || ((claim || owned || occupied) && scene.cannon.is_some())
        {
            &mut self.conflict
        } else if claim {
            &mut self.claim
        } else if owned {
            &mut self.owned
        } else if occupied {
            &mut self.occupied
        } else if scene.hive_glyph_hint {
            &mut self.partial
        } else if scene.press_e.is_some() {
            &mut self.generic_e
        } else {
            &mut self.no_prompt
        };
        *count = count.saturating_add(1);
    }

    fn summary(&self) -> Option<String> {
        let readings: Vec<_> = [
            ("no hive prompt", self.no_prompt),
            ("generic E only", self.generic_e),
            ("partial glyph only", self.partial),
            ("occupied", self.occupied),
            ("owned", self.owned),
            ("Claim Hive", self.claim),
            ("conflicting prompts", self.conflict),
            ("unreadable", self.unreadable),
        ]
        .into_iter()
        .filter(|(_, count)| *count != 0)
        .map(|(name, count)| format!("{name}: {count}"))
        .collect();
        (!readings.is_empty()).then(|| readings.join(", "))
    }
}
pub(super) struct AutonomousRun {
    pub(super) controller: NavController,
    profile: BssProfile,
    options: NavigationSettings,
    calibration: MovementCalibration,
    buff_tracker: BuffTracker,
    movement_buffs: Option<MovementBuffs>,
    started: Instant,
    runner: Option<Runner>,
    next_effect: Option<NavEffect>,
    last_progress: Option<(Instant, ProgressSignature)>,
    last_scene: Option<vision::SceneObservation>,
    last_frame_ns: u64,
    last_capture: Option<Instant>,
    previous_candidate: Option<u8>,
    hive_reads: HiveReads,
    known_hive_slot: Option<u8>,
    slot_verified: bool,
    spawn_anchor_confirmed: bool,
    reset_anchor_confirmed: bool,
    dimensions: (u32, u32),
    detour_serviced: bool,
    collection_retry_after: HashMap<String, collection_tasks::Retry>,
    planter_retry_after: HashMap<String, planter_tasks::Retry>,
    interaction_prompt: bool,
    planter_match: bool,
    hotbar: hotbar::Clock,
    active_hotbar: Option<hotbar::Visit>,
}
fn invalid(message: impl Into<String>) -> AppError {
    AppError::InvalidInput(message.into())
}
fn navigation_stopped(controller: &NavController, reason: StopReason) -> AppError {
    invalid(
        controller
            .stop_detail()
            .or_else(|| {
                if reason == StopReason::RetryExhausted {
                    controller.recovery_detail()
                } else {
                    None
                }
            })
            .map(str::to_owned)
            .unwrap_or_else(|| format!("Automatic travel stopped: {reason:?}")),
    )
}
fn native_navigation_error(status: &Status, batch_running: bool) -> Option<AppError> {
    match status.state {
        6 => {
            let reason = message(&status.message);
            Some(invalid(if reason.trim().is_empty() {
                "Native movement failed. Start the macro again.".into()
            } else {
                reason
            }))
        }
        4 if batch_running => Some(invalid(
            "Native movement stopped before navigation completed. Start the macro again.",
        )),
        3 if batch_running && (status.keys != 0 || status.buttons != 0) => Some(invalid(
            "Native movement completed without releasing all input. Start the macro again.",
        )),
        _ => None,
    }
}

#[derive(Clone, Copy)]
enum CapturePurpose {
    Observe(u64),
    Resume,
}

impl CapturePurpose {
    fn playback_state(self) -> u32 {
        match self {
            Self::Observe(_) => 1,
            Self::Resume => 2,
        }
    }
}

fn native_input_active(status: &Status) -> bool {
    status.state == 1 || status.keys != 0 || status.buttons != 0
}

fn retryable_capture_error(error: &AppError) -> bool {
    // The native capture ABI reports errors as text. Only retry unavailable
    // images, not permission, wrong-window, resized-image, or backend errors.
    matches!(error, AppError::InvalidInput(detail) if matches!(detail.as_str(),
        "The capture frame is stale. No image decision was made."
            | "Window capture timed out. No cached frame was returned."
            | "ScreenCaptureKit did not return a fresh window frame."
            | "Window capture returned no image."
    ))
}

fn resume_view_unavailable(detail: &str) -> AppError {
    AppError::Conflict(format!("Macro remains paused. {detail}"))
}

fn tap(key: u32) -> Vec<Action> {
    vec![
        Action {
            kind: "keyDown".into(),
            key,
            ..Action::default()
        },
        Action {
            duration_ms: 60,
            ..Action::default()
        },
        Action {
            kind: "keyUp".into(),
            key,
            ..Action::default()
        },
        Action {
            duration_ms: 150,
            ..Action::default()
        },
    ]
}
fn camera_taps(key: u32, count: u8) -> Vec<Action> {
    (0..count)
        .flat_map(|_| {
            [
                Action {
                    kind: "keyDown".into(),
                    key,
                    ..Action::default()
                },
                Action {
                    duration_ms: 35,
                    ..Action::default()
                },
                Action {
                    kind: "keyUp".into(),
                    key,
                    ..Action::default()
                },
                Action {
                    duration_ms: 45,
                    ..Action::default()
                },
            ]
        })
        .collect()
}
fn camera_settle(mut actions: Vec<Action>) -> Vec<Action> {
    actions.push(Action {
        duration_ms: 150,
        ..Action::default()
    });
    actions
}
fn reset_menu_actions() -> Vec<Action> {
    let mut actions = tap(41);
    // Let each Roblox menu finish opening before the next shortcut.
    actions.push(Action {
        duration_ms: 350,
        ..Action::default()
    });
    actions.extend(tap(21));
    actions.push(Action {
        duration_ms: 350,
        ..Action::default()
    });
    actions.extend(tap(40));
    actions
}
fn scene_is_alive(scene: &vision::SceneObservation) -> bool {
    scene.world_visible || hive_area_prompt(scene) || scene.cannon.is_some()
}
fn hive_area_prompt(scene: &vision::SceneObservation) -> bool {
    scene.hive_claim.is_some()
        || scene.make_honey.is_some()
        || scene.collect_pollen.is_some()
        || scene.occupied_hive.is_some()
}
fn reset_scene_is_alive(scene: &vision::SceneObservation, confirmed_spawn: bool) -> bool {
    scene_is_alive(scene) || (confirmed_spawn && scene.spawn_alignment.is_some())
}
fn claim_scene_is_alive(scene: &vision::SceneObservation, reset_confirmed: bool) -> bool {
    scene_is_alive(scene)
        || (reset_confirmed && (scene.press_e.is_some() || scene.hive_alignment.is_some()))
}

fn sample_motion(
    previous: &mut Option<(Instant, ProgressSignature)>,
    scene: &vision::SceneObservation,
    received_at: Instant,
    watch_cannon: bool,
) -> Option<f64> {
    if !scene.world_visible {
        // A loading screen or a HUD-only image is not a motion sample. The
        // first live frame back must also start a new comparison.
        *previous = None;
        return None;
    }
    if watch_cannon
        && previous
            .as_ref()
            .is_some_and(|(last, _)| received_at.duration_since(*last) < Duration::from_millis(200))
    {
        // Faster brake polling must not shrink the displacement window.
        return None;
    }
    previous
        .replace((received_at, scene.progress_signature.clone()))
        .and_then(|(_, previous)| scene.progress_signature.difference(&previous))
        .map(f64::from)
}

fn claim_prompt_is_available(scene: &vision::SceneObservation) -> bool {
    scene.hive_claim.is_some()
        && scene.occupied_hive.is_none()
        && scene.make_honey.is_none()
        && scene.collect_pollen.is_none()
        && scene.cannon.is_none()
}
fn owned_hive_prompt_is_visible(scene: &vision::SceneObservation) -> bool {
    (scene.make_honey.is_some() != scene.collect_pollen.is_some())
        && scene.hive_claim.is_none()
        && scene.occupied_hive.is_none()
        && scene.cannon.is_none()
}

#[derive(Debug, PartialEq, Eq)]
enum ConversionPrompt {
    MakeHoney,
    AlreadyEmpty,
    Wait,
}

fn conversion_prompt(scene: &vision::SceneObservation) -> ConversionPrompt {
    if !owned_hive_prompt_is_visible(scene) {
        ConversionPrompt::Wait
    } else if scene.make_honey.is_some() {
        ConversionPrompt::MakeHoney
    } else {
        ConversionPrompt::AlreadyEmpty
    }
}
fn reset_origin(scene: &vision::SceneObservation, owned_only: bool) -> Option<ResetOrigin> {
    if owned_hive_prompt_is_visible(scene) {
        Some(ResetOrigin::OwnedHive)
    } else if !owned_only
        && scene.make_honey.is_none()
        && scene.collect_pollen.is_none()
        && (scene.world_visible
            || scene.spawn_alignment.is_some()
            || scene.hive_claim.is_some()
            || scene.occupied_hive.is_some())
    {
        Some(ResetOrigin::Spawn)
    } else {
        None
    }
}
fn collection_prompt_is_available(scene: &vision::SceneObservation) -> bool {
    scene.world_visible
        && !hive_area_prompt(scene)
        && !scene.hive_glyph_hint
        && scene.cannon.is_none()
}

fn matches_collection_endpoint(
    frame: &vision::CapturedFrame,
    scene: &vision::SceneObservation,
) -> Result<bool> {
    if !collection_prompt_is_available(scene) {
        return Ok(false);
    }
    let interaction =
        macro_collection_vision::detect(frame).map_err(|error| invalid(error.to_string()))?;
    if interaction.budget_exhausted {
        return Err(invalid(
            "The collection image exceeded its recognition budget.",
        ));
    }
    if interaction.prompt.is_none() {
        return Ok(false);
    }
    // The usual scene scan only knows the old cannon glyph. The same E
    // keycap can accompany the full macOS cannon banner, so read that label
    // as a veto before accepting the generic collection prompt. Its geometry
    // alone is shared by other interactions and is not a veto.
    #[cfg(target_os = "macos")]
    if vision::detect_cannon_hud(frame)
        .map_err(|error| invalid(error.to_string()))?
        .cannon
        .is_some()
    {
        return Ok(false);
    }
    Ok(true)
}

fn hive_interaction_actions(settle_ms: u32) -> Vec<Action> {
    // Keep Natro's 100 ms hold. A claim can start reading ownership as soon
    // as E is released; only conversion keeps its authored settle wait.
    let mut actions = vec![
        Action {
            kind: "keyDown".into(),
            key: 8,
            ..Action::default()
        },
        Action {
            duration_ms: 100,
            ..Action::default()
        },
        Action {
            kind: "keyUp".into(),
            key: 8,
            ..Action::default()
        },
    ];
    if settle_ms > 0 {
        actions.push(Action {
            duration_ms: settle_ms,
            ..Action::default()
        });
    }
    actions
}
fn may_probe_reset(
    health: ResetHealth,
    scene: &vision::SceneObservation,
    now_ms: u64,
    probe_after_ms: u64,
) -> bool {
    // This only schedules camera/anchor checks for the reset we've already
    // sent. A match is not death, and its disappearance alone is not respawn.
    (scene.reset_health.is_none()
        && scene_is_alive(scene)
        && (matches!(health, ResetHealth::Confirmed) || now_ms >= probe_after_ms))
        // After the grace period, a real hive interaction can outweigh an
        // unrelated persistent gray HUD match. Anchor confirmation is separate.
        || (now_ms >= probe_after_ms && hive_area_prompt(scene))
}
fn reset_camera_actions() -> Vec<Action> {
    // Normalize zoom (in 5, out 3) while keeping yaw = 0 facing the hive wall.
    // Never spin horizontally or invert camera away from the hive.
    let mut actions = camera_taps(12, 5);
    actions.extend(camera_taps(18, 3));
    camera_settle(actions)
}
fn wait_actions(mut duration_ms: u32) -> Vec<Action> {
    let mut actions = Vec::new();
    while duration_ms > 0 {
        let chunk = duration_ms.min(routes::MAX_WAIT_CHUNK_MS);
        actions.push(Action {
            duration_ms: chunk,
            ..Action::default()
        });
        duration_ms -= chunk;
    }
    actions
}
fn source_movement(actions: &[Action]) -> bool {
    actions
        .iter()
        .any(|a| a.kind == "keyDown" && matches!(a.key, 4 | 7 | 22 | 26))
}
fn navigation_calibration(
    base: MovementCalibration,
    buffs: Option<MovementBuffs>,
) -> Result<MovementCalibration> {
    let speed = match buffs {
        Some(buffs) => buffs
            .effective_speed(base.speed_studs_per_second)
            .ok_or_else(|| invalid("The observed movement speed is invalid"))?,
        None => base.speed_studs_per_second,
    };
    let calibration = MovementCalibration {
        speed_studs_per_second: speed,
        ..base
    };
    calibration.validate_effective().map_err(|_| {
        invalid("The observed movement speed exceeds the supported calibrated range")
    })?;
    Ok(calibration)
}
fn conversion_timeout_ms(seconds: u32) -> u64 {
    u64::from(if seconds == 0 { 120 } else { seconds }) * 1000
}
fn field_travel_deadline(
    kind: RouteKind,
    field: &str,
    mut context: RouteContext,
    calibration: &MovementCalibration,
) -> Result<u64> {
    let mut longest = 0;
    for slot in 1..=6 {
        context.hive_slot = slot;
        let operations = lower_steps(
            routes::compile_route(kind, field, context)?,
            context,
            calibration,
        )?;
        let duration: u64 = operations
            .iter()
            .map(|operation| match operation {
                Operation::Batch(actions, _) => actions
                    .iter()
                    .map(|action| u64::from(action.duration_ms) + u64::from(action.delay_ms))
                    .sum(),
                Operation::Cannon { .. } => 40_000,
                _ => 0,
            })
            .sum();
        longest = longest.max(duration);
    }
    // Include camera normalization/prompt reacquisition and timing variation.
    let deadline = (longest.saturating_mul(5) / 4)
        .saturating_add(45_000)
        .max(120_000);
    if deadline > 600_000 {
        return Err(invalid(format!(
            "The {field} path exceeds the supported travel time at this move speed. Check the unbuffed speed in Game settings."
        )));
    }
    Ok(deadline)
}
fn claim_move_deadline(context: RouteContext, calibration: &MovementCalibration) -> Result<u64> {
    let mut plans = Vec::new();
    for slot in 1..=6 {
        plans.push(routes::spawn_to_hive_steps(slot)?);
        for previous in 1..=6 {
            if previous != slot {
                plans.push(slot_transition(previous, slot)?);
            }
        }
    }
    let mut longest = 0u64;
    for steps in plans {
        let mut duration = 0u64;
        for operation in lower_steps(steps, context, calibration)? {
            if let Operation::Batch(actions, _) = operation {
                duration = duration.saturating_add(
                    actions
                        .iter()
                        .map(|action| u64::from(action.duration_ms) + u64::from(action.delay_ms))
                        .sum(),
                );
            }
        }
        longest = longest.max(duration);
    }
    let deadline = longest.saturating_mul(5) / 4 + 15_000;
    if deadline > 600_000 {
        return Err(invalid(
            "The hive approach exceeds the supported calibrated travel time",
        ));
    }
    Ok(deadline.max(20_000))
}
fn validate_collection_travel(
    target: &str,
    mut context: RouteContext,
    calibration: &MovementCalibration,
) -> Result<u64> {
    let mut longest = 0u64;
    for slot in 1..=6 {
        context.hive_slot = slot;
        let operations = lower_steps(
            routes::compile_route(RouteKind::Collect, target, context)?,
            context,
            calibration,
        )?;
        let duration: u64 = operations
            .iter()
            .map(|operation| match operation {
                Operation::Batch(actions, _) => actions
                    .iter()
                    .map(|action| u64::from(action.duration_ms) + u64::from(action.delay_ms))
                    .sum(),
                Operation::Cannon { .. } => 40_000,
                _ => 0,
            })
            .sum();
        longest = longest.max(duration);
    }
    // Match field_travel_deadline headroom for longer built-in paths (e.g. lidart).
    let deadline = (longest.saturating_mul(5) / 4)
        .saturating_add(45_000)
        .max(120_000);
    if deadline > 600_000 {
        return Err(invalid(format!(
            "The {target} collection route exceeds the travel deadline at this move speed. Disable it or enter the correct unbuffed speed in Game settings."
        )));
    }
    Ok(deadline)
}
fn hive_search_actions() -> Vec<Action> {
    // Pinned nm_findHiveSlot holds Left for at most 15 seconds, interrupting
    // on the owned prompt. It does not cap the sweep at twenty short walks.
    vec![
        Action {
            kind: "keyDown".into(),
            key: 4,
            ..Action::default()
        },
        Action {
            duration_ms: 15_000,
            ..Action::default()
        },
        Action {
            kind: "keyUp".into(),
            key: 4,
            ..Action::default()
        },
    ]
}
fn cannon_approach_actions(
    context: RouteContext,
    calibration: &MovementCalibration,
) -> Result<Vec<Action>> {
    // Keep the source's 100 ms jump and contiguous two-tile and diagonal
    // approach. The search after this entry is deliberately stop-and-check.
    let steps = vec![
        RouteStep::Down { key: 44 },
        RouteStep::Down { key: 7 },
        RouteStep::Wait { duration_ms: 100 },
        RouteStep::Up { key: 44 },
        RouteStep::Walk {
            tiles: 2.0,
            keys: vec![7],
        },
        RouteStep::Walk {
            tiles: 1.5,
            keys: vec![26, 7],
        },
        RouteStep::Wait {
            duration_ms: CANNON_SETTLE_MS,
        },
    ];
    let mut operations = lower_steps(steps, context, calibration)?;
    match (operations.pop_front(), operations.is_empty()) {
        (Some(Operation::Batch(actions, _)), true) => Ok(actions),
        _ => Err(invalid(
            "The cannon approach is not a continuous balanced section",
        )),
    }
}
fn cannon_stride_actions(key: u32, calibration: &MovementCalibration) -> Result<Vec<Action>> {
    let mut actions = routes::step_actions(
        &RouteStep::Walk {
            tiles: CANNON_STRIDE_TILES,
            keys: vec![key],
        },
        calibration,
    )?;
    // A sample taken after release also gets a short HUD/character settle,
    // even when the configured key delay is zero.
    actions.extend(wait_actions(CANNON_SETTLE_MS));
    Ok(actions)
}

fn cannon_watch_cursor(actions: &[Action], ramp: bool) -> Result<u32> {
    // The worker publishes its cursor *before* applying the action. On the
    // ramp, wait until W has been released. In the entry section, the first
    // W down follows the protected jump and contiguous two-tile D hold.
    let kind = if ramp { "keyUp" } else { "keyDown" };
    let index = actions
        .iter()
        .position(|action| action.key == 26 && action.kind == kind)
        .ok_or_else(|| invalid("The cannon approach is missing its protected entry leg"))?;
    Ok(index as u32 + u32::from(ramp))
}
fn selected_route_context(
    options: NavigationSettings,
    hive_slot: Option<u8>,
    kind: RouteKind,
    field: &str,
) -> RouteContext {
    let pine = field.eq_ignore_ascii_case("pine tree") || field.eq_ignore_ascii_case("pinetree");
    RouteContext {
        hive_slot: hive_slot.unwrap_or(options.preferred_hive_slot),
        hive_bees: options.bee_count,
        move_method: if kind == RouteKind::Return && pine && !options.fast_pine_return {
            MoveMethod::Walk
        } else {
            options.move_method
        },
    }
}
fn pause_with_cleanup(state: u32, mut control: impl FnMut(u32) -> Result<()>) -> Result<()> {
    if state == 1
        && let Err(error) = control(1)
    {
        // Pause can already have changed native state before release fails.
        // The caller withdraws the run; retry full input cleanup as well.
        let _ = control(3);
        return Err(error);
    }
    Ok(())
}
fn resume_with_cleanup(
    state: u32,
    batch_running: bool,
    mut control: impl FnMut(u32) -> Result<()>,
) -> Result<()> {
    if state != 2 {
        return Ok(());
    }
    // A resume observation may have stopped a cannon/hive search at its
    // prompt. Never resume that superseded native batch from stale status.
    if !batch_running {
        return control(3);
    }
    if let Err(error) = control(2) {
        let _ = control(3);
        return Err(error);
    }
    Ok(())
}
/// Defer timing until each authored section starts. Only explicit source
/// checkpoints split sections; released keys alone never split jump sequences.
fn route_sections(steps: Vec<RouteStep>, context: RouteContext) -> Result<VecDeque<Operation>> {
    let mut operations = VecDeque::new();
    let mut section = Vec::new();
    let mut queue: VecDeque<_> = steps.into();
    while let Some(step) = queue.pop_front() {
        match step {
            RouteStep::GoRamp => {
                for step in routes::ramp_steps(context)?.into_iter().rev() {
                    queue.push_front(step);
                }
            }
            RouteStep::CheckpointCannon => {
                if !section.is_empty() {
                    operations.push_back(Operation::RouteSection(std::mem::take(&mut section)));
                }
                operations.push_back(Operation::Cannon {
                    search: CannonSearch::default(),
                });
            }
            step => section.push(step),
        }
    }
    if !section.is_empty() {
        operations.push_back(Operation::RouteSection(section));
    }
    Ok(operations)
}
fn slot_transition(previous: u8, next: u8) -> Result<Vec<RouteStep>> {
    if !(1..=6).contains(&previous) || !(1..=6).contains(&next) {
        return Err(invalid("Invalid hive pad transition"));
    }
    let difference = i16::from(next) - i16::from(previous);
    if difference == 0 {
        return Ok(Vec::new());
    }
    // Upstream claim fallback searches adjacent pads with this exact spacing.
    Ok(vec![RouteStep::Walk {
        tiles: f64::from(difference.unsigned_abs()) * 9.2,
        keys: vec![if difference > 0 { 4 } else { 7 }],
    }])
}
fn balanced_append(actions: &mut Vec<Action>, held: &mut HashSet<u32>, next: Vec<Action>) {
    for action in next {
        if action.kind == "keyDown" && !held.insert(action.key) {
            continue;
        }
        if action.kind == "keyUp" && !held.remove(&action.key) {
            continue;
        }
        actions.push(action);
    }
}
fn lower_steps(
    steps: Vec<RouteStep>,
    context: RouteContext,
    calibration: &MovementCalibration,
) -> Result<VecDeque<Operation>> {
    let mut operations = VecDeque::new();
    let mut actions = Vec::new();
    let mut held = HashSet::new();
    let mut queue: VecDeque<_> = steps.into();
    while let Some(step) = queue.pop_front() {
        if matches!(step, RouteStep::GoRamp) {
            for step in routes::ramp_steps(context)?.into_iter().rev() {
                queue.push_front(step);
            }
            continue;
        }
        if matches!(step, RouteStep::CheckpointCannon) {
            if !held.is_empty() {
                return Err(invalid("A route checkpoint retains held input"));
            }
            if !actions.is_empty() {
                let moving = source_movement(&actions);
                operations.push_back(Operation::Batch(std::mem::take(&mut actions), moving));
            }
            operations.push_back(Operation::Cannon {
                search: CannonSearch::default(),
            });
            continue;
        }
        balanced_append(
            &mut actions,
            &mut held,
            routes::step_actions(&step, calibration)?,
        );
        // A released key is not a temporal checkpoint: the following authored
        // jump or direction change can depend on immediate continuation.
    }
    if !held.is_empty() {
        return Err(invalid("The route ends with held input"));
    }
    if !actions.is_empty() {
        let moving = actions
            .iter()
            .any(|a| a.kind == "keyDown" && matches!(a.key, 4 | 7 | 22 | 26));
        operations.push_back(Operation::Batch(actions, moving));
    }
    Ok(operations)
}

// A collection path's authored E belongs to its cannon checkpoint, not to the
// endpoint. Some launches have camera taps before E, and some authored returns
// separately use E mid-path. Track the cursor without splitting their timings.
fn route_interaction_window(
    actions: &[Action],
    cannon: bool,
    returning: bool,
) -> Result<Option<std::ops::RangeInclusive<u32>>> {
    let mut interact = actions.iter().enumerate().filter(|(_, action)| {
        action.key == 8 && matches!(action.kind.as_str(), "keyDown" | "keyUp")
    });
    match (interact.next(), interact.next()) {
        (None, None) if !cannon => Ok(None),
        (Some((down, press)), Some((up, release)))
            if (cannon || returning)
                && press.kind == "keyDown"
                && release.kind == "keyUp"
                && interact.next().is_none()
                && (!cannon
                    || actions[..down]
                        .iter()
                        .all(|action| action.kind == "wait" || matches!(action.key, 54 | 55))) =>
        {
            // Resuming even before cannon E would use a pre-pause prompt.
            let first = if cannon { 0 } else { down as u32 };
            Ok(Some(first..=up as u32))
        }
        _ => Err(invalid("Unexpected E input in an authored route section")),
    }
}

fn gather_profile(profile: &BssProfile) -> BssProfile {
    let mut profile = profile.clone();
    profile.field_rotation.clear();
    profile.planters.clear();
    profile.collections.clear();
    profile.route_program_id = None;
    profile.return_program_id = None;
    profile.convert_seconds = 0;
    profile.loops = 1;
    profile
}
fn gather_deadline(program: &Program) -> Result<u64> {
    let duration_ms = program
        .actions
        .iter()
        .map(|action| u64::from(action.delay_ms) + u64::from(action.duration_ms))
        .sum::<u64>();
    // Image actions acquire and match an actual frame. Their work is not part
    // of the scheduled waits; a short repeated pattern can contain many checks.
    let image_checks = program
        .actions
        .iter()
        .filter(|action| matches!(action.kind.as_str(), "ifImage" | "waitImage"))
        .count() as u64;
    let deadline = duration_ms
        .saturating_add(image_checks.saturating_mul(1000))
        .saturating_add(30_000);
    if deadline > 86_400_000 {
        return Err(invalid(
            "The gathering cycle exceeds the navigation time limit",
        ));
    }
    Ok(deadline)
}
fn validate_gather_camera(profile: &BssProfile, program: &Program) -> Result<()> {
    if profile.pattern == "script" && profile.script_start_yaw != 0 {
        return Err(invalid(
            "Automatic travel establishes the field camera. Set the script's starting yaw to 0 or use recorded travel mode.",
        ));
    }
    // Each bit represents a reachable camera bearing in 45-degree steps.
    // Image branches are forward-only; analyze both outcomes, including early
    // backpack cleanup, instead of trusting the straight-line final heading.
    let mut bearings = vec![0u8; program.actions.len() + 1];
    bearings[0] = 1;
    for (index, action) in program.actions.iter().enumerate() {
        let mut next = bearings[index];
        if next == 0 {
            continue;
        }
        match action.kind.as_str() {
            "keyDown" => match action.key {
                54 => next = next.rotate_right(1),
                55 => next = next.rotate_left(1),
                75 | 78..=82 | 225 | 229 => {
                    return Err(invalid(
                        "Automatic walk return needs a stable camera. Remove pitch, arrow-camera or shift-lock inputs, or use recorded travel mode.",
                    ));
                }
                _ => {}
            },
            "scroll" | "mouseDown" if action.kind == "scroll" || action.key != 1 => {
                return Err(invalid(
                    "Automatic walk return cannot restore mouse-camera input. Remove it or use recorded travel mode.",
                ));
            }
            "ifImage" => {
                let target = (index + 1).checked_add(action.skip_count as usize);
                let target = target
                    .and_then(|target| bearings.get_mut(target))
                    .ok_or_else(|| invalid("The gathering camera branch is invalid"))?;
                *target |= next;
            }
            _ => {}
        }
        bearings[index + 1] |= next;
    }
    if bearings.last() != Some(&1) {
        return Err(invalid(
            "The gathering pattern must restore camera yaw on every exit before automatic walk return. Restore yaw to 0 or use recorded travel mode.",
        ));
    }
    Ok(())
}
impl AutonomousRun {
    fn watching_cannon_motion(&self) -> bool {
        !self.controller.is_paused()
            && self
                .runner
                .as_ref()
                .is_some_and(Runner::watching_cannon_motion)
    }

    fn invalidate_pending_confirmations(&mut self) {
        if let Some(runner) = self.runner.as_mut() {
            runner.invalidate_pending_confirmations(true);
        }
    }

    pub(super) fn detour_visit_changed(&self, saved: ScheduleView<'_>) -> bool {
        self.runner.as_ref().is_some_and(|runner| {
            runner
                .planter
                .as_ref()
                .is_some_and(|attempt| !attempt.is_current(saved, self.dimensions))
                || runner.collection.as_ref().is_some_and(|attempt| {
                    !attempt.is_current(saved, chrono::Utc::now().timestamp_millis())
                })
        })
    }

    pub(super) fn retain_collection_retries(&mut self, saved: ScheduleView<'_>) {
        if !self.collection_retry_after.is_empty()
            && let Ok(profile) = saved.profile()
        {
            collection_tasks::retain_current_retries(
                &mut self.collection_retry_after,
                profile
                    .as_ref()
                    .map_or(&[], |profile| profile.collections.as_slice()),
            );
        }
    }

    fn reject_capture(&mut self) {
        self.last_scene = None;
        self.last_capture = None;
        self.last_progress = None;
        self.interaction_prompt = false;
        self.planter_match = false;
        self.movement_buffs = None;
        self.buff_tracker = BuffTracker::new();
        if let Some(runner) = self.runner.as_mut() {
            runner.invalidate_pending_confirmations(false);
        }
    }

    fn scene_is_alive(&self, scene: &vision::SceneObservation) -> bool {
        let phase = self.controller.phase();
        reset_scene_is_alive(
            scene,
            phase == NavPhase::Resetting && self.spawn_anchor_confirmed,
        ) || (phase == NavPhase::ClaimHive
            && claim_scene_is_alive(scene, self.reset_anchor_confirmed))
    }

    fn resume_from_view(
        &mut self,
        frame: FreshWindowFrame,
        now_ms: u64,
        usable: bool,
        shift_lock_confirmed: bool,
    ) -> Result<Option<NavEffect>> {
        if !frame.focused || !frame.visible {
            return Err(resume_view_unavailable(
                "Bring the selected Roblox window to the front and try Resume again.",
            ));
        }
        if now_ms.saturating_sub(frame.observed_at_ms) > NAV_FRAME_MAX_AGE_MS {
            return Err(resume_view_unavailable(
                "The Roblox capture was too old. Wait for a live view and try Resume again.",
            ));
        }
        if !usable {
            return Err(resume_view_unavailable(
                "The Roblox view is still unreadable. Wait until the game is visible and try Resume again.",
            ));
        }
        if !shift_lock_confirmed {
            return Err(resume_view_unavailable(
                "The enabled Shift Lock icon could not be confirmed. Check Shift Lock in Roblox and try Resume again.",
            ));
        }
        Ok(self.controller.tick(NavInput {
            now_ms,
            event: NavEvent::Resume,
        }))
    }

    fn now(&self) -> u64 {
        self.started.elapsed().as_millis().min(u128::from(u64::MAX)) as u64
    }
    fn context(&self) -> RouteContext {
        selected_route_context(
            self.options,
            self.controller.claimed_slot().or(self.known_hive_slot),
            RouteKind::Field,
            "",
        )
    }
    fn return_context(&self, field: &str) -> RouteContext {
        selected_route_context(
            self.options,
            self.controller.claimed_slot().or(self.known_hive_slot),
            RouteKind::Return,
            field,
        )
    }
    fn current_calibration(&self) -> Result<MovementCalibration> {
        navigation_calibration(self.calibration, self.movement_buffs)
    }
    fn selected_profile(&self, field: &str) -> Result<BssProfile> {
        let mut profile = if self.profile.field_rotation.is_empty() {
            self.profile.clone()
        } else {
            self.profile
                .field_rotation
                .get(self.controller.current_field_index())
                .filter(|card| card.field == field)
                .ok_or_else(|| invalid("The current field card changed during navigation"))?
                .profile(&self.profile)
        };
        profile.field_rotation.clear();
        profile.planters.clear();
        profile.collections.clear();
        profile.route_program_id = None;
        profile.return_program_id = None;
        profile.convert_seconds = 0;
        profile.loops = 1;
        profile.movement = Some(navigation_calibration(
            profile.movement.unwrap_or(self.calibration),
            self.movement_buffs,
        )?);
        profile.effective_movement = true;
        Ok(profile)
    }
    fn prepare(
        &mut self,
        effect: NavEffect,
        account_id: &str,
        records: &[Value],
        position: (i32, i32),
    ) -> Result<()> {
        let mut operations = VecDeque::new();
        match &effect.kind {
            NavEffectKind::Reset => {
                self.previous_candidate = None;
                self.hive_reads = HiveReads::default();
                self.spawn_anchor_confirmed = false;
                self.reset_anchor_confirmed = false;
                self.buff_tracker = BuffTracker::new();
                self.movement_buffs = None;
                let keys = reset_menu_actions();
                operations.push_back(Operation::Batch(keys, false));
                operations.push_back(Operation::Respawn {
                    probe_after_ms: self.now().saturating_add(7_000),
                    health: ResetHealth::Unseen,
                });
                operations.push_back(Operation::Batch(reset_camera_actions(), false));
                operations.push_back(Operation::ShiftLock(ShiftLockCheck::Travel { taps: 0 }));
                operations.push_back(Operation::ResetAnchor { previous: None });
            }
            NavEffectKind::ClaimMove { slot } => {
                self.spawn_anchor_confirmed = false;
                self.hive_reads = HiveReads::default();
                let steps = match self.previous_candidate {
                    Some(previous) => slot_transition(previous, *slot)?,
                    None => routes::spawn_to_hive_steps(*slot)?,
                };
                operations.extend(route_sections(steps, self.context())?);
                self.previous_candidate = Some(*slot);
            }
            NavEffectKind::ClaimPress => operations.push_back(Operation::ClaimPress),
            NavEffectKind::ClaimReapproach { slot } => {
                if self.previous_candidate != Some(*slot) {
                    return Err(invalid("The hive changed before the same-pad recheck"));
                }
                operations.extend(route_sections(
                    Vec::from(routes::hive_pad_depth_steps()),
                    self.context(),
                )?);
            }
            NavEffectKind::Convert => operations.push_back(Operation::Convert),
            NavEffectKind::RouteToField { field } => {
                operations.push_back(Operation::ShiftLock(ShiftLockCheck::Travel { taps: 0 }));
                operations.push_back(Operation::Batch(reset_camera_actions(), false));
                operations.extend(route_sections(
                    routes::compile_route(RouteKind::Field, field, self.context())?,
                    self.context(),
                )?);
            }
            NavEffectKind::RouteHome { field } => {
                operations.push_back(Operation::ShiftLock(ShiftLockCheck::Travel { taps: 0 }));
                operations.extend(route_sections(
                    routes::compile_route(RouteKind::Return, field, self.return_context(field))?,
                    self.return_context(field),
                )?);
                operations.push_back(Operation::FindHive(HiveSearch::default()));
            }
            NavEffectKind::Gather { field } => {
                let profile = self.selected_profile(field)?;
                let card = self
                    .profile
                    .field_rotation
                    .get(self.controller.current_field_index());
                let hotbar = self
                    .hotbar
                    .visit(card.map(|card| card.id.as_str()), &profile);
                let (program, _) = profile.plan_cycle(
                    account_id,
                    records,
                    position,
                    None,
                    hotbar
                        .as_ref()
                        .map_or(&[], |visit| visit.remaining_ms.as_slice()),
                )?;
                validate_gather_camera(&profile, &program)?;
                macro_path_integrity::validate_closed(
                    &program,
                    &profile.movement.unwrap_or_default(),
                )?;
                self.controller
                    .set_gather_timeout_ms(gather_deadline(&program)?)
                    .map_err(invalid)?;
                let moving = source_movement(&program.actions);
                operations.push_back(Operation::Gather {
                    actions: program.actions,
                    moving,
                    hotbar,
                    shift_lock: profile.gather_shift_lock.then_some(ShiftLockCheck::Gather {
                        reads_after_tap: None,
                    }),
                });
            }
            NavEffectKind::Observe | NavEffectKind::Stop { .. } => {
                return Err(invalid("Observation is not an input batch"));
            }
        }
        self.runner = Some(Runner {
            effect,
            operations,
            batch_running: false,
            shift_lock_gather_playing: false,
            expects_movement: false,
            frame_floor_ns: self.last_frame_ns,
            movement_by_action: Vec::new(),
            hive_search_moving: false,
            cannon_watch_from: None,
            confirmed_cannon: None,
            route_interaction_window: None,
            collection: None,
            planter: None,
        });
        Ok(())
    }

    fn prepare_collection(&mut self, effect: NavEffect, job: Collection) -> Result<()> {
        let target = job
            .builtin_key()
            .ok_or_else(|| invalid("Choose a built-in collection"))?;
        let context = self.context();
        // A routine may have been enabled since Start. Validate that newly
        // selected route against the current calibration before departing.
        let deadline = validate_collection_travel(target, context, &self.current_calibration()?)?;
        self.controller
            .set_travel_timeout_ms(deadline)
            .map_err(invalid)?;
        let mut operations = VecDeque::from([
            Operation::ShiftLock(ShiftLockCheck::Travel { taps: 0 }),
            Operation::Batch(reset_camera_actions(), false),
        ]);
        operations.extend(route_sections(
            routes::compile_route(RouteKind::Collect, target, context)?,
            context,
        )?);
        operations.push_back(Operation::CollectionPrompt {
            checks: 0,
            streak: 0,
        });
        self.detour_serviced = true;
        self.interaction_prompt = false;
        self.runner = Some(Runner {
            effect,
            operations,
            batch_running: false,
            shift_lock_gather_playing: false,
            expects_movement: false,
            frame_floor_ns: self.last_frame_ns,
            movement_by_action: Vec::new(),
            hive_search_moving: false,
            cannon_watch_from: None,
            confirmed_cannon: None,
            route_interaction_window: None,
            collection: Some(CollectionAttempt {
                job,
                input_sent: false,
                verified_attempt: false,
            }),
            planter: None,
        });
        Ok(())
    }

    fn prepare_planter(
        &mut self,
        effect: NavEffect,
        attempt: planter_tasks::Attempt,
    ) -> Result<()> {
        let field = &attempt.job.field;
        let context = self.context();
        let deadline = field_travel_deadline(
            RouteKind::Field,
            field,
            context,
            &self.current_calibration()?,
        )?;
        self.controller
            .set_travel_timeout_ms(deadline)
            .map_err(invalid)?;
        let mut operations = VecDeque::from([
            Operation::ShiftLock(ShiftLockCheck::Travel { taps: 0 }),
            Operation::Batch(reset_camera_actions(), false),
        ]);
        operations.extend(route_sections(
            routes::compile_route(RouteKind::Field, field, context)?,
            context,
        )?);
        operations.push_back(Operation::PlanterCheck {
            stage: planter_tasks::Check::Ready,
            checks: 0,
            streak: 0,
        });
        self.detour_serviced = true;
        self.planter_match = false;
        self.runner = Some(Runner {
            effect,
            operations,
            batch_running: false,
            shift_lock_gather_playing: false,
            expects_movement: false,
            frame_floor_ns: self.last_frame_ns,
            movement_by_action: Vec::new(),
            hive_search_moving: false,
            cannon_watch_from: None,
            confirmed_cannon: None,
            route_interaction_window: None,
            collection: None,
            planter: Some(attempt),
        });
        Ok(())
    }
}

impl MacroService {
    pub fn watching_cannon_motion(&self) -> bool {
        self.autonomous
            .values()
            .any(AutonomousRun::watching_cannon_motion)
    }

    fn finish_planter_detour(&mut self, session: &Session, run: &mut AutonomousRun) -> Result<()> {
        let id = self.runtimes[&session.id].id;
        self.native()?.control(id, 3)?;
        let runner = run
            .runner
            .take()
            .ok_or_else(|| invalid("The planter trip is unavailable"))?;
        let attempt = runner
            .planter
            .ok_or_else(|| invalid("The planter attempt is unavailable"))?;
        if attempt.confirmed() {
            self.queue_schedule_completion(planter_tasks::completion(
                &attempt.job,
                &session.account_id,
                chrono::Utc::now().timestamp_millis(),
            )?);
            self.log_event(LogLevel::Info, Some(&session.account_id), "Planter result matched",
                "Matched the configured result in two fresh frames. The next visit is queued for saving.");
        } else if attempt.input_sent() {
            // A harvest can open an unexpected dialog. Don't click it or run
            // the reset sequence from an unconfirmed client state.
            return Err(invalid(
                "Planter input was sent, but the result image did not match. The timer is still due. Check Roblox before restarting.",
            ));
        } else {
            let elapsed = run.now();
            planter_tasks::defer(&mut run.planter_retry_after, &attempt.job, elapsed);
            self.log_event(LogLevel::Warn, Some(&session.account_id), "Planter not ready",
                "The ready image did not match or the track setup changed. No planter input was sent; the timer is still due.");
        }
        // Like collection detours, reset and re-confirm the owned hive before
        // departing for the scheduled gather field. No return from a guessed anchor.
        run.next_effect = run.controller.tick(NavInput {
            now_ms: run.now(),
            event: NavEvent::Reanchor {
                run_epoch: run.controller.run_epoch(),
                sequence: runner.effect.sequence,
            },
        });
        Ok(())
    }

    fn finish_collection_detour(
        &mut self,
        session: &Session,
        run: &mut AutonomousRun,
    ) -> Result<()> {
        let id = self.runtimes[&session.id].id;
        self.native()?.control(id, 3)?;
        let mut runner = run
            .runner
            .take()
            .ok_or_else(|| invalid("The collection run is unavailable"))?;
        let attempt = runner
            .collection
            .take()
            .ok_or_else(|| invalid("The collection attempt is unavailable"))?;
        if attempt.verified_attempt {
            let update = super::collection_tasks::completion(
                &attempt.job,
                &session.account_id,
                chrono::Utc::now().timestamp_millis(),
            );
            if let Some(job) = run
                .profile
                .collections
                .iter_mut()
                .find(|job| job.id == attempt.job.id)
            {
                job.next_due_at = update["nextDueAt"].as_i64().unwrap();
            }
            self.queue_schedule_completion(update);
            self.log_event(LogLevel::Info,Some(&session.account_id),"Collection interaction sent",
                "Fresh prompt and post-input frames checked. The next attempt is queued for saving; reward receipt is not verified.");
        } else {
            let elapsed = run.now();
            collection_tasks::defer(&mut run.collection_retry_after, &attempt.job, elapsed);
            self.log_event(LogLevel::Warn,Some(&session.account_id),"Collection unavailable",
                "No confirmed interaction or the routine changed. The timer was not advanced. If still due, the routine can retry after a five-minute backoff.");
        }
        run.next_effect = run.controller.tick(NavInput {
            now_ms: run.now(),
            event: NavEvent::Reanchor {
                run_epoch: run.controller.run_epoch(),
                sequence: runner.effect.sequence,
            },
        });
        Ok(())
    }

    pub(super) fn start_autonomous(
        &mut self,
        session: &Session,
        profile: BssProfile,
        records: &[Value],
    ) -> Result<Value> {
        let settings = macro_account_settings::get(records, &session.account_id)?
            .ok_or_else(|| invalid("Complete game setup first"))?;
        let options = settings
            .navigation
            .filter(|options| options.enabled)
            .ok_or_else(|| invalid("Enable automatic travel in Game settings"))?;
        let id = self.context(session)?;
        if self.native()?.capabilities()?["capture"] != true {
            return Err(invalid("Automatic travel needs screen capture permission"));
        }
        let status = self.native()?.status(id)?;
        let fields: Vec<_> = if profile.field_rotation.is_empty() {
            vec![profile.field.clone()]
        } else {
            profile
                .field_rotation
                .iter()
                .map(|field| field.field.clone())
                .collect()
        };
        let context = selected_route_context(
            options,
            Some(options.preferred_hive_slot),
            RouteKind::Field,
            "",
        );
        let calibration = profile.movement.unwrap_or_default();
        let preferences = macro_preferences::get(records)?;
        let outbound_timeouts_ms = fields
            .iter()
            .map(|field| field_travel_deadline(RouteKind::Field, field, context, &calibration))
            .collect::<Result<Vec<_>>>()?;
        let return_timeouts_ms = fields
            .iter()
            .map(|field| {
                field_travel_deadline(
                    RouteKind::Return,
                    field,
                    selected_route_context(
                        options,
                        Some(options.preferred_hive_slot),
                        RouteKind::Return,
                        field,
                    ),
                    &calibration,
                )
            })
            .collect::<Result<Vec<_>>>()?;
        for job in profile.collections.iter().filter(|job| job.enabled) {
            if let Some(target) = job.builtin_key() {
                validate_collection_travel(target, context, &profile.movement.unwrap_or_default())?;
            }
        }
        for job in profile.planters.iter().filter(|job| job.enabled) {
            planter_tasks::Attempt::prepare(
                job.clone(),
                &session.account_id,
                records,
                (status.width, status.height),
            )?;
            field_travel_deadline(RouteKind::Field, &job.field, context, &calibration)?;
        }
        let gather_profiles: Vec<_> = if profile.field_rotation.is_empty() {
            vec![gather_profile(&profile)]
        } else {
            profile
                .field_rotation
                .iter()
                .map(|card| gather_profile(&card.profile(&profile)))
                .collect()
        };
        let mut gather_timeout_ms = 0;
        for gather in gather_profiles {
            let program = gather.cycle(
                &session.account_id,
                records,
                ((status.width / 2) as i32, (status.height / 2) as i32),
            )?;
            validate_gather_camera(&gather, &program)?;
            macro_path_integrity::validate_closed(&program, &gather.movement.unwrap_or_default())?;
            gather_timeout_ms = gather_timeout_ms.max(gather_deadline(&program)?);
        }
        let config = NavConfig {
            outbound_timeouts_ms,
            return_timeouts_ms,
            expected_window_id: status.target.window,
            fields,
            preferred_hive_slot: options.preferred_hive_slot,
            claim_first_available: options.claim_method == ClaimMethod::FirstAvailable,
            claim_move_timeout_ms: claim_move_deadline(context, &calibration)?,
            observation_interval_ms: preferences.observation_interval_ms(),
            loops: profile.loops,
            max_resets: u32::from(options.max_resets.min(5)),
            gather_timeout_ms,
            convert_timeout_ms: conversion_timeout_ms(profile.convert_seconds),
            convert_timeouts_ms: profile
                .field_rotation
                .iter()
                .map(|card| conversion_timeout_ms(card.convert_seconds))
                .collect(),
            ..NavConfig::default()
        };
        let mut controller = NavController::new(config, EPOCH.fetch_add(1, Ordering::Relaxed), 0)
            .map_err(invalid)?;
        let retained_hive_slot = self.runtimes[&session.id].verified_hive_slot;
        // A fresh owned-pad prompt after reset can reuse the setup's current
        // slot even on the first run. This remains a user calibration, not a
        // verified claim; without that prompt the normal empty-pad search runs.
        controller
            .set_recovery_hive_slot(retained_hive_slot.unwrap_or(options.preferred_hive_slot))
            .map_err(invalid)?;
        self.native()?.control(id, 3)?;
        self.autonomous.insert(
            session.id.clone(),
            AutonomousRun {
                controller,
                calibration: profile.movement.unwrap_or_default(),
                buff_tracker: BuffTracker::new(),
                movement_buffs: None,
                profile,
                options,
                started: Instant::now(),
                runner: None,
                next_effect: None,
                last_progress: None,
                last_scene: None,
                last_frame_ns: 0,
                last_capture: None,
                previous_candidate: None,
                hive_reads: HiveReads::default(),
                // A verified claim in this exact client/server takes priority
                // over setup's fallback current/preferred slot.
                known_hive_slot: retained_hive_slot.or(Some(options.preferred_hive_slot)),
                slot_verified: retained_hive_slot.is_some(),
                spawn_anchor_confirmed: false,
                reset_anchor_confirmed: false,
                dimensions: (status.width, status.height),
                detour_serviced: false,
                collection_retry_after: HashMap::new(),
                planter_retry_after: HashMap::new(),
                interaction_prompt: false,
                planter_match: false,
                hotbar: hotbar::Clock::default(),
                active_hotbar: None,
            },
        );
        self.scheduled.remove(&session.id);
        let runtime = self.runtimes.get_mut(&session.id).unwrap();
        runtime.client_error = None;
        runtime.task = "Automatic travel · checking client".into();
        self.tick_autonomous(session, records, &status);
        if let Some(error) = &self.runtimes[&session.id].client_error {
            return Err(invalid(error.clone()));
        }
        Ok(json!({"contextId":id,"state":"running"}))
    }

    pub(super) fn control_autonomous(&mut self, id: u64, command: u32) -> Result<bool> {
        let Some(key) = self
            .autonomous
            .keys()
            .find(|key| self.runtimes.get(*key).is_some_and(|r| r.id == id))
            .cloned()
        else {
            return Ok(false);
        };
        if !matches!(command, 1..=4) {
            return Err(invalid("Unknown navigation control"));
        }
        let mut run = self.autonomous.remove(&key).unwrap();
        match self.control_autonomous_run(id, command, &mut run) {
            Ok(true) => {
                self.autonomous.insert(key, run);
                Ok(true)
            }
            Ok(false) => Ok(true),
            Err(error @ AppError::Conflict(_)) if command == 2 && run.controller.is_paused() => {
                let account = self.runtimes[&key].session.account_id.clone();
                self.autonomous.insert(key, run);
                self.log_event(LogLevel::Warn, Some(&account), "Macro", &error.to_string());
                Err(error)
            }
            Err(error) => Err(self.fail_autonomous(&key, id, error)),
        }
    }

    /// The caller has withdrawn ownership. Only a blocked Resume that leaves
    /// both the controller and native playback paused can retain the run.
    fn control_autonomous_run(
        &mut self,
        id: u64,
        command: u32,
        run: &mut AutonomousRun,
    ) -> Result<bool> {
        if matches!(command, 3 | 4) {
            // Withdrawal is final even if releasing native input reports an
            // error: an old queued action must never be resumed afterwards.
            run.controller.tick(NavInput {
                now_ms: run.now(),
                event: NavEvent::Stop,
            });
            self.native()?.control(id, 3)?;
            return Ok(false);
        }
        let status = self.native()?.status(id)?;
        if let Some(error) = native_navigation_error(
            &status,
            run.runner
                .as_ref()
                .is_some_and(|runner| runner.batch_running),
        ) {
            return Err(error);
        }
        if command == 1 {
            let native = self.native()?;
            let interaction_stopped = match run.runner.as_mut() {
                Some(runner) => {
                    runner.pause_interaction(status.state == 3, || native.control(id, 3))?
                }
                None => false,
            };
            let mut interrupted_route = None;
            if !interaction_stopped {
                pause_with_cleanup(status.state, |command| native.control(id, command))?;
                if let Some(runner) = run.runner.as_ref().filter(|runner| {
                    runner.batch_running && runner.route_interaction_window.is_some()
                }) {
                    // Read the frozen cursor, not the status sampled before
                    // Pause. A pending cannon or an interrupted return E must
                    // not deliver interaction input again from this cursor.
                    let paused = native.status(id)?;
                    if let Some(error) = native_navigation_error(&paused, runner.batch_running) {
                        return Err(error);
                    }
                    if runner.paused_during_route_interaction(&paused) {
                        native.control(id, 3)?;
                        interrupted_route = Some(runner.effect.sequence);
                    }
                }
            }
            run.last_scene = None;
            run.last_capture = None;
            run.last_progress = None;
            run.interaction_prompt = false;
            run.planter_match = false;
            run.invalidate_pending_confirmations();
            run.controller.tick(NavInput {
                now_ms: run.now(),
                event: NavEvent::Pause,
            });
            if let Some(sequence) = interrupted_route {
                run.runner = None;
                // Defer recovery until Resume, when a fresh view can re-anchor
                // the route; never resume its remaining actions mid-interaction.
                run.controller.tick(NavInput {
                    now_ms: run.now(),
                    event: NavEvent::Completed {
                        run_epoch: run.controller.run_epoch(),
                        sequence,
                        success: false,
                    },
                });
            }
            // Pause invalidates outstanding observation sequences, but not an
            // input effect that has been issued and not yet dispatched.
            if run
                .next_effect
                .as_ref()
                .is_some_and(|e| matches!(e.kind, NavEffectKind::Observe))
            {
                run.next_effect = None;
            }
            return Ok(true);
        }
        if !run.controller.is_paused() {
            return Ok(true);
        }
        if run
            .runner
            .as_ref()
            .and_then(|runner| runner.planter.as_ref())
            .is_some_and(planter_tasks::Attempt::interrupted)
        {
            return Err(invalid(planter_tasks::INTERRUPTED));
        }
        if native_input_active(&status) {
            return Err(invalid("Prompt verification requires released input"));
        }
        let next = self.observe_autonomous(run, id, CapturePurpose::Resume, &status)?;
        let pending = run
            .next_effect
            .take()
            .filter(|e| !matches!(e.kind, NavEffectKind::Observe));
        if let Some(reason) = run.controller.stop_reason() {
            if reason != StopReason::Completed {
                return Err(navigation_stopped(&run.controller, reason));
            }
            self.native()?.control(id, 3)?;
            if let Some(runtime) = self.runtimes.values_mut().find(|runtime| runtime.id == id) {
                runtime.task = "Automatic gathering completed".into();
            }
            return Ok(false);
        }
        let superseded = next
            .as_ref()
            .is_some_and(|e| matches!(e.kind, NavEffectKind::Reset | NavEffectKind::Stop { .. }))
            || run.runner.as_ref().is_some_and(|runner| {
                run.controller.active_sequence() != Some(runner.effect.sequence)
            });
        if superseded {
            self.native()?.control(id, 3)?;
            self.finish_navigation_batch(run, id)?;
        } else {
            let batch_running = run
                .runner
                .as_ref()
                .is_some_and(|runner| runner.batch_running);
            if status.state == 2
                && batch_running
                && run
                    .last_capture
                    .is_none_or(|at| at.elapsed() > NAV_FRAME_MAX_AGE)
            {
                // Matching or telemetry can also use up the frame's budget.
                // The native cursor has not been resumed, so keep it frozen.
                run.reject_capture();
                run.controller.tick(NavInput {
                    now_ms: run.now(),
                    event: NavEvent::Pause,
                });
                run.next_effect = next.or(pending);
                return Err(resume_view_unavailable(
                    "The Roblox capture expired before inputs could resume. Try Resume again.",
                ));
            }
            let native = self.native()?;
            resume_with_cleanup(status.state, batch_running, |command| {
                native.control(id, command)
            })?;
        }
        run.next_effect = next.or(pending);
        Ok(true)
    }

    fn fail_autonomous(&mut self, key: &str, id: u64, error: AppError) -> AppError {
        self.autonomous.remove(key);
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
        let account_id = self.runtimes.get_mut(key).map(|runtime| {
            runtime.client_error = Some(error.to_string());
            runtime.session.account_id.clone()
        });
        self.log_event(
            LogLevel::Error,
            account_id.as_deref(),
            "Automatic travel stopped",
            &error.to_string(),
        );
        error
    }

    pub(super) fn tick_autonomous(
        &mut self,
        session: &Session,
        records: &[Value],
        status: &Status,
    ) {
        let Some(mut run) = self.autonomous.remove(&session.id) else {
            return;
        };
        let id = self.runtimes[&session.id].id;
        let result = self.drive_autonomous(session, records, status, &mut run);
        match result {
            Ok(()) if !run.controller.is_terminal() => {
                self.autonomous.insert(session.id.clone(), run);
            }
            Ok(()) => {
                if let Some(reason) = run
                    .controller
                    .stop_reason()
                    .filter(|reason| *reason != StopReason::Completed)
                {
                    let error = navigation_stopped(&run.controller, reason);
                    self.fail_autonomous(&session.id, id, error);
                } else {
                    self.runtimes.get_mut(&session.id).unwrap().task =
                        "Automatic gathering completed".into();
                    if let Err(error) = self.native.as_ref().unwrap().control(id, 3) {
                        self.fail_autonomous(&session.id, id, error);
                    }
                }
            }
            Err(error) => {
                self.fail_autonomous(&session.id, id, error);
            }
        }
    }

    fn reject_autonomous_capture(
        &mut self,
        run: &mut AutonomousRun,
        id: u64,
        purpose: CapturePurpose,
        requested_at_ms: u64,
        error: AppError,
    ) -> Result<Option<NavEffect>> {
        let current = self.native()?.status(id)?;
        if let Some(error) = native_navigation_error(
            &current,
            run.runner
                .as_ref()
                .is_some_and(|runner| runner.batch_running),
        ) {
            return Err(error);
        }
        if native_input_active(&current) {
            return Err(error);
        }
        let CapturePurpose::Observe(sequence) = purpose else {
            return Err(resume_view_unavailable(&format!(
                "A fresh Roblox view is unavailable. {error}"
            )));
        };
        // No image may authorize parked input. Use the controller's existing
        // bounded retry path; even a duplicate of a rejected stamp is invalid.
        run.reject_capture();
        Ok(run.controller.tick(NavInput {
            now_ms: run.now(),
            event: NavEvent::Frame {
                run_epoch: run.controller.run_epoch(),
                sequence,
                frame: FreshWindowFrame {
                    window_id: current.target.window,
                    timestamp_ns: 0,
                    observed_at_ms: requested_at_ms,
                    focused: current.focused == 1,
                    visible: current.exists == 1 && current.minimized == 0,
                    input_active: false,
                },
                scene: Default::default(),
            },
        }))
    }

    fn observe_autonomous(
        &mut self,
        run: &mut AutonomousRun,
        id: u64,
        purpose: CapturePurpose,
        status: &Status,
    ) -> Result<Option<NavEffect>> {
        let resuming = matches!(purpose, CapturePurpose::Resume);
        let requested_at = Instant::now();
        let requested_at_ms = run.now();
        let (frame, pixels) = match self.native()?.capture_raw(id) {
            Ok(capture) => capture,
            Err(error) if resuming || retryable_capture_error(&error) => {
                return self.reject_autonomous_capture(run, id, purpose, requested_at_ms, error);
            }
            Err(error) => return Err(error),
        };
        let received_at = Instant::now();
        if frame.window != status.target.window || (frame.width, frame.height) != run.dimensions {
            return Err(invalid(
                "The selected Roblox window or capture size changed. Start again with the window restored.",
            ));
        }
        if frame.timestamp_ns == 0 || frame.timestamp_ns <= run.last_frame_ns {
            return self.reject_autonomous_capture(
                run,
                id,
                purpose,
                requested_at_ms,
                invalid("Screen capture stopped advancing. Wait for a live view and retry."),
            );
        }
        let captured = vision::CapturedFrame {
            width: frame.width,
            height: frame.height,
            window_id: frame.window,
            timestamp_ns: frame.timestamp_ns,
            pixels,
        };
        let runner = run
            .runner
            .as_ref()
            .filter(|runner| run.controller.active_sequence() == Some(runner.effect.sequence));
        let phase = run.controller.phase();
        let inspect_reset_health = phase == NavPhase::Resetting
            && runner.is_some_and(|runner| runner.waiting_for_respawn(frame.timestamp_ns));
        // Read full labels only at hive checkpoints, never while walking or
        // while inspecting the reset-health strip. ClaimPress uses a new read
        // with the same recognizer as the inspection that requested the press.
        let verifying_claim_after_reset = run.controller.verifying_claim_after_reset();
        let inspect_hive_hud = runner.map_or_else(
            || {
                matches!(
                    phase,
                    NavPhase::Resetting
                        | NavPhase::ClaimHive
                        | NavPhase::VerifyHive
                        | NavPhase::VerifyConversion
                )
            },
            Runner::at_hive_checkpoint,
        );
        let inspect_collection_endpoint = runner.is_some_and(|runner| {
            runner.is_after_batch(frame.timestamp_ns)
                && matches!(
                    runner.operations.front(),
                    Some(Operation::CollectionPrompt { .. })
                )
        });
        let inspect_planter_endpoint = runner.is_some_and(|runner| {
            runner.is_after_batch(frame.timestamp_ns)
                && matches!(
                    runner.operations.front(),
                    Some(Operation::PlanterCheck { .. })
                )
        });
        let inspect_gather_shift_lock = runner.is_some_and(|runner| {
            runner.is_after_batch(frame.timestamp_ns)
                && matches!(
                    runner.operations.front(),
                    Some(Operation::Gather {
                        shift_lock: Some(_),
                        ..
                    })
                )
        });
        let inspect_cannon_hud = runner.is_some_and(Runner::at_cannon_checkpoint);
        let watch_cannon = runner.is_some_and(Runner::watching_cannon_motion);
        let watch_hive = runner.is_some_and(|r| r.hive_search_moving);
        let stationary_prompt = inspect_cannon_hud
            || inspect_hive_hud
            || inspect_collection_endpoint
            || inspect_planter_endpoint;
        if (stationary_prompt && (status.keys != 0 || status.buttons != 0))
            || (inspect_gather_shift_lock && native_input_active(status))
        {
            return Err(invalid("Prompt verification requires released input"));
        }
        let scene = if watch_cannon {
            vision::detect_cannon_motion(&captured)
        } else if inspect_cannon_hud {
            vision::detect_cannon_hud(&captured)
        } else if inspect_hive_hud || inspect_collection_endpoint {
            vision::detect_hive_hud(&captured)
        } else {
            vision::detect(&captured, inspect_reset_health)
        }
        .map_err(|error| invalid(error.to_string()))?;
        if scene.budget_exhausted {
            let detail = "The navigation image exceeded its recognition budget.";
            return Err(if resuming {
                resume_view_unavailable(detail)
            } else {
                invalid(detail)
            });
        }
        let alive = run.scene_is_alive(&scene);
        let interaction_prompt = if inspect_collection_endpoint && alive {
            matches_collection_endpoint(&captured, &scene).map_err(|error| {
                if resuming {
                    resume_view_unavailable(&error.to_string())
                } else {
                    error
                }
            })?
        } else {
            false
        };
        // The batch can release or finish during capture or recognition. Use
        // the current native status, not the logical route, to judge stale input.
        let current = self.native()?.status(id)?;
        if let Some(error) = native_navigation_error(
            &current,
            run.runner.as_ref().is_some_and(|r| r.batch_running),
        ) {
            return Err(error);
        }
        if (stationary_prompt || inspect_gather_shift_lock || resuming)
            && native_input_active(&current)
        {
            return Err(invalid("Prompt verification requires released input"));
        }
        let playback_state = purpose.playback_state();
        let watching_playback = current.state == playback_state && status.state == playback_state;
        let can_brake = watching_playback
            && watch_cannon
            && scene.cannon_brake
            && runner.is_some_and(|runner| runner.can_brake_cannon(status, purpose));
        let movement_elapsed_ms = if scene.world_visible {
            self.native()?.movement_time(id)?
        } else {
            None
        };
        let frame = FreshWindowFrame {
            window_id: frame.window,
            timestamp_ns: frame.timestamp_ns,
            observed_at_ms: requested_at_ms,
            focused: current.focused == 1,
            visible: current.exists == 1 && current.minimized == 0,
            input_active: native_input_active(&current),
        };
        let now_ms = run.now();
        let sequence = match purpose {
            CapturePurpose::Observe(sequence) => sequence,
            CapturePurpose::Resume => {
                // Do not unpause, consume a queued effect, or release a frozen
                // cursor until we have a usable view from this exact request.
                // A released, completed batch is a handoff, not playback.
                let needs_icon = watching_playback
                    && runner.is_some_and(|runner| runner.shift_lock_gather_playing);
                match run.resume_from_view(
                    frame,
                    now_ms,
                    alive || can_brake,
                    !needs_icon || scene.shift_lock == Some(true),
                )? {
                    Some(NavEffect {
                        kind: NavEffectKind::Observe,
                        sequence,
                        ..
                    }) => sequence,
                    next => return Ok(next),
                }
            }
        };
        let delta = sample_motion(&mut run.last_progress, &scene, received_at, watch_cannon);
        run.last_frame_ns = frame.timestamp_ns;
        let effect = run.controller.tick(NavInput {
            now_ms,
            event: NavEvent::Frame {
                run_epoch: run.controller.run_epoch(),
                sequence,
                frame,
                scene: crate::services::macro_navigation::SceneObservation {
                    reset_anchor_confirmed: run.reset_anchor_confirmed,
                    alive,
                    loading: !alive,
                    claim_prompt: scene.hive_claim.is_some(),
                    occupied_prompt: scene.occupied_hive.is_some(),
                    honey_prompt: scene.make_honey.is_some(),
                    hive_prompt: scene.make_honey.is_some() || scene.collect_pollen.is_some(),
                    conversion_complete: scene.collect_pollen.is_some(),
                    cannon_prompt: scene.cannon.is_some(),
                    // Do not hand off to a central-spawn route when the reset
                    // actually found our owned hive and its banner flickered.
                    spawn_anchor: run.spawn_anchor_confirmed,
                    expect_movement: !resuming
                        && scene.world_visible
                        && run.runner.as_ref().is_some_and(|r| r.expects_movement),
                    movement_elapsed_ms,
                    movement_delta: delta,
                    ..Default::default()
                },
            },
        });
        if !run.controller.accepted_frame(frame.timestamp_ns) {
            run.reject_capture();
            return Ok(effect);
        }
        run.last_capture = Some(requested_at);
        run.interaction_prompt = interaction_prompt;
        if let Some(runner) = run.runner.as_mut() {
            if can_brake
                && run.controller.active_sequence() == Some(runner.effect.sequence)
                && runner.stop_cannon_search(frame.timestamp_ns, status, purpose, || {
                    self.native()?.control(id, 3)
                })?
            {
                run.controller.watch_cannon_motion(false);
                // Release first, then do unrelated matching and logging. The
                // moving frame carries no label and is below the new floor.
                if let Some(runtime) = self.runtimes.values_mut().find(|runtime| runtime.id == id) {
                    runtime.task = "Cannon · checking prompt".into();
                    let account = runtime.session.account_id.clone();
                    self.log_event(
                        LogLevel::Info,
                        Some(&account),
                        "Cannon check",
                        "Possible cannon prompt seen; movement released before reading the label",
                    );
                }
            } else if watch_hive
                && watching_playback
                && run.controller.active_sequence() == Some(runner.effect.sequence)
                && owned_hive_prompt_is_visible(&scene)
            {
                runner.stop_hive_search(frame.timestamp_ns, || self.native()?.control(id, 3))?;
            }
        }
        run.planter_match = alive
            && run
                .runner
                .as_ref()
                .is_some_and(|runner| runner.matches_planter_frame(&scene, &captured));
        run.movement_buffs = if scene.world_visible {
            run.buff_tracker
                .observe(&captured)
                .map_err(|error| invalid(error.to_string()))?
        } else {
            run.buff_tracker = BuffTracker::new();
            None
        };
        if phase == NavPhase::ClaimHive && inspect_hive_hud {
            run.hive_reads.record(&scene, alive);
        }
        run.known_hive_slot = run.controller.claimed_slot().or(run.known_hive_slot);
        if let Some(slot) = run.controller.verified_claim_slot()
            && let Some(runtime) = self.runtimes.values_mut().find(|runtime| runtime.id == id)
        {
            run.slot_verified = true;
            runtime.verified_hive_slot = Some(slot);
            if verifying_claim_after_reset && run.controller.claimed_slot() == Some(slot) {
                let account = runtime.session.account_id.clone();
                self.log_event(
                    LogLevel::Info,
                    Some(&account),
                    "Hive check",
                    &format!("Hive {slot}: ownership confirmed after reset"),
                );
            }
        }
        run.last_scene = Some(scene);
        Ok(effect)
    }

    fn dispatch_navigation_batch(
        &mut self,
        session: &Session,
        records: &[Value],
        run: &mut AutonomousRun,
        actions: Vec<Action>,
        moving: bool,
    ) -> Result<()> {
        if actions.is_empty() {
            return Ok(());
        }
        let mut held = HashSet::new();
        let movement_by_action = actions
            .iter()
            .map(|action| {
                if action.kind == "keyDown" {
                    held.insert(action.key);
                }
                if action.kind == "keyUp" {
                    held.remove(&action.key);
                }
                moving
                    && (held.contains(&26) != held.contains(&22)
                        || held.contains(&4) != held.contains(&7))
            })
            .collect();
        let runner = run.runner.as_ref().unwrap();
        let task = if let Some(attempt) = &runner.planter {
            if attempt.input_sent() {
                format!("Planter · interacting at {}", attempt.job.field)
            } else {
                format!("Planter · travelling to {}", attempt.job.field)
            }
        } else if let Some(attempt) = &runner.collection {
            if attempt.input_sent {
                format!("Collection · interacting at {}", attempt.job.name)
            } else {
                format!("Collection · travelling to {}", attempt.job.name)
            }
        } else {
            match &runner.effect.kind {
                NavEffectKind::Reset => "Resetting character".to_owned(),
                NavEffectKind::ClaimMove { slot } if moving => format!("Approaching hive {slot}"),
                NavEffectKind::ClaimMove { slot } => format!("Inspecting hive {slot}"),
                NavEffectKind::ClaimPress => "Claiming hive".into(),
                NavEffectKind::ClaimReapproach { slot } => format!("Re-approaching hive {slot}"),
                NavEffectKind::RouteToField { field } if moving => format!("Walking to {field}"),
                NavEffectKind::RouteToField { .. } => "Camera · hive".into(),
                NavEffectKind::RouteHome { .. } => "Returning to hive".into(),
                NavEffectKind::Gather { field } => format!("Gathering · {field}"),
                NavEffectKind::Convert => "Converting".into(),
                _ => "Automatic travel".into(),
            }
        };
        let program = Program {
            version: 2,
            id: format!("navigation-{}", run.controller.run_epoch()),
            name: task,
            description: String::new(),
            actions,
            speed: 1.0,
            loops: 1,
            account_id: Some(session.account_id.clone()),
            extra: HashMap::new(),
        };
        self.start(session, &program, records)?;
        let runner = run.runner.as_mut().unwrap();
        runner.batch_running = true;
        runner.expects_movement = moving;
        runner.movement_by_action = movement_by_action;
        runner.hive_search_moving = false;
        runner.cannon_watch_from = None;
        runner.route_interaction_window = None;
        runner.frame_floor_ns = run.last_frame_ns;
        Ok(())
    }

    fn finish_navigation_batch(&mut self, run: &mut AutonomousRun, id: u64) -> Result<()> {
        // Read the exact Gather batch before any reset, travel, or new Gather
        // can replace the native report. A deliberate route recovery may have
        // stopped mid-pass; keep only reached checkpoints and submitted taps.
        if let Some(visit) = run.active_hotbar.take() {
            run.hotbar
                .credit(visit, self.native()?.gather_progress(id)?);
        }
        if let Some(runner) = run.runner.as_mut() {
            runner.finish_batch_at(run.last_frame_ns);
        }
        Ok(())
    }

    fn report_hive_reads(&mut self, session: &Session, run: &mut AutonomousRun, outcome: &str) {
        if let Some(slot) = run.previous_candidate
            && let Some(summary) = std::mem::take(&mut run.hive_reads).summary()
        {
            self.log_event(
                LogLevel::Info,
                Some(&session.account_id),
                "Hive check",
                &format!("Hive {slot}: {outcome} · {summary}"),
            );
        }
    }

    fn drive_autonomous(
        &mut self,
        session: &Session,
        records: &[Value],
        status: &Status,
        run: &mut AutonomousRun,
    ) -> Result<()> {
        if run.controller.is_paused() {
            return Ok(());
        }
        let id = self.runtimes[&session.id].id;
        if let Some(error) = native_navigation_error(
            status,
            run.runner
                .as_ref()
                .is_some_and(|runner| runner.batch_running),
        ) {
            // A native safety/emergency stop is final. Route-level failures
            // recover separately; they must never restart cancelled OS input.
            return Err(error);
        }
        let mut effect = run.next_effect.take();
        if let Some(runner) = run.runner.as_mut()
            && runner.batch_running
        {
            runner.expects_movement = runner
                .movement_by_action
                .get(status.index as usize)
                .copied()
                .unwrap_or(false);
            if status.state == 3 {
                self.finish_navigation_batch(run, id)?;
            }
        }
        run.controller
            .watch_cannon_motion(run.watching_cannon_motion());
        if let Some(done) = run.runner.as_ref().filter(|runner| {
            !runner.batch_running
                && runner.operations.is_empty()
                && matches!(
                    runner.effect.kind,
                    NavEffectKind::ClaimMove { .. }
                        | NavEffectKind::ClaimPress
                        | NavEffectKind::ClaimReapproach { .. }
                )
                && run.controller.active_sequence() == Some(runner.effect.sequence)
        }) {
            // Native has finished with all inputs released. Open the next
            // visual window before capture, not after discarding its first
            // post-walk/post-E frame. The completion is not a prompt match.
            if let NavEffectKind::ClaimMove { slot } = done.effect.kind {
                self.runtimes.get_mut(&session.id).unwrap().task =
                    format!("Inspecting hive {slot}");
                self.log_event(
                    LogLevel::Info,
                    Some(&session.account_id),
                    "Hive check",
                    &format!("Checking the interaction prompt at hive {slot}"),
                );
            } else if let Some(slot) = run.previous_candidate {
                self.runtimes.get_mut(&session.id).unwrap().task =
                    format!("Hive {slot} · confirming ownership");
            }
            let sequence = done.effect.sequence;
            run.runner = None;
            effect = run.controller.tick(NavInput {
                now_ms: run.now(),
                event: NavEvent::Completed {
                    run_epoch: run.controller.run_epoch(),
                    sequence,
                    success: true,
                },
            });
        }
        if effect.is_none() {
            effect = run.controller.tick(NavInput {
                now_ms: run.now(),
                event: NavEvent::Poll,
            });
        }
        // A capture may lead to an action or stop, but never to another
        // capture in this watchdog tick.
        for _ in 0..2 {
            let Some(next) = effect.take() else {
                break;
            };
            match next.kind {
                NavEffectKind::Observe => {
                    effect = self.observe_autonomous(
                        run,
                        id,
                        CapturePurpose::Observe(next.sequence),
                        status,
                    )?;
                }
                NavEffectKind::Stop { reason } => {
                    if reason != StopReason::Completed {
                        self.report_hive_reads(session, run, "Search stopped");
                        return Err(navigation_stopped(&run.controller, reason));
                    }
                    self.native()?.control(id, 3)?;
                    if status.keys != 0 || status.buttons != 0 {
                        self.native()?.control(id, 3)?;
                        return Err(invalid("Completed navigation retained held input"));
                    }
                    self.runtimes.get_mut(&session.id).unwrap().task =
                        "Automatic gathering completed".into();
                    return Ok(());
                }
                _ => {
                    if matches!(next.kind, NavEffectKind::Reset) {
                        if let Some(attempt) = run
                            .runner
                            .as_ref()
                            .and_then(|runner| runner.planter.as_ref())
                        {
                            if attempt.input_sent() && !attempt.confirmed() {
                                return Err(invalid(planter_tasks::INTERRUPTED));
                            }
                            let elapsed = run.now();
                            planter_tasks::defer(
                                &mut run.planter_retry_after,
                                &attempt.job,
                                elapsed,
                            );
                        }
                        let outcome = if run.controller.verifying_claim_after_reset() {
                            "Claim not yet confirmed; checking the owned hive after reset, without trying another pad"
                        } else {
                            "Search ending before reset"
                        };
                        self.report_hive_reads(session, run, outcome);
                        if let Some(reason) = run.controller.recovery_detail() {
                            self.log_event(
                                LogLevel::Warn,
                                Some(&session.account_id),
                                "Navigation recovery",
                                reason,
                            );
                        }
                        self.native()?.control(id, 3)?;
                        self.finish_navigation_batch(run, id)?;
                    }
                    if let NavEffectKind::ClaimMove { slot } = &next.kind
                        && run
                            .previous_candidate
                            .is_some_and(|previous| previous != *slot)
                    {
                        let reason = run
                            .controller
                            .claim_check_detail()
                            .unwrap_or("No claim was confirmed");
                        self.report_hive_reads(
                            session,
                            run,
                            &format!("{reason} Next: hive {slot}"),
                        );
                    }
                    if matches!(next.kind, NavEffectKind::ClaimReapproach { .. }) {
                        self.report_hive_reads(
                            session,
                            run,
                            "Ownership not confirmed; rechecking the same pad without a reset",
                        );
                    }
                    if matches!(next.kind, NavEffectKind::RouteToField { .. }) {
                        self.report_hive_reads(session, run, "Ownership confirmed");
                    }
                    if matches!(next.kind, NavEffectKind::RouteToField { .. })
                        && !run.detour_serviced
                        && self.pending_schedule_updates.len() < 128
                    {
                        collection_tasks::refresh_automatic(
                            &mut run.profile,
                            &session.account_id,
                            records,
                            &self.pending_schedule_updates,
                        )?;
                        let now = chrono::Utc::now().timestamp_millis();
                        let elapsed = run.now();
                        match collection_tasks::choose(
                            planter_tasks::due(
                                &run.profile.planters,
                                now,
                                elapsed,
                                &run.planter_retry_after,
                            ),
                            collection_tasks::due(
                                &run.profile.collections,
                                now,
                                elapsed,
                                &run.collection_retry_after,
                            ),
                            run.profile.job_priority,
                        ) {
                            Some(collection_tasks::DueJob::Planter(job)) => {
                                let visit = format!("{} · {}", job.name, job.field);
                                let attempt = planter_tasks::Attempt::prepare(
                                    job.clone(),
                                    &session.account_id,
                                    records,
                                    run.dimensions,
                                )?;
                                run.prepare_planter(next, attempt)?;
                                self.log_event(
                                    LogLevel::Info,
                                    Some(&session.account_id),
                                    "Planter visit",
                                    &visit,
                                );
                                continue;
                            }
                            Some(collection_tasks::DueJob::Collection(job)) => {
                                self.runtimes.get_mut(&session.id).unwrap().task =
                                    format!("Collection · {}", job.name);
                                let name = job.name.clone();
                                run.prepare_collection(next, job.clone())?;
                                self.log_event(
                                    LogLevel::Info,
                                    Some(&session.account_id),
                                    "Collection",
                                    &format!("Collecting · {name}"),
                                );
                                continue;
                            }
                            None => {}
                        }
                    }
                    let phase = match &next.kind {
                        NavEffectKind::Reset => "Resetting character".into(),
                        NavEffectKind::ClaimMove { slot } => format!("Approaching hive {slot}"),
                        NavEffectKind::ClaimPress => "Claiming hive".into(),
                        NavEffectKind::ClaimReapproach { slot } => {
                            format!("Re-approaching hive {slot}")
                        }
                        NavEffectKind::RouteToField { field } => format!("Travelling to {field}"),
                        NavEffectKind::Gather { field } => format!("Gathering · {field}"),
                        NavEffectKind::RouteHome { field } => format!("Returning from {field}"),
                        NavEffectKind::Convert => "Converting pollen".into(),
                        _ => "Automatic travel".into(),
                    };
                    run.prepare(
                        next,
                        &session.account_id,
                        records,
                        ((status.width / 2) as i32, (status.height / 2) as i32),
                    )?;
                    self.log_event(
                        LogLevel::Info,
                        Some(&session.account_id),
                        "Automatic travel",
                        &phase,
                    );
                }
            }
        }
        if let Some(effect) = effect {
            run.next_effect = Some(effect);
            return Ok(());
        }
        if run.controller.is_terminal() {
            self.native()?.control(id, 3)?;
            return Ok(());
        }
        let scene_status = run
            .last_scene
            .as_ref()
            .map(|scene| (run.scene_is_alive(scene), scene.cannon_brake));
        let Some(runner) = run.runner.as_mut() else {
            return Ok(());
        };
        if run.controller.active_sequence() != Some(runner.effect.sequence) {
            // The controller may have entered recovery without a live frame
            // from which to dispatch Reset. Do not keep the old route running
            // or consume a checkpoint while waiting for that frame.
            if runner.batch_running {
                self.native()?.control(id, 3)?;
                self.finish_navigation_batch(run, id)?;
            }
            return Ok(());
        }
        if !scene_status.is_some_and(|(alive, cannon_brake)| {
            runner.take_ready_checkpoint(run.last_frame_ns, run.last_capture, alive, cannon_brake)
        }) {
            return Ok(());
        }
        let Some(operation) = runner.operations.pop_front() else {
            if runner.planter.is_some() {
                return self.finish_planter_detour(session, run);
            }
            if runner.collection.is_some() {
                self.finish_collection_detour(session, run)?;
                return Ok(());
            }
            if matches!(runner.effect.kind, NavEffectKind::Gather { .. }) {
                run.detour_serviced = false;
            }
            let sequence = runner.effect.sequence;
            run.runner = None;
            run.next_effect = run.controller.tick(NavInput {
                now_ms: run.now(),
                event: NavEvent::Completed {
                    run_epoch: run.controller.run_epoch(),
                    sequence,
                    success: true,
                },
            });
            return Ok(());
        };
        let scene = run.last_scene.clone();
        let scene = scene.as_ref();
        let captured_at = run.last_capture;
        let frame_is_fresh = || captured_at.is_some_and(|at| at.elapsed() <= NAV_FRAME_MAX_AGE);
        let read_shift_lock = |check: ShiftLockCheck| {
            if frame_is_fresh() {
                check.observe(scene.is_some_and(|s| s.shift_lock == Some(true)))
            } else {
                ShiftLockStep::Observe(check)
            }
        };
        let mut checking_gather_shift_lock = false;
        let operation_result: Result<()> = (|| {
            match operation {
                Operation::Batch(actions, moving) => {
                    self.dispatch_navigation_batch(session, records, run, actions, moving)?
                }
                Operation::Gather {
                    actions,
                    moving,
                    hotbar,
                    shift_lock,
                } => {
                    if let Some(check) = shift_lock {
                        checking_gather_shift_lock = true;
                        let step = read_shift_lock(check);
                        let press = matches!(step, ShiftLockStep::Tap(_));
                        match step {
                            // Dispatch against this released frame, never a
                            // later frame that may no longer show the icon.
                            ShiftLockStep::Ready => {}
                            ShiftLockStep::Failed(detail) => return Err(invalid(detail)),
                            ShiftLockStep::Observe(next) | ShiftLockStep::Tap(next) => {
                                run.runner.as_mut().unwrap().operations.push_front(
                                    Operation::Gather {
                                        actions,
                                        moving,
                                        hotbar,
                                        shift_lock: Some(next),
                                    },
                                );
                                if press {
                                    self.dispatch_navigation_batch(
                                        session,
                                        records,
                                        run,
                                        tap(225),
                                        false,
                                    )?;
                                }
                                self.runtimes.get_mut(&session.id).unwrap().task =
                                    "Field · confirming Shift Lock".into();
                                return Ok(());
                            }
                        }
                        checking_gather_shift_lock = false;
                    }
                    self.dispatch_navigation_batch(session, records, run, actions, moving)?;
                    run.runner.as_mut().unwrap().shift_lock_gather_playing = shift_lock.is_some();
                    run.active_hotbar = hotbar;
                }
                Operation::ClaimPress => {
                    // The controller decided from an earlier frame. A claimed
                    // or stolen pad can change before this input is dispatched;
                    // never open a trade dialog using a stale claim decision.
                    if scene.is_some_and(claim_prompt_is_available) {
                        self.dispatch_navigation_batch(
                            session,
                            records,
                            run,
                            hive_interaction_actions(0),
                            false,
                        )?;
                        // Subsequent counts describe post-release frames,
                        // not the Claim Hive reads that gated this E.
                        run.hive_reads = HiveReads::default();
                        if let Some(slot) = run.previous_candidate {
                            self.log_event(
                                LogLevel::Info,
                                Some(&session.account_id),
                                "Hive check",
                                &format!(
                                    "Hive {slot}: claim input submitted; waiting for ownership"
                                ),
                            );
                        }
                    } else {
                        let sequence = run.runner.take().unwrap().effect.sequence;
                        run.next_effect = run.controller.tick(NavInput {
                            now_ms: run.now(),
                            event: NavEvent::ClaimRecheck {
                                run_epoch: run.controller.run_epoch(),
                                sequence,
                            },
                        });
                        self.log_event(
                            LogLevel::Info,
                            Some(&session.account_id),
                            "Hive check",
                            "The claim prompt changed before interaction; checking this pad again",
                        );
                    }
                }
                Operation::Convert => match scene.map_or(ConversionPrompt::Wait, conversion_prompt)
                {
                    ConversionPrompt::MakeHoney => self.dispatch_navigation_batch(
                        session,
                        records,
                        run,
                        hive_interaction_actions(500),
                        false,
                    )?,
                    ConversionPrompt::AlreadyEmpty => {
                        let sequence = run.runner.take().unwrap().effect.sequence;
                        run.next_effect = run.controller.tick(NavInput {
                            now_ms: run.now(),
                            event: NavEvent::Completed {
                                run_epoch: run.controller.run_epoch(),
                                sequence,
                                success: true,
                            },
                        });
                    }
                    ConversionPrompt::Wait => {
                        self.runtimes.get_mut(&session.id).unwrap().task =
                            "Hive · waiting for Make Honey".into();
                        run.runner
                            .as_mut()
                            .unwrap()
                            .operations
                            .push_front(Operation::Convert);
                    }
                },
                Operation::CollectionPrompt { checks, streak } => {
                    let runner = run.runner.as_mut().unwrap();
                    let attempt = runner.collection.as_mut().unwrap();
                    self.runtimes.get_mut(&session.id).unwrap().task =
                        format!("Collection · checking prompt at {}", attempt.job.name);
                    match collection_tasks::observe(checks, streak, run.interaction_prompt) {
                        collection_tasks::Gate::Wait { checks, streak } => runner
                            .operations
                            .push_front(Operation::CollectionPrompt { checks, streak }),
                        collection_tasks::Gate::Ready => {
                            if attempt.is_current(
                                ScheduleView {
                                    account_id: &session.account_id,
                                    records,
                                    pending_updates: &self.pending_schedule_updates,
                                },
                                chrono::Utc::now().timestamp_millis(),
                            ) && frame_is_fresh()
                            {
                                attempt.input_sent = true;
                                runner.operations.push_front(Operation::CollectionVerify {
                                    checks: 0,
                                    streak: 0,
                                });
                                self.dispatch_navigation_batch(
                                    session,
                                    records,
                                    run,
                                    collection_tasks::interaction_actions(),
                                    false,
                                )?;
                            }
                        }
                        collection_tasks::Gate::Unavailable => {}
                    }
                }
                Operation::CollectionVerify { checks, streak } => {
                    let matched = scene.is_some_and(|s| s.world_visible);
                    match super::collection_tasks::observe(checks, streak, matched) {
                        super::collection_tasks::Gate::Wait { checks, streak } => run
                            .runner
                            .as_mut()
                            .unwrap()
                            .operations
                            .push_front(Operation::CollectionVerify { checks, streak }),
                        super::collection_tasks::Gate::Ready => {
                            let attempt = run.runner.as_mut().unwrap().collection.as_mut().unwrap();
                            attempt.verified_attempt = attempt.is_current(
                                ScheduleView {
                                    account_id: &session.account_id,
                                    records,
                                    pending_updates: &self.pending_schedule_updates,
                                },
                                chrono::Utc::now().timestamp_millis(),
                            ) && frame_is_fresh();
                        }
                        super::collection_tasks::Gate::Unavailable => {}
                    }
                }
                Operation::PlanterCheck {
                    stage,
                    checks,
                    streak,
                } => {
                    let runner = run.runner.as_mut().unwrap();
                    let attempt = runner.planter.as_mut().unwrap();
                    let saved = ScheduleView {
                        account_id: &session.account_id,
                        records,
                        pending_updates: &self.pending_schedule_updates,
                    };
                    let check = if stage == planter_tasks::Check::Ready {
                        "ready image"
                    } else {
                        "result image"
                    };
                    self.runtimes.get_mut(&session.id).unwrap().task =
                        format!("Planter · checking {check} at {}", attempt.job.field);
                    match collection_tasks::observe(checks, streak, run.planter_match) {
                        collection_tasks::Gate::Wait { checks, streak } => {
                            runner.operations.push_front(Operation::PlanterCheck {
                                stage,
                                checks,
                                streak,
                            });
                        }
                        collection_tasks::Gate::Ready if stage == planter_tasks::Check::Ready => {
                            if let Some(actions) =
                                attempt.authorize_input(saved, run.dimensions, frame_is_fresh)
                            {
                                runner.operations.push_front(Operation::PlanterCheck {
                                    stage: planter_tasks::Check::Result,
                                    checks: 0,
                                    streak: 0,
                                });
                                self.dispatch_navigation_batch(
                                    session, records, run, actions, false,
                                )?;
                            }
                        }
                        collection_tasks::Gate::Ready => {
                            attempt.confirm_result(saved, run.dimensions, frame_is_fresh)?
                        }
                        collection_tasks::Gate::Unavailable => {}
                    }
                }
                Operation::RouteSection(steps) => {
                    let runner = run.runner.as_mut().unwrap();
                    if matches!(runner.effect.kind, NavEffectKind::ClaimReapproach { .. })
                        && !scene.is_some_and(|scene| {
                            claim_scene_is_alive(scene, run.reset_anchor_confirmed)
                                && scene.cannon.is_none()
                        })
                    {
                        runner.operations.push_front(Operation::RouteSection(steps));
                        return Ok(());
                    }
                    let cannon_checkpoint = match runner.authorize_cannon_launch(scene) {
                        Ok(CannonLaunch::Verified) => true,
                        Ok(CannonLaunch::NotRequired) => false,
                        Ok(CannonLaunch::Recheck(search)) => {
                            runner.operations.push_front(Operation::RouteSection(steps));
                            runner.operations.push_front(Operation::Cannon { search });
                            return Ok(());
                        }
                        Err(error) => {
                            self.log_event(
                                LogLevel::Warn,
                                Some(&session.account_id),
                                "Cannon check",
                                &error.to_string(),
                            );
                            return Err(error);
                        }
                    };
                    let returning = matches!(runner.effect.kind, NavEffectKind::RouteHome { .. });
                    let before_cannon =
                        matches!(runner.operations.front(), Some(Operation::Cannon { .. }));
                    let context = run.context();
                    // The ramp itself can enter the interaction range. Watch
                    // it as well as the search, but don't intercept unrelated
                    // authored camera or traversal sections before a cannon.
                    let watch_ramp = before_cannon && steps == routes::ramp_steps(context)?;
                    let mut operations = lower_steps(steps, context, &run.current_calibration()?)?;
                    let Some(Operation::Batch(actions, moving)) = operations.pop_front() else {
                        return Err(invalid("The route section has no input batch"));
                    };
                    if !operations.is_empty() {
                        return Err(invalid("A route section contains an unhandled checkpoint"));
                    }
                    let interaction =
                        route_interaction_window(&actions, cannon_checkpoint, returning)?;
                    let watch_from = watch_ramp
                        .then(|| cannon_watch_cursor(&actions, true))
                        .transpose()?;
                    self.dispatch_navigation_batch(session, records, run, actions, moving)?;
                    let runner = run.runner.as_mut().unwrap();
                    runner.route_interaction_window = interaction;
                    runner.cannon_watch_from = watch_from;
                    if cannon_checkpoint {
                        self.log_event(
                            LogLevel::Info,
                            Some(&session.account_id),
                            "Cannon check",
                            "Red Cannon prompt verified; starting the authored launch",
                        );
                    }
                }
                Operation::Respawn {
                    probe_after_ms,
                    health,
                } => {
                    self.runtimes.get_mut(&session.id).unwrap().task =
                        "Reset · waiting for respawn".into();
                    let health = health.observe(scene.and_then(|s| s.reset_health));
                    if !scene.is_some_and(|s| may_probe_reset(health, s, run.now(), probe_after_ms))
                    {
                        run.runner
                            .as_mut()
                            .unwrap()
                            .operations
                            .push_front(Operation::Respawn {
                                probe_after_ms,
                                health,
                            });
                    } else {
                        self.runtimes.get_mut(&session.id).unwrap().task =
                            "Reset · settling at spawn".into();
                        run.runner
                            .as_mut()
                            .unwrap()
                            .operations
                            .push_front(Operation::Batch(wait_actions(3_000), false));
                    }
                }
                Operation::ShiftLock(check) => {
                    let (next, press) = match read_shift_lock(check) {
                        ShiftLockStep::Ready => return Ok(()),
                        ShiftLockStep::Observe(next) => (next, false),
                        ShiftLockStep::Tap(next) => (next, true),
                        ShiftLockStep::Failed(detail) => return Err(invalid(detail)),
                    };
                    run.runner
                        .as_mut()
                        .unwrap()
                        .operations
                        .push_front(Operation::ShiftLock(next));
                    if press {
                        self.dispatch_navigation_batch(session, records, run, tap(225), false)?;
                    }
                }
                Operation::ResetAnchor { previous } => {
                    let owned_only = run.controller.reset_requires_owned_hive();
                    self.runtimes.get_mut(&session.id).unwrap().task = if owned_only {
                        "Reset · confirming owned hive"
                    } else {
                        "Reset · confirming position"
                    }
                    .into();
                    let origin = scene.and_then(|scene| reset_origin(scene, owned_only));
                    if origin.is_none() || origin != previous {
                        run.runner
                            .as_mut()
                            .unwrap()
                            .operations
                            .push_front(Operation::ResetAnchor { previous: origin });
                    } else if origin == Some(ResetOrigin::OwnedHive) {
                        let slot_known = if run.controller.verifying_claim_after_reset() {
                            run.controller.recovery_hive_slot().is_some()
                        } else {
                            run.slot_verified && run.known_hive_slot.is_some()
                        };
                        if slot_known {
                            run.reset_anchor_confirmed = true;
                        } else {
                            run.runner.as_mut().unwrap().operations.push_front(
                                Operation::DiscoverSlot {
                                    centered: false,
                                    steps_right: 0,
                                    missed_streak: 0,
                                    return_needed: false,
                                },
                            );
                        }
                    } else {
                        // Central spawn starts facing the hives (yaw = 0). Keep it.
                        run.spawn_anchor_confirmed = true;
                        run.reset_anchor_confirmed = true;
                    }
                }
                Operation::DiscoverSlot {
                    centered,
                    steps_right,
                    missed_streak,
                    return_needed,
                } => {
                    self.runtimes.get_mut(&session.id).unwrap().task =
                        "Hive · identifying claimed slot".into();
                    if !centered {
                        let mut ops = route_sections(
                            vec![RouteStep::Walk {
                                tiles: 2.0,
                                keys: vec![26],
                            }],
                            run.context(),
                        )?;
                        run.runner.as_mut().unwrap().operations.push_front(
                            Operation::DiscoverSlot {
                                centered: true,
                                steps_right: 0,
                                missed_streak: 0,
                                return_needed: false,
                            },
                        );
                        while let Some(op) = ops.pop_back() {
                            run.runner.as_mut().unwrap().operations.push_front(op);
                        }
                    } else if return_needed {
                        let discovered = steps_right.clamp(1, 6);
                        run.controller
                            .set_discovered_hive_slot(discovered)
                            .map_err(invalid)?;
                        run.reset_anchor_confirmed = true;
                        let mut ops = route_sections(
                            vec![
                                RouteStep::Walk {
                                    tiles: 9.2 * f64::from(discovered),
                                    keys: vec![4],
                                },
                                RouteStep::Walk {
                                    tiles: 2.0,
                                    keys: vec![22],
                                },
                            ],
                            run.context(),
                        )?;
                        while let Some(op) = ops.pop_back() {
                            run.runner.as_mut().unwrap().operations.push_front(op);
                        }
                    } else if steps_right == 0 {
                        let mut ops = route_sections(
                            vec![RouteStep::Walk {
                                tiles: 9.2,
                                keys: vec![7],
                            }],
                            run.context(),
                        )?;
                        run.runner.as_mut().unwrap().operations.push_front(
                            Operation::DiscoverSlot {
                                centered: true,
                                steps_right: 1,
                                missed_streak: 0,
                                return_needed: false,
                            },
                        );
                        while let Some(op) = ops.pop_back() {
                            run.runner.as_mut().unwrap().operations.push_front(op);
                        }
                    } else {
                        let on_a_pad = scene.is_some_and(|s| {
                            s.make_honey.is_some()
                                || s.collect_pollen.is_some()
                                || s.hive_claim.is_some()
                                || s.occupied_hive.is_some()
                        });
                        if on_a_pad {
                            if steps_right >= 6 {
                                run.runner.as_mut().unwrap().operations.push_front(
                                    Operation::DiscoverSlot {
                                        centered: true,
                                        steps_right: 6,
                                        missed_streak: 0,
                                        return_needed: true,
                                    },
                                );
                            } else {
                                let mut ops = route_sections(
                                    vec![RouteStep::Walk {
                                        tiles: 9.2,
                                        keys: vec![7],
                                    }],
                                    run.context(),
                                )?;
                                run.runner.as_mut().unwrap().operations.push_front(
                                    Operation::DiscoverSlot {
                                        centered: true,
                                        steps_right: steps_right + 1,
                                        missed_streak: 0,
                                        return_needed: false,
                                    },
                                );
                                while let Some(op) = ops.pop_back() {
                                    run.runner.as_mut().unwrap().operations.push_front(op);
                                }
                            }
                        } else if missed_streak < 1 {
                            run.runner.as_mut().unwrap().operations.push_front(
                                Operation::DiscoverSlot {
                                    centered: true,
                                    steps_right,
                                    missed_streak: missed_streak + 1,
                                    return_needed: false,
                                },
                            );
                        } else {
                            run.runner.as_mut().unwrap().operations.push_front(
                                Operation::DiscoverSlot {
                                    centered: true,
                                    steps_right,
                                    missed_streak: 0,
                                    return_needed: true,
                                },
                            );
                        }
                    }
                }
                Operation::Cannon { mut search } => {
                    if !std::mem::replace(&mut search.checked, true) {
                        self.log_event(
                            LogLevel::Info,
                            Some(&session.account_id),
                            "Cannon check",
                            "Checking for the Red Cannon prompt before firing",
                        );
                    }
                    self.runtimes.get_mut(&session.id).unwrap().task =
                        "Cannon · checking prompt".into();
                    let next = match scene
                        .filter(|scene| scene_is_alive(scene) || scene.cannon_brake)
                    {
                        Some(scene) => search.observe(scene.cannon.is_some(), scene.cannon_brake),
                        None => {
                            search.streak = 0;
                            search.unreadable_frames = 0;
                            CannonStep::CheckAgain
                        }
                    };
                    let runner = run.runner.as_mut().unwrap();
                    match next {
                        CannonStep::Confirmed => runner.confirmed_cannon = Some(search),
                        CannonStep::Missing | CannonStep::Unreadable => {
                            let detail = if next == CannonStep::Unreadable {
                                "Movement stopped at an interaction prompt, but Fire the Red Cannon was not confirmed; E was not pressed"
                            } else {
                                "No verified Red Cannon prompt after the short-step search; E was not pressed"
                            };
                            self.log_event(
                                LogLevel::Warn,
                                Some(&session.account_id),
                                "Cannon check",
                                detail,
                            );
                            return Err(invalid(detail));
                        }
                        CannonStep::CheckAgain => {
                            runner.operations.push_front(Operation::Cannon { search });
                        }
                        CannonStep::Approach | CannonStep::Stride(_) => {
                            runner.operations.push_front(Operation::Cannon { search });
                            let calibration = run.current_calibration()?;
                            let (actions, watch_from) = if let CannonStep::Stride(key) = next {
                                (cannon_stride_actions(key, &calibration)?, 0)
                            } else {
                                let actions = cannon_approach_actions(run.context(), &calibration)?;
                                let watch_from = cannon_watch_cursor(&actions, false)?;
                                (actions, watch_from)
                            };
                            self.dispatch_navigation_batch(session, records, run, actions, true)?;
                            run.runner.as_mut().unwrap().cannon_watch_from = Some(watch_from);
                        }
                    }
                }
                Operation::FindHive(mut search) => {
                    let step = scene.map_or(HiveSearchStep::CheckAgain, |s| search.observe(s));
                    let actions = match step {
                        HiveSearchStep::Confirmed => return Ok(()),
                        HiveSearchStep::CheckAgain => None,
                        HiveSearchStep::SweepLeft => Some(hive_search_actions()),
                        HiveSearchStep::StrideRight => Some(routes::step_actions(
                            &RouteStep::Walk {
                                tiles: HIVE_RETURN_STRIDE_TILES,
                                keys: vec![7],
                            },
                            &run.current_calibration()?,
                        )?),
                        HiveSearchStep::Missing => {
                            return Err(invalid(
                                "Return route did not reacquire the owned hive prompt after the left sweep and rightward retrace",
                            ));
                        }
                    };
                    run.runner
                        .as_mut()
                        .unwrap()
                        .operations
                        .push_front(Operation::FindHive(search));
                    if let Some(actions) = actions {
                        self.dispatch_navigation_batch(session, records, run, actions, true)?;
                        run.runner.as_mut().unwrap().hive_search_moving = true;
                    }
                }
            }
            Ok(())
        })();
        if let Err(error) = operation_result {
            // Don't mask an unsupported Shift Lock configuration with
            // repeated route resets and another unconfirmed toggle.
            if checking_gather_shift_lock {
                return Err(error);
            }
            self.native()?.control(id, 3)?;
            if run.runner.as_ref().is_some_and(|runner| {
                runner
                    .planter
                    .as_ref()
                    .is_some_and(planter_tasks::Attempt::input_sent)
            }) {
                return Err(invalid(format!(
                    "Planter interaction interrupted; the timer is still due. Check Roblox before restarting. {error}"
                )));
            }
            if run
                .runner
                .as_ref()
                .is_some_and(|runner| runner.collection.is_some())
            {
                self.log_event(
                    LogLevel::Warn,
                    Some(&session.account_id),
                    "Collection route interrupted",
                    &error.to_string(),
                );
                return self.finish_collection_detour(session, run);
            }
            let runner = run.runner.take().unwrap();
            if let Some(attempt) = runner.planter {
                let elapsed = run.now();
                planter_tasks::defer(&mut run.planter_retry_after, &attempt.job, elapsed);
            }
            let sequence = runner.effect.sequence;
            self.log_event(
                LogLevel::Warn,
                Some(&session.account_id),
                "Navigation retry",
                &error.to_string(),
            );
            run.next_effect = run.controller.tick(NavInput {
                now_ms: run.now(),
                event: NavEvent::Completed {
                    run_epoch: run.controller.run_epoch(),
                    sequence,
                    success: false,
                },
            });
        } else if run.runner.as_ref().is_some_and(|runner| {
            runner.planter.is_some() && !runner.batch_running && runner.operations.is_empty()
        }) {
            return self.finish_planter_detour(session, run);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::macro_bss;
    use planter_tasks::tests as planter_fixtures;

    mod kettle_plan;
    #[cfg(target_os = "macos")]
    mod shift_lock_runtime;

    fn run_at_owned_hive(slot: u8) -> (AutonomousRun, NavEffect) {
        run_at_owned_hive_for(slot, "Sunflower")
    }

    fn run_at_owned_hive_for(slot: u8, field: &str) -> (AutonomousRun, NavEffect) {
        run_at_owned_hive_in(slot, field, 7)
    }

    fn run_at_owned_hive_in(slot: u8, field: &str, window_id: u64) -> (AutonomousRun, NavEffect) {
        let mut controller = NavController::new(
            NavConfig {
                expected_window_id: window_id,
                fields: vec![field.into()],
                preferred_hive_slot: 3,
                observation_interval_ms: 1,
                ..NavConfig::default()
            },
            1,
            0,
        )
        .unwrap();
        controller.set_recovery_hive_slot(slot).unwrap();
        let observe = controller
            .tick(NavInput {
                now_ms: 0,
                event: NavEvent::Poll,
            })
            .unwrap();
        let frame = |sequence, timestamp_ns, owned| NavInput {
            now_ms: timestamp_ns,
            event: NavEvent::Frame {
                run_epoch: 1,
                sequence,
                frame: FreshWindowFrame {
                    window_id,
                    timestamp_ns,
                    observed_at_ms: timestamp_ns,
                    focused: true,
                    visible: true,
                    input_active: false,
                },
                scene: crate::services::macro_navigation::SceneObservation {
                    alive: true,
                    reset_anchor_confirmed: owned,
                    honey_prompt: owned,
                    ..Default::default()
                },
            },
        };
        let reset = controller.tick(frame(observe.sequence, 1, false)).unwrap();
        assert_eq!(reset.kind, NavEffectKind::Reset);
        let observe = controller
            .tick(NavInput {
                now_ms: 2,
                event: NavEvent::Completed {
                    run_epoch: 1,
                    sequence: reset.sequence,
                    success: true,
                },
            })
            .unwrap();
        let departure = controller.tick(frame(observe.sequence, 3, true)).unwrap();
        assert_eq!(controller.claimed_slot(), Some(slot));
        assert_eq!(
            departure.kind,
            NavEffectKind::RouteToField {
                field: field.into()
            }
        );
        (
            AutonomousRun {
                controller,
                profile: BssProfile {
                    automatic_navigation: true,
                    ..BssProfile::default()
                },
                options: cannon_options(false),
                calibration: MovementCalibration::default(),
                buff_tracker: BuffTracker::new(),
                movement_buffs: None,
                started: Instant::now(),
                runner: None,
                next_effect: None,
                last_progress: None,
                last_scene: None,
                last_frame_ns: 3,
                last_capture: None,
                previous_candidate: None,
                hive_reads: HiveReads::default(),
                known_hive_slot: Some(slot),
                slot_verified: true,
                spawn_anchor_confirmed: false,
                reset_anchor_confirmed: true,
                dimensions: planter_fixtures::DIMENSIONS,
                detour_serviced: false,
                collection_retry_after: HashMap::new(),
                planter_retry_after: HashMap::new(),
                interaction_prompt: false,
                planter_match: false,
                hotbar: hotbar::Clock::default(),
                active_hotbar: None,
            },
            departure,
        )
    }

    fn scheduled_detour(planter: bool) -> (AutonomousRun, Vec<Value>) {
        let (mut run, departure) = run_at_owned_hive(2);
        let records = if planter {
            let (job, records) = planter_fixtures::scenario("Pine Tree");
            let attempt =
                planter_tasks::Attempt::prepare(job, "account", &records, run.dimensions).unwrap();
            run.prepare_planter(departure, attempt).unwrap();
            records
        } else {
            let job = Collection {
                id: "feast".into(),
                name: "Beesmas Feast".into(),
                builtin: Some("feast".into()),
                enabled: true,
                ..Collection::default()
            };
            let records = vec![macro_bss::profile_record(
                "account",
                &BssProfile {
                    automatic_navigation: true,
                    collections: vec![job.clone()],
                    ..BssProfile::default()
                },
            )];
            run.prepare_collection(departure, job).unwrap();
            records
        };
        (run, records)
    }

    #[test]
    fn detour_edit_stops_old_cannon_travel_before_the_endpoint_interaction() {
        for planter in [false, true] {
            let (run, mut records) = scheduled_detour(planter);
            let runner = run.runner.as_ref().unwrap();
            assert!(
                runner
                    .operations
                    .iter()
                    .any(|op| matches!(op, Operation::Cannon { .. }))
            );
            assert!(
                runner
                    .collection
                    .as_ref()
                    .is_none_or(|attempt| !attempt.input_sent)
            );
            assert!(
                runner
                    .planter
                    .as_ref()
                    .is_none_or(|attempt| !attempt.input_sent())
            );

            let mut session = crate::services::monitor::tests::session_fixture("client");
            session.account_id = "account".into();
            let mut engine = MacroService::default();
            // This fixture cannot dispatch OS events. A required stop will
            // withdraw ownership and return the missing-adapter cleanup error.
            engine.set_library_path(PathBuf::from("/missing-sentra-test-engine"));
            engine.runtimes.insert(
                session.id.clone(),
                Runtime {
                    id: 42,
                    session: session.clone(),
                    program_id: "detour".into(),
                    task: "Detour".into(),
                    client_error: None,
                    verified_hive_slot: Some(2),
                    last_status: None,
                },
            );
            engine.autonomous.insert(session.id.clone(), run);

            let list = if planter { "planters" } else { "collections" };
            records[0]["profile"][list][0]["name"] = json!("Renamed visit");
            if planter {
                records[1]["template"]["name"] = json!("Renamed Ready crop");
            }
            assert!(engine.stop_changed_jobs(&records).is_ok());
            assert!(engine.has_bss_run(&session.id));

            if planter {
                records[1]["template"]["x"] = json!(5);
            } else {
                records[0]["profile"][list][0]["builtin"] = json!("clock");
            }
            assert!(
                engine.stop_changed_jobs(&records).is_err(),
                "obsolete detour was not stopped"
            );
            assert!(!engine.has_bss_run(&session.id));
            assert!(engine.pending_schedule_updates.is_empty());
        }
    }

    #[test]
    fn collection_retry_cannot_resurrect_after_a_committed_visit_edit() {
        for (field, change) in [
            ("builtin", json!("clock")),
            ("intervalMinutes", json!(15)),
            ("nextDueAt", json!(5)),
            ("enabled", json!(false)),
        ] {
            let mut engine = MacroService::default();
            let mut original = Vec::new();
            for (index, account) in ["account", "other"].into_iter().enumerate() {
                let (mut run, records) = scheduled_detour(false);
                let mut profile = ScheduleView::fixture(&records).profile().unwrap().unwrap();
                let mut another = profile.collections[0].clone();
                another.id = "dispenser".into();
                another.builtin = Some("honeydis".into());
                profile.collections.push(another);
                // The visit missed its prompt and has already finished. The
                // retry lives past the detour as the run returns to Gather.
                run.runner = None;
                for job in &profile.collections {
                    collection_tasks::defer(&mut run.collection_retry_after, job, 0);
                }
                let mut session = crate::services::monitor::tests::session_fixture(account);
                session.account_id = account.into();
                engine.runtimes.insert(
                    session.id.clone(),
                    Runtime {
                        id: index as u64 + 1,
                        session: session.clone(),
                        program_id: "gather".into(),
                        task: "Gather".into(),
                        client_error: None,
                        verified_hive_slot: Some(2),
                        last_status: None,
                    },
                );
                engine.autonomous.insert(session.id, run);
                original.push(macro_bss::profile_record(account, &profile));
            }
            let due = |engine: &MacroService, records: &[Value], account: &str, index: usize| {
                let live = ScheduleView {
                    account_id: account,
                    records,
                    pending_updates: &[],
                }
                .profile()
                .unwrap()
                .unwrap();
                let run = &engine.autonomous[account];
                collection_tasks::due(
                    std::slice::from_ref(&live.collections[index]),
                    10,
                    1,
                    &run.collection_retry_after,
                )
                .is_some()
            };
            let save = |engine: &mut MacroService, next: &[Value], saved: &mut Vec<Value>| {
                engine
                    .save_with_schedule_guard(next, || {
                        *saved = next.to_vec();
                        Ok(())
                    })
                    .unwrap();
            };

            let mut saved = original.clone();
            let mut renamed = original.clone();
            renamed[0]["profile"]["collections"][0]["name"] = json!("Renamed visit");
            save(&mut engine, &renamed, &mut saved);
            assert!(!due(&engine, &saved, "account", 0), "renames keep backoff");

            let mut edited = renamed.clone();
            edited[0]["profile"]["collections"][0][field] = change;
            assert!(
                engine
                    .save_with_schedule_guard(&edited, || {
                        Err(AppError::Internal("fixture write failed".into()))
                    })
                    .is_err()
            );
            assert!(
                !due(&engine, &saved, "account", 0),
                "failed writes keep backoff"
            );

            // Both writes can occur before the next safe Gather boundary. A
            // transient mismatch in due() is not enough to retire the retry.
            save(&mut engine, &edited, &mut saved);
            save(&mut engine, &original, &mut saved);
            assert!(
                !due(&engine, &saved, "account", 1),
                "unrelated visit lost backoff"
            );
            assert!(
                !due(&engine, &saved, "other", 0),
                "other account lost backoff"
            );
            assert!(
                due(&engine, &saved, "account", 0),
                "reverting {field} revived retired backoff"
            );
        }
    }

    #[test]
    fn detour_pause_after_native_release_cancels_unverified_timer_credit() {
        use planter_tasks::Check::Result;
        for planter in [false, true] {
            for awaiting_batch_completion in [true, false] {
                let (mut run, records) = scheduled_detour(planter);
                let saved = ScheduleView::fixture(&records);
                let dimensions = run.dimensions;
                let runner = run.runner.as_mut().unwrap();
                runner.batch_running = awaiting_batch_completion;
                // When the watchdog already saw native completion, Pause can
                // arrive between the first and second post-release frames.
                let streak = u8::from(!awaiting_batch_completion);
                let verify = if let Some(attempt) = runner.planter.as_mut() {
                    assert!(
                        attempt
                            .authorize_input(saved, dimensions, || true)
                            .is_some()
                    );
                    Operation::PlanterCheck {
                        stage: Result,
                        checks: streak,
                        streak,
                    }
                } else {
                    runner.collection.as_mut().unwrap().input_sent = true;
                    Operation::CollectionVerify {
                        checks: streak,
                        streak,
                    }
                };
                runner.operations = VecDeque::from([verify]);

                assert!(
                    !runner
                        .pause_interaction(true, || panic!("native input is already released"))
                        .unwrap()
                );
                assert!(
                    runner.operations.is_empty(),
                    "Pause left the timer verification armed"
                );
                if let Some(attempt) = runner.planter.as_mut() {
                    assert!(attempt.interrupted());
                    assert!(attempt.confirm_result(saved, dimensions, || true).is_err());
                } else {
                    assert!(!runner.collection.as_ref().unwrap().verified_attempt);
                }
            }
        }
    }

    #[test]
    fn gather_shift_lock_taps_once_then_requires_fresh_enabled_evidence() {
        let gather = ShiftLockCheck::Gather {
            reads_after_tap: None,
        };
        assert_eq!(gather.observe(true), ShiftLockStep::Ready);
        let ShiftLockStep::Tap(mut pending) = gather.observe(false) else {
            panic!("expected one opt-in Shift tap");
        };
        assert!(pending.after_tap());
        assert_eq!(pending.observe(true), ShiftLockStep::Ready);
        for _ in 1..GATHER_SHIFT_LOCK_READS {
            let ShiftLockStep::Observe(next) = pending.observe(false) else {
                panic!("missing icon cannot authorize another Shift tap or gather");
            };
            pending = next;
        }
        assert!(matches!(pending.observe(false), ShiftLockStep::Failed(_)));

        let travel = ShiftLockCheck::Travel { taps: 0 };
        assert_eq!(travel.observe(false), ShiftLockStep::Ready);
        assert_eq!(
            travel.observe(true),
            ShiftLockStep::Tap(ShiftLockCheck::Travel { taps: 1 })
        );
    }

    #[test]
    fn paused_shift_tap_is_released_without_replay_or_accepting_old_evidence() {
        let (mut run, departure) = run_at_owned_hive_for(2, "Pine Tree");
        run.prepare(departure, "account", &[], (80, 60)).unwrap();
        let runner = run.runner.as_mut().unwrap();
        let pending = ShiftLockCheck::Gather {
            reads_after_tap: Some(0),
        };
        runner.operations.push_front(Operation::Gather {
            actions: wait_actions(1),
            moving: false,
            hotbar: None,
            shift_lock: Some(pending),
        });
        runner.batch_running = true;
        let mut stopped = false;
        assert!(
            runner
                .pause_interaction(false, || {
                    stopped = true;
                    Ok(())
                })
                .unwrap()
        );
        assert!(stopped && !runner.batch_running);
        assert!(!runner.take_ready_checkpoint(3, Some(Instant::now()), true, false));
        assert!(!runner.take_ready_checkpoint(4, Some(Instant::now()), false, false));
        assert!(runner.take_ready_checkpoint(5, Some(Instant::now()), true, false));
        assert_eq!(
            runner
                .operations
                .front()
                .and_then(Operation::shift_lock_check),
            Some(pending)
        );
        assert!(matches!(pending.observe(false), ShiftLockStep::Observe(_)));
    }

    #[test]
    fn loading_between_batches_cannot_advance_movement_or_spend_prompt_checks() {
        let (mut run, departure) = run_at_owned_hive_for(2, "Pine Tree");
        run.prepare(departure, "account", &[], (80, 60)).unwrap();
        let runner = run.runner.as_mut().unwrap();
        let fresh = Some(Instant::now());
        runner.finish_batch_at(4);

        assert!(matches!(
            runner.operations.front(),
            Some(Operation::ShiftLock(ShiftLockCheck::Travel { taps: 0 }))
        ));
        assert!(!runner.take_ready_checkpoint(5, fresh, false, false));
        assert!(matches!(
            runner.operations.front(),
            Some(Operation::ShiftLock(ShiftLockCheck::Travel { taps: 0 }))
        ));
        assert!(!runner.take_ready_checkpoint(5, fresh, true, false));
        assert!(runner.take_ready_checkpoint(6, fresh, true, false));

        runner.operations = VecDeque::from([Operation::PlanterCheck {
            stage: planter_tasks::Check::Result,
            checks: 3,
            streak: 1,
        }]);
        assert!(!runner.take_ready_checkpoint(7, fresh, false, false));
        assert!(matches!(
            runner.operations.front(),
            Some(Operation::PlanterCheck {
                stage: planter_tasks::Check::Result,
                checks: 3,
                streak: 0,
            })
        ));

        runner.operations.clear();
        assert!(!runner.take_ready_checkpoint(8, fresh, false, false));
        assert!(runner.take_ready_checkpoint(9, fresh, true, false));
    }

    #[test]
    fn unreadable_world_can_only_reach_reset_checks_or_park_a_visible_cannon_cue() {
        let (mut run, departure) = run_at_owned_hive_for(2, "Pine Tree");
        run.prepare(departure, "account", &[], (80, 60)).unwrap();
        let runner = run.runner.as_mut().unwrap();
        let fresh = Some(Instant::now());
        runner.operations = VecDeque::from([Operation::Respawn {
            probe_after_ms: 0,
            health: ResetHealth::Unseen,
        }]);
        assert!(runner.take_ready_checkpoint(4, fresh, false, false));
        runner.operations = VecDeque::from([Operation::ResetAnchor { previous: None }]);
        assert!(runner.take_ready_checkpoint(5, fresh, false, false));

        runner.operations = VecDeque::from([Operation::RouteSection(vec![])]);
        runner.confirmed_cannon = Some(CannonSearch {
            streak: 2,
            ..Default::default()
        });
        assert!(!runner.take_ready_checkpoint(6, fresh, false, false));
        assert!(runner.confirmed_cannon.is_none());
        assert!(runner.take_ready_checkpoint(7, fresh, false, true));
        let Some(Operation::Cannon { search }) = runner.operations.front_mut() else {
            panic!("The missing third read must restart cannon confirmation");
        };
        assert_eq!(search.observe(false, true), CannonStep::CheckAgain);
        assert_eq!(search.right_steps, 0);
        assert_eq!(search.left_steps, 0);
    }

    #[test]
    fn returning_from_loading_restarts_the_motion_comparison() {
        let mut live_frame = planter_fixtures::frame(1, false, false);
        let loading = vision::detect(&live_frame, false).unwrap();
        let width = live_frame.width as usize;
        for (i, pixel) in live_frame
            .pixels
            .as_chunks_mut::<4>()
            .0
            .iter_mut()
            .enumerate()
        {
            let shade = if (i % width / 4 + i / width / 4).is_multiple_of(2) {
                64
            } else {
                192
            };
            pixel.copy_from_slice(&[shade, shade, shade, 255]);
        }
        let live = vision::detect(&live_frame, false).unwrap();
        assert!(!loading.world_visible);
        assert!(live.world_visible);
        assert!(
            live.progress_signature
                .difference(&loading.progress_signature)
                .unwrap()
                > 0.01
        );

        let mut previous = None;
        let now = Instant::now();
        assert_eq!(sample_motion(&mut previous, &live, now, true), None);
        assert!(previous.is_some());
        assert_eq!(
            sample_motion(
                &mut previous,
                &loading,
                now + Duration::from_millis(50),
                true
            ),
            None
        );
        assert!(
            previous.is_none(),
            "loading clears even the fast cannon baseline"
        );
        let back = now + Duration::from_millis(100);
        assert_eq!(sample_motion(&mut previous, &live, back, true), None);
        assert_eq!(
            sample_motion(
                &mut previous,
                &live,
                back + Duration::from_millis(200),
                true
            ),
            Some(0.0)
        );
    }

    #[test]
    fn planter_detours_use_all_field_paths_from_the_owned_not_preferred_slot() {
        for &field in crate::services::macro_bss::FIELDS {
            let (mut run, departure) = run_at_owned_hive(5);
            let (job, records) = planter_fixtures::scenario(field);
            let attempt =
                planter_tasks::Attempt::prepare(job, "account", &records, run.dimensions).unwrap();
            let context = RouteContext {
                hive_slot: 5,
                hive_bees: 35,
                move_method: MoveMethod::Cannon,
            };
            let expected = route_sections(
                routes::compile_route(RouteKind::Field, field, context).unwrap(),
                context,
            )
            .unwrap();
            run.prepare_planter(departure.clone(), attempt).unwrap();
            assert!(run.detour_serviced);
            let mut runner = run.runner.take().unwrap();
            assert_eq!(runner.effect.sequence, departure.sequence);
            assert_eq!(runner.planter.as_ref().unwrap().job.field, field);
            assert!(matches!(
                runner.operations.pop_front(),
                Some(Operation::ShiftLock { .. })
            ));
            assert!(matches!(
                runner.operations.pop_front(),
                Some(Operation::Batch(_, false))
            ));
            for step in expected {
                match (step, runner.operations.pop_front()) {
                    (Operation::RouteSection(expected), Some(Operation::RouteSection(actual))) => {
                        assert_eq!(expected, actual)
                    }
                    (Operation::Cannon { .. }, Some(Operation::Cannon { .. })) => {}
                    _ => panic!("Unexpected planter route for {field}"),
                }
            }
            assert!(matches!(
                runner.operations.pop_front(),
                Some(Operation::PlanterCheck {
                    stage: planter_tasks::Check::Ready,
                    checks: 0,
                    streak: 0
                })
            ));
            assert!(runner.operations.is_empty());
        }
    }

    #[test]
    fn collection_detours_use_the_owned_slot_and_gate_e_for_every_bundled_route() {
        for slot in 1..=6 {
            for method in [MoveMethod::Walk, MoveMethod::Cannon] {
                for bees in [25, 26] {
                    for key in crate::services::macro_bss::BUILTIN_COLLECTION_KEYS {
                        let (mut run, departure) = run_at_owned_hive(slot);
                        run.known_hive_slot = Some(3);
                        run.options.move_method = method;
                        run.options.bee_count = bees;
                        let context = RouteContext {
                            hive_slot: slot,
                            hive_bees: bees,
                            move_method: method,
                        };
                        let expected = route_sections(
                            routes::compile_route(RouteKind::Collect, key, context).unwrap(),
                            context,
                        )
                        .unwrap();
                        let job = Collection {
                            builtin: Some(key.into()),
                            enabled: true,
                            ..Collection::default()
                        };
                        run.prepare_collection(departure.clone(), job).unwrap();
                        assert!(run.detour_serviced);
                        let mut runner = run.runner.take().unwrap();
                        assert_eq!(runner.effect.sequence, departure.sequence);
                        assert!(matches!(
                            runner.operations.pop_front(),
                            Some(Operation::ShiftLock { .. })
                        ));
                        assert!(matches!(
                            runner.operations.pop_front(),
                            Some(Operation::Batch(_, false))
                        ));
                        let mut cannon = false;
                        for step in expected {
                            match (step, runner.operations.pop_front()) {
                                (
                                    Operation::RouteSection(expected),
                                    Some(Operation::RouteSection(steps)),
                                ) => {
                                    assert_eq!(expected, steps, "{key} from hive {slot}");
                                    let mut batches =
                                        lower_steps(steps, context, &run.calibration).unwrap();
                                    let Some(Operation::Batch(actions, _)) = batches.pop_front()
                                    else {
                                        panic!("{key} has an empty route section");
                                    };
                                    assert!(batches.is_empty());
                                    let interaction =
                                        route_interaction_window(&actions, cannon, false)
                                            .unwrap_or_else(|error| {
                                                panic!("{key} from hive {slot}: {error}")
                                            });
                                    assert_eq!(interaction.is_some(), cannon);
                                    cannon = false;
                                }
                                (Operation::Cannon { .. }, Some(Operation::Cannon { .. })) => {
                                    cannon = true
                                }
                                _ => panic!("Unexpected collection route for {key}"),
                            }
                        }
                        assert!(!cannon);
                        assert!(matches!(
                            runner.operations.pop_front(),
                            Some(Operation::CollectionPrompt {
                                checks: 0,
                                streak: 0
                            })
                        ));
                        assert!(runner.operations.is_empty());
                    }
                }
            }
        }
    }

    #[test]
    fn all_field_and_return_branches_preserve_their_authored_interactions() {
        let calibration = MovementCalibration::default();
        for &field in crate::services::macro_bss::FIELDS {
            for slot in 1..=6 {
                // The authored return branches change at 12 and 25 bees.
                for bees in [11, 12, 24, 25] {
                    for method in [MoveMethod::Walk, MoveMethod::Cannon] {
                        let context = RouteContext {
                            hive_slot: slot,
                            hive_bees: bees,
                            move_method: method,
                        };
                        for kind in [RouteKind::Field, RouteKind::Return] {
                            let returning = kind == RouteKind::Return;
                            let steps = routes::compile_route(kind, field, context).unwrap();
                            let mut cannon = false;
                            let mut shortcuts = 0;
                            for operation in lower_steps(steps, context, &calibration).unwrap() {
                                match operation {
                                    Operation::Cannon { .. } => {
                                        assert!(!cannon);
                                        cannon = true;
                                    }
                                    Operation::Batch(actions, _) => {
                                        let interaction =
                                            route_interaction_window(&actions, cannon, returning)
                                                .unwrap_or_else(|error| {
                                                    panic!("{kind:?}/{field}/{context:?}: {error}")
                                                });
                                        shortcuts += usize::from(!cannon && interaction.is_some());
                                        cannon = false;
                                    }
                                    _ => panic!("Unexpected operation for {kind:?}/{field}"),
                                }
                            }
                            assert!(!cannon, "Missing cannon launch for {field}/{context:?}");
                            let uses_shortcut = returning
                                && (matches!(field, "Bamboo" | "Blue Flower")
                                    || (bees >= 12 && matches!(field, "Pineapple" | "Stump"))
                                    || (bees >= 25
                                        && field == "Pine Tree"
                                        && method == MoveMethod::Cannon));
                            assert_eq!(
                                shortcuts,
                                usize::from(uses_shortcut),
                                "{kind:?}/{field}/{context:?}"
                            );
                        }
                    }
                }
            }
        }
    }

    #[test]
    fn collection_endpoint_frames_and_pause_cannot_reuse_an_interaction() {
        let (mut run, departure) = run_at_owned_hive(2);
        run.prepare_collection(
            departure,
            Collection {
                builtin: Some("honeydis".into()),
                ..Collection::default()
            },
        )
        .unwrap();
        let runner = run.runner.as_mut().unwrap();
        runner.batch_running = true;
        assert!(!runner.is_after_batch(run.last_frame_ns + 1));
        assert!(
            !runner
                .pause_interaction(false, || panic!("Travel can pause normally"))
                .unwrap()
        );

        runner.collection.as_mut().unwrap().input_sent = true;
        runner.operations = VecDeque::from([Operation::CollectionVerify {
            checks: 0,
            streak: 0,
        }]);
        assert!(
            !runner
                .pause_interaction(true, || panic!("The batch already released input"))
                .unwrap()
        );
        assert!(runner.pause_interaction(false, || Ok(())).unwrap());
        assert!(!runner.batch_running);
        assert!(
            runner.operations.is_empty(),
            "interrupted input cannot advance the timer"
        );
        assert!(!runner.take_checkpoint_frame(run.last_frame_ns, Some(Instant::now())));
        assert!(runner.take_checkpoint_frame(run.last_frame_ns + 1, Some(Instant::now())));
        assert!(!runner.take_checkpoint_frame(run.last_frame_ns + 1, Some(Instant::now())));
    }

    #[cfg(target_os = "macos")]
    fn cannon_at_detour_endpoint() -> vision::CapturedFrame {
        let mut frame = vision::synthetic_cannon_frame(4, 1);
        let e = include_bytes!("../../../../native/macro/navigation-assets/rev-press-e.rgba");
        for (index, &[r, g, b, a]) in e.as_chunks::<4>().0.iter().enumerate() {
            let offset = ((40 + index / 10) * frame.width as usize + 359 + index % 10) * 4;
            frame.pixels[offset..][..4].copy_from_slice(&[b, g, r, a]);
        }
        // Keep the upper HUD intact and make the world crop independently alive.
        for (index, pixel) in frame.pixels.as_chunks_mut::<4>().0.iter_mut().enumerate() {
            let (x, y) = (index % frame.width as usize, index / frame.width as usize);
            if y >= 120 {
                *pixel = if (x / 19 + y / 13) % 2 == 0 {
                    [68, 146, 62, 255]
                } else {
                    [204, 124, 62, 255]
                };
            }
        }
        frame
    }

    #[cfg(target_os = "macos")]
    fn erase_cannon_label(frame: &mut vision::CapturedFrame) {
        let stride = frame.width as usize * 4;
        let blue: [u8; 4] = frame.pixels[35 * stride + 374 * 4..][..4]
            .try_into()
            .unwrap();
        for y in 35..=55 {
            for pixel in frame.pixels[y * stride + 374 * 4..y * stride + 478 * 4]
                .as_chunks_mut::<4>()
                .0
            {
                *pixel = blue;
            }
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn the_full_red_cannon_banner_vetoes_e_at_a_collection_endpoint() {
        let mut frame = cannon_at_detour_endpoint();
        assert!(vision::detect_cannon_hud(&frame).unwrap().cannon.is_some());
        assert!(
            macro_collection_vision::detect(&frame)
                .unwrap()
                .prompt
                .is_some()
        );
        let scene = vision::detect_hive_hud(&frame).unwrap();
        assert!(scene.world_visible);
        assert!(
            collection_prompt_is_available(&scene),
            "the old glyph-only scan missed the cannon"
        );
        assert!(!matches_collection_endpoint(&frame, &scene).unwrap());

        // Generic E and the same blue geometry without the exact label do
        // not identify a cannon or disqualify a collection prompt.
        erase_cannon_label(&mut frame);
        let scene = vision::detect_hive_hud(&frame).unwrap();
        assert!(vision::detect_cannon_hud(&frame).unwrap().cannon_brake);
        assert!(matches_collection_endpoint(&frame, &scene).unwrap());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn the_full_red_cannon_banner_vetoes_ready_and_result_at_a_planter_endpoint() {
        use planter_tasks::Check::{Ready, Result};
        let (job, records) = planter_fixtures::scenario("Clover");
        let frame_with_crop = |stage| {
            let mut frame = cannon_at_detour_endpoint();
            let crop = planter_fixtures::frame(4, stage == Ready, stage == Result);
            let stride = frame.width as usize * 4;
            for (y, row) in crop
                .pixels
                .chunks_exact(crop.width as usize * 4)
                .enumerate()
            {
                frame.pixels[y * stride..][..row.len()].copy_from_slice(row);
            }
            frame
        };
        let mut ready = frame_with_crop(Ready);
        let dimensions = (ready.width, ready.height);
        let mut attempt =
            planter_tasks::Attempt::prepare(job, "account", &records, dimensions).unwrap();
        let matches = |attempt: &planter_tasks::Attempt, stage, frame: &vision::CapturedFrame| {
            let scene = vision::detect(frame, false).unwrap();
            assert!(scene.world_visible && scene.cannon.is_none());
            assert!(
                macro_collection_vision::detect(frame)
                    .unwrap()
                    .prompt
                    .is_some()
            );
            attempt.matches(stage, &scene, frame)
        };

        assert!(vision::detect_cannon_hud(&ready).unwrap().cannon.is_some());
        let ready_at_cannon = matches(&attempt, Ready, &ready);
        erase_cannon_label(&mut ready);
        assert!(
            matches(&attempt, Ready, &ready),
            "a cue alone is not a veto"
        );
        assert!(
            attempt
                .authorize_input(ScheduleView::fixture(&records), dimensions, || true)
                .is_some()
        );

        let mut result = frame_with_crop(Result);
        let result_at_cannon = matches(&attempt, Result, &result);
        erase_cannon_label(&mut result);
        assert!(matches(&attempt, Result, &result));
        assert_eq!((ready_at_cannon, result_at_cannon), (false, false));
    }

    #[test]
    fn planter_checks_ignore_stale_or_in_batch_frames_and_pause_never_replays_input() {
        use planter_tasks::Check::{Ready, Result};
        let (mut run, departure) = run_at_owned_hive(5);
        let (job, records) = planter_fixtures::scenario("Clover");
        let attempt =
            planter_tasks::Attempt::prepare(job, "account", &records, run.dimensions).unwrap();
        run.prepare_planter(departure, attempt).unwrap();
        let runner = run.runner.as_mut().unwrap();
        runner.operations = VecDeque::from([runner.operations.pop_back().unwrap()]);
        let scene = planter_fixtures::scene();
        let fresh = Some(Instant::now());
        let old = Some(Instant::now() - Duration::from_secs(2));
        assert!(!runner.matches_planter_frame(&scene, &planter_fixtures::frame(3, true, false)));
        assert!(!runner.take_checkpoint_frame(4, old));
        assert!(runner.matches_planter_frame(&scene, &planter_fixtures::frame(4, true, false)));
        assert!(runner.take_checkpoint_frame(4, fresh));
        assert!(!runner.take_checkpoint_frame(4, fresh));
        let gate = collection_tasks::observe(0, 0, true);
        assert_eq!(
            gate,
            collection_tasks::Gate::Wait {
                checks: 1,
                streak: 1
            }
        );
        assert!(runner.matches_planter_frame(&scene, &planter_fixtures::frame(5, true, false)));
        assert!(runner.take_checkpoint_frame(5, fresh));
        assert_eq!(
            collection_tasks::observe(1, 1, true),
            collection_tasks::Gate::Ready
        );
        let attempt = runner.planter.as_mut().unwrap();
        assert!(
            attempt
                .authorize_input(ScheduleView::fixture(&records), run.dimensions, || true)
                .is_some()
        );
        assert!(!attempt.matches(Ready, &scene, &planter_fixtures::frame(6, true, false)));
        runner.batch_running = true;
        runner.operations = VecDeque::from([Operation::PlanterCheck {
            stage: Result,
            checks: 1,
            streak: 1,
        }]);
        assert!(!runner.matches_planter_frame(&scene, &planter_fixtures::frame(6, false, true)));
        assert!(!runner.take_checkpoint_frame(6, fresh));
        assert!(runner.pause_interaction(false, || Ok(())).unwrap());
        run.invalidate_pending_confirmations();
        let runner = run.runner.as_mut().unwrap();
        assert!(!runner.batch_running);
        assert!(
            runner.operations.is_empty(),
            "an interrupted batch loses its Result checkpoint"
        );
        assert!(!runner.matches_planter_frame(&scene, &planter_fixtures::frame(5, false, true)));
        assert!(!runner.matches_planter_frame(&scene, &planter_fixtures::frame(7, false, true)));
        let attempt = runner.planter.as_mut().unwrap();
        assert!(attempt.interrupted() && !attempt.confirmed());
        assert!(!attempt.matches(Result, &scene, &planter_fixtures::frame(8, false, true)));
        assert!(
            attempt
                .confirm_result(ScheduleView::fixture(&records), run.dimensions, || true)
                .is_err()
        );
        assert!(
            attempt
                .authorize_input(ScheduleView::fixture(&records), run.dimensions, || true)
                .is_none()
        );
    }

    #[test]
    fn pausing_a_submitted_claim_stops_the_batch_instead_of_replaying_e() {
        let mut runner = Runner {
            effect: NavEffect {
                run_epoch: 1,
                sequence: 2,
                kind: NavEffectKind::ClaimPress,
            },
            operations: VecDeque::from([Operation::ClaimPress]),
            batch_running: false,
            shift_lock_gather_playing: false,
            expects_movement: false,
            frame_floor_ns: 0,
            movement_by_action: Vec::new(),
            hive_search_moving: false,
            cannon_watch_from: None,
            confirmed_cannon: None,
            route_interaction_window: None,
            collection: None,
            planter: None,
        };
        assert!(runner.at_hive_checkpoint());
        assert!(
            !runner
                .pause_interaction(false, || panic!("not submitted"))
                .unwrap()
        );
        runner.operations.clear();
        runner.batch_running = true;
        assert!(!runner.at_hive_checkpoint());
        let mut stopped = false;
        assert!(
            runner
                .pause_interaction(false, || {
                    stopped = true;
                    Ok(())
                })
                .unwrap()
        );
        assert!(stopped && !runner.batch_running && runner.operations.is_empty());
    }

    #[test]
    fn authored_route_interactions_keep_their_steps_and_cannot_resume_at_a_held_e() {
        let mut actions = camera_taps(54, 2);
        let press_index = actions.len() as u32;
        actions.extend(hive_interaction_actions(0));
        actions.extend(wait_actions(250));
        let release_index = press_index + 2;
        assert!(route_interaction_window(&actions, false, false).is_err());

        let (mut run, departure) = run_at_owned_hive(2);
        run.prepare(departure, "account", &[], (80, 60)).unwrap();
        let runner = run.runner.as_mut().unwrap();
        runner.batch_running = true;
        let mut status = Status::unavailable(1, 42);
        status.state = 2;
        runner.route_interaction_window = route_interaction_window(&actions, true, false).unwrap();
        assert!(runner.paused_during_route_interaction(&status));
        runner.route_interaction_window = route_interaction_window(&actions, false, true).unwrap();
        assert!(!runner.paused_during_route_interaction(&status));
        for index in press_index..=release_index {
            status.index = index;
            assert!(runner.paused_during_route_interaction(&status));
        }
        status.index = release_index + 1;
        assert!(!runner.paused_during_route_interaction(&status));
    }

    #[test]
    fn claim_reads_ownership_after_e_release_without_changing_conversion() {
        let claim = hive_interaction_actions(0);
        assert_eq!(claim.len(), 3);
        assert_eq!((claim[0].kind.as_str(), claim[0].key), ("keyDown", 8));
        assert_eq!(claim[1].duration_ms, 100);
        assert_eq!((claim[2].kind.as_str(), claim[2].key), ("keyUp", 8));
        assert_eq!(hive_interaction_actions(500)[3].duration_ms, 500);
    }

    #[test]
    fn claim_reapproach_prepares_only_the_original_pad_depth_walk() {
        let (mut run, departure) = run_at_owned_hive(2);
        run.previous_candidate = Some(2);
        let effect = |slot| NavEffect {
            kind: NavEffectKind::ClaimReapproach { slot },
            ..departure.clone()
        };
        assert!(run.prepare(effect(3), "account", &[], (80, 60)).is_err());
        run.prepare(effect(2), "account", &[], (80, 60)).unwrap();
        let runner = run.runner.as_ref().unwrap();
        assert_eq!(run.previous_candidate, Some(2));
        assert_eq!(runner.operations.len(), 1);
        let Some(Operation::RouteSection(steps)) = runner.operations.front() else {
            panic!("expected a same-pad walk, not another interaction");
        };
        assert_eq!(steps, &routes::spawn_to_hive_steps(2).unwrap()[..2]);
        let mut ops = lower_steps(steps.clone(), run.context(), &run.calibration).unwrap();
        let Some(Operation::Batch(actions, true)) = ops.pop_front() else {
            panic!("expected one movement-only batch");
        };
        assert!(ops.is_empty());
        let keys: Vec<_> = actions
            .iter()
            .filter(|action| matches!(action.kind.as_str(), "keyDown" | "keyUp"))
            .map(|action| (action.kind.as_str(), action.key))
            .collect();
        assert_eq!(
            keys,
            [
                ("keyDown", 26),
                ("keyUp", 26),
                ("keyDown", 22),
                ("keyUp", 22)
            ]
        );
    }

    #[test]
    fn native_stops_and_incomplete_cleanup_do_not_authorize_recovery_input() {
        let mut status = Status::unavailable(1, 42);
        assert!(native_navigation_error(&status, false).is_some());
        status.state = 4;
        assert!(native_navigation_error(&status, true).is_some());
        // Intentional prompt intercepts clear batch_running before Stop.
        assert!(native_navigation_error(&status, false).is_none());
        status.state = 3;
        status.keys = 1;
        assert!(native_navigation_error(&status, true).is_some());
        status.keys = 0;
        status.buttons = 1;
        assert!(native_navigation_error(&status, true).is_some());
        status.buttons = 0;
        assert!(native_navigation_error(&status, true).is_none());
    }
    #[test]
    fn gathering_deadline_accounts_for_each_frame_check() {
        let mut program = camera_program(vec![Action {
            duration_ms: 1000,
            ..Action::default()
        }]);
        let plain_deadline = gather_deadline(&program).unwrap();
        for _ in 0..40 {
            program.actions.push(Action {
                kind: "ifImage".into(),
                template_id: 1,
                ..Action::default()
            });
        }
        assert_eq!(gather_deadline(&program).unwrap(), plain_deadline + 40_000);
    }
    fn cannon_options(fast_pine_return: bool) -> NavigationSettings {
        NavigationSettings {
            enabled: true,
            preferred_hive_slot: 3,
            bee_count: 35,
            max_resets: 5,
            move_method: MoveMethod::Cannon,
            fast_pine_return,
            claim_method: ClaimMethod::PreferredFirst,
        }
    }
    #[test]
    fn cannon_departure_does_not_silently_enable_fast_pine_return() {
        let options = cannon_options(false);
        let outward = selected_route_context(options, Some(5), RouteKind::Field, "Pine Tree");
        assert_eq!(outward.hive_slot, 5);
        assert_eq!(outward.move_method, MoveMethod::Cannon);
        assert!(
            routes::compile_route(RouteKind::Field, "pinetree", outward)
                .unwrap()
                .contains(&RouteStep::CheckpointCannon)
        );
        let slow = selected_route_context(options, Some(5), RouteKind::Return, "Pine Tree");
        assert_eq!(slow.move_method, MoveMethod::Walk);
        assert!(
            !routes::compile_route(RouteKind::Return, "pinetree", slow)
                .unwrap()
                .iter()
                .any(|step| matches!(step, RouteStep::Tap { key: 225 }))
        );
        let fast = selected_route_context(
            cannon_options(true),
            Some(5),
            RouteKind::Return,
            "Pine Tree",
        );
        assert_eq!(fast.move_method, MoveMethod::Cannon);
        assert_eq!(
            routes::compile_route(RouteKind::Return, "pinetree", fast)
                .unwrap()
                .iter()
                .filter(|step| matches!(step, RouteStep::Tap { key: 225 }))
                .count(),
            2
        );
        let walking = NavigationSettings {
            move_method: MoveMethod::Walk,
            ..cannon_options(true)
        };
        assert_eq!(
            selected_route_context(walking, Some(5), RouteKind::Return, "Pine Tree").move_method,
            MoveMethod::Walk
        );
    }
    #[test]
    fn cannon_approach_keeps_the_source_entry_and_releases_before_inspection() {
        let context = RouteContext {
            hive_slot: 3,
            hive_bees: 35,
            move_method: MoveMethod::Cannon,
        };
        let calibration = MovementCalibration {
            key_delay_ms: 0,
            ..MovementCalibration::default()
        };
        let actions = cannon_approach_actions(context, &calibration).unwrap();
        let mut elapsed = 0;
        let mut space_down = None;
        let mut held = HashSet::new();
        let mut longest_right_wait = 0;
        let mut right_wait = 0;
        for action in actions {
            if action.kind == "keyDown" {
                assert!(held.insert(action.key));
                if action.key == 44 {
                    space_down = Some(elapsed);
                }
            }
            if action.kind == "keyUp" {
                assert!(held.remove(&action.key));
                if action.key == 44 {
                    assert_eq!(elapsed - space_down.unwrap(), 100);
                }
            }
            let duration = action.duration_ms + action.delay_ms;
            if held.contains(&7) {
                right_wait += duration;
                longest_right_wait = longest_right_wait.max(right_wait);
            } else {
                right_wait = 0;
            }
            elapsed += duration;
        }
        assert!(held.is_empty());
        assert_eq!(longest_right_wait, 350);
        assert_eq!(elapsed, 100 + 250 + 188 + CANNON_SETTLE_MS);
    }

    #[test]
    fn cannon_search_checks_between_calibrated_strides_and_backtracks_without_a_hit() {
        let mut search = CannonSearch::default();
        assert_eq!(search.observe(false, false), CannonStep::Approach);
        for (key, count) in [
            (7, CANNON_RIGHT_STEPS),
            (4, CANNON_RIGHT_STEPS + CANNON_LEFT_MARGIN_STEPS),
        ] {
            for _ in 0..count {
                assert_eq!(search.observe(false, false), CannonStep::Stride(key));
            }
            for (speed, walk_ms) in [(16.0, 375), (32.0, 188), (60.0, 100)] {
                let actions = cannon_stride_actions(
                    key,
                    &MovementCalibration {
                        speed_studs_per_second: speed,
                        key_delay_ms: 0,
                        ..MovementCalibration::default()
                    },
                )
                .unwrap();
                let shape: Vec<_> = actions
                    .iter()
                    .map(|action| (action.kind.as_str(), action.key, action.duration_ms))
                    .collect();
                assert_eq!(shape[0], ("keyDown", key, 0));
                let release = shape.len() - 2;
                assert_eq!(
                    shape[release..],
                    [("keyUp", key, 0), ("wait", 0, CANNON_SETTLE_MS)]
                );
                let mut held_ms = 0;
                for &(kind, key, duration) in &shape[1..release] {
                    assert_eq!((kind, key), ("wait", 0));
                    held_ms += duration;
                }
                assert_eq!(held_ms, walk_ms);
            }
        }
        assert_eq!(search.observe(false, false), CannonStep::Missing);
    }

    #[test]
    fn the_hive_departure_and_cannon_jump_are_protected_from_generic_hud_braking() {
        let (mut run, effect) = run_at_owned_hive_for(2, "Pine Tree");
        let context = run.context();
        let calibration = run.calibration;
        run.prepare(effect, "account", &[], (80, 60)).unwrap();
        let runner = run.runner.as_mut().unwrap();
        runner.operations.clear();
        runner.operations.push_back(Operation::Cannon {
            search: CannonSearch::default(),
        });
        let mut ramp =
            lower_steps(routes::ramp_steps(context).unwrap(), context, &calibration).unwrap();
        let Some(Operation::Batch(ramp, true)) = ramp.pop_front() else {
            panic!("expected one continuous authored ramp");
        };
        let approach = cannon_approach_actions(context, &calibration).unwrap();
        let mut status = Status::unavailable(1, 7);
        status.state = 1;
        for (actions, is_ramp) in [(&ramp, true), (&approach, false)] {
            runner.batch_running = true;
            let boundary = cannon_watch_cursor(actions, is_ramp).unwrap();
            runner.cannon_watch_from = Some(boundary);
            let protected = &actions[..boundary as usize];
            if is_ramp {
                let last = protected.last().unwrap();
                assert_eq!((last.kind.as_str(), last.key), ("keyUp", 26));
            } else {
                assert!(protected.iter().any(|a| a.kind == "keyUp" && a.key == 44));
                assert_eq!(
                    (
                        actions[boundary as usize].kind.as_str(),
                        actions[boundary as usize].key
                    ),
                    ("keyDown", 26)
                );
            }
            for index in 0..boundary {
                status.index = index;
                assert!(
                    !runner
                        .stop_cannon_search(4, &status, CapturePurpose::Observe(1), || panic!(
                            "protected leg"
                        ))
                        .unwrap()
                );
            }
            status.index = boundary;
            assert!(
                runner
                    .stop_cannon_search(
                        runner.frame_floor_ns + 1,
                        &status,
                        CapturePurpose::Observe(1),
                        || Ok(())
                    )
                    .unwrap()
            );
            assert!(runner.at_cannon_checkpoint());
        }
    }

    #[test]
    fn a_still_visible_but_unverified_prompt_does_not_restart_the_walk() {
        let mut search = CannonSearch::default();
        search.interrupted_on_prompt();
        assert_eq!(search.observe(true, true), CannonStep::CheckAgain);
        assert_eq!(search.observe(false, true), CannonStep::CheckAgain);
        assert_eq!(search.observe(true, true), CannonStep::CheckAgain);
        assert_eq!(search.observe(true, true), CannonStep::Confirmed);

        let mut search = CannonSearch::default();
        search.interrupted_on_prompt();
        for _ in 1..CANNON_UNREADABLE_FRAMES {
            assert_eq!(search.observe(false, true), CannonStep::CheckAgain);
        }
        assert_eq!(search.observe(false, true), CannonStep::Unreadable);
        assert_eq!(
            (search.right_steps, search.left_steps, search.streak),
            (0, 0, 0)
        );
    }

    #[test]
    fn cannon_hit_releases_movement_then_requires_its_own_stationary_frames() {
        let (mut run, effect) = run_at_owned_hive_for(3, "Pine Tree");
        run.prepare(effect, "account", &[], (80, 60)).unwrap();
        let runner = run.runner.as_mut().unwrap();
        while !matches!(runner.operations.front(), Some(Operation::Cannon { .. })) {
            runner
                .operations
                .pop_front()
                .expect("authored cannon route");
        }
        let Some(Operation::Cannon { search }) = runner.operations.front_mut() else {
            unreachable!()
        };
        assert_eq!(search.observe(false, false), CannonStep::Approach);
        assert_eq!(search.observe(false, false), CannonStep::Stride(7));
        runner.batch_running = true;
        runner.expects_movement = true;
        assert!(!runner.at_cannon_checkpoint());
        runner.cannon_watch_from = Some(0);
        assert!(runner.watching_cannon_motion());
        assert!(!runner.at_cannon_checkpoint());
        let mut status = Status::unavailable(1, 7);
        status.state = 2;
        assert!(runner.can_brake_cannon(&status, CapturePurpose::Resume));
        assert!(
            !runner
                .stop_cannon_search(4, &status, CapturePurpose::Observe(1), || panic!("paused"))
                .unwrap()
        );
        status.state = 1;
        assert!(
            !runner
                .stop_cannon_search(
                    runner.frame_floor_ns,
                    &status,
                    CapturePurpose::Observe(1),
                    || panic!("not fresh")
                )
                .unwrap()
        );
        assert!(!runner.can_brake_cannon(&status, CapturePurpose::Resume));
        let mut keys_held = 1;
        assert!(
            runner
                .stop_cannon_search(4, &status, CapturePurpose::Observe(1), || {
                    keys_held -= 1;
                    Ok(())
                })
                .unwrap()
        );
        assert_eq!(keys_held, 0);
        assert!(
            !runner.batch_running && !runner.expects_movement && !runner.watching_cannon_motion()
        );
        let fresh = Some(Instant::now());
        assert!(!runner.take_checkpoint_frame(4, fresh));
        assert!(runner.take_checkpoint_frame(5, fresh));
        let Some(Operation::Cannon { search }) = runner.operations.front_mut() else {
            unreachable!()
        };
        // An overrun gets a stationary repaint check and then a short return
        // toward the prompt, rather than walking farther right or firing E.
        assert_eq!(search.observe(false, false), CannonStep::CheckAgain);
        assert_eq!(search.observe(false, false), CannonStep::Stride(4));
        assert_eq!(search.observe(true, true), CannonStep::CheckAgain);
        assert_eq!(search.observe(true, true), CannonStep::Confirmed);
        let Some(Operation::Cannon { search }) = runner.operations.pop_front() else {
            unreachable!()
        };
        runner.confirmed_cannon = Some(search);
        assert!(runner.at_cannon_checkpoint());
        // A pause or rejected frame discards both reads, not only the last one.
        runner.invalidate_cannon_confirmation();
        let Some(Operation::Cannon { mut search }) = runner.operations.pop_front() else {
            unreachable!()
        };
        assert_eq!(search.observe(true, true), CannonStep::CheckAgain);
        assert_eq!(search.observe(true, true), CannonStep::Confirmed);
        runner.confirmed_cannon = Some(search);
        assert!(runner.authorize_cannon_launch(None).is_err());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn pine_tree_brakes_then_launches_once_and_gathers_and_returns_to_the_newly_claimed_hive() {
        use crate::services::macro_navigation::SceneObservation as NavScene;
        use std::cell::Cell;

        let field = "Pine Tree";
        let now = Cell::new(0u64);
        let tick = |nav: &mut NavController, event| {
            now.set(now.get() + 10);
            nav.tick(NavInput {
                now_ms: now.get(),
                event,
            })
        };
        let frame = |nav: &mut NavController, sequence, scene| {
            let stamp = now.get() + 10;
            let effect = tick(
                nav,
                NavEvent::Frame {
                    run_epoch: 1,
                    sequence,
                    scene,
                    frame: FreshWindowFrame {
                        window_id: 7,
                        timestamp_ns: stamp,
                        observed_at_ms: stamp,
                        focused: true,
                        visible: true,
                        input_active: false,
                    },
                },
            );
            effect.or_else(|| {
                nav.tick(NavInput {
                    now_ms: now.get(),
                    event: NavEvent::Poll,
                })
            })
        };
        let done = |nav: &mut NavController| {
            let sequence = nav.active_sequence().unwrap();
            tick(
                nav,
                NavEvent::Completed {
                    run_epoch: 1,
                    sequence,
                    success: true,
                },
            )
            .unwrap()
        };
        let alive = NavScene {
            alive: true,
            ..Default::default()
        };
        let occupied = NavScene {
            occupied_prompt: true,
            ..alive
        };
        let owned = NavScene {
            hive_prompt: true,
            conversion_complete: true,
            ..alive
        };
        let moving = NavScene {
            expect_movement: true,
            movement_delta: Some(0.12),
            ..alive
        };

        // Reach the outbound effect by claiming the next pad, not by seeding
        // ownership or using the preferred slot as the return anchor.
        let (mut run, _) = run_at_owned_hive_for(1, field);
        run.options.preferred_hive_slot = 1;
        run.controller = NavController::new(
            NavConfig {
                expected_window_id: 7,
                fields: vec![field.into()],
                loops: 1,
                observation_interval_ms: 1,
                ..NavConfig::default()
            },
            1,
            0,
        )
        .unwrap();
        let nav = &mut run.controller;
        let observe = tick(nav, NavEvent::Poll).unwrap();
        assert_eq!(
            frame(nav, observe.sequence, alive).unwrap().kind,
            NavEffectKind::Reset
        );
        let observe = done(nav);
        let spawn = NavScene {
            reset_anchor_confirmed: true,
            spawn_anchor: true,
            ..alive
        };
        assert_eq!(
            frame(nav, observe.sequence, spawn).unwrap().kind,
            NavEffectKind::ClaimMove { slot: 1 }
        );
        let observe = done(nav);
        let observe = frame(nav, observe.sequence, occupied).unwrap();
        assert_eq!(
            frame(nav, observe.sequence, occupied).unwrap().kind,
            NavEffectKind::ClaimMove { slot: 2 }
        );
        let observe = done(nav);
        let claim = NavScene {
            claim_prompt: true,
            ..alive
        };
        assert_eq!(
            frame(nav, observe.sequence, claim).unwrap().kind,
            NavEffectKind::ClaimPress
        );
        let observe = done(nav);
        let observe = frame(nav, observe.sequence, owned).unwrap();
        let effect = frame(nav, observe.sequence, owned).unwrap();
        assert_eq!(
            effect.kind,
            NavEffectKind::RouteToField {
                field: field.into()
            }
        );
        assert_eq!(nav.verified_claim_slot(), Some(2));

        run.last_frame_ns = now.get();
        let context = run.context();
        assert_eq!(context.hive_slot, 2);
        run.prepare(effect, "account", &[], (80, 60)).unwrap();
        let runner = run.runner.as_mut().unwrap();
        assert!(matches!(
            runner.operations.pop_front(),
            Some(Operation::ShiftLock(ShiftLockCheck::Travel { taps: 0 }))
        ));
        assert!(matches!(
            runner.operations.pop_front(),
            Some(Operation::Batch(_, false))
        ));
        let Some(Operation::RouteSection(ramp)) = runner.operations.pop_front() else {
            panic!("expected the authored ramp");
        };
        assert_eq!(ramp, routes::ramp_steps(context).unwrap());
        let mut ramp = lower_steps(ramp, context, &run.calibration).unwrap();
        let Some(Operation::Batch(ramp, true)) = ramp.pop_front() else {
            unreachable!()
        };
        let watch_from = cannon_watch_cursor(&ramp, true).unwrap();
        let mut status = Status::unavailable(1, 7);
        status.state = 1;
        status.index = watch_from;
        runner.batch_running = true;
        runner.cannon_watch_from = Some(watch_from);
        let stamp = now.get() + 10;
        let pictured = vision::synthetic_cannon_frame(stamp, 1);
        let seen_in_motion = vision::detect_cannon_motion(&pictured).unwrap();
        assert!(seen_in_motion.cannon_brake && seen_in_motion.cannon.is_none());
        let outbound = runner.effect.sequence;
        frame(&mut run.controller, outbound, moving);
        assert!(run.controller.accepted_frame(stamp));
        assert!(
            runner
                .stop_cannon_search(stamp, &status, CapturePurpose::Observe(1), || Ok(()))
                .unwrap()
        );
        let fresh = Some(Instant::now());
        assert!(!runner.take_checkpoint_frame(stamp, fresh));
        let Some(Operation::Cannon { mut search }) = runner.operations.pop_front() else {
            panic!("expected a cannon checkpoint after the authored ramp");
        };
        let stationary = |nav: &mut NavController| {
            let stamp = now.get() + 10;
            let pictured = vision::synthetic_cannon_frame(stamp, 1);
            let scene = vision::detect_cannon_hud(&pictured).unwrap();
            frame(
                nav,
                outbound,
                NavScene {
                    cannon_prompt: scene.cannon.is_some(),
                    ..alive
                },
            );
            assert!(nav.accepted_frame(stamp));
            (stamp, scene)
        };
        for decision in [CannonStep::CheckAgain, CannonStep::Confirmed] {
            let (stamp, scene) = stationary(&mut run.controller);
            assert!(runner.take_checkpoint_frame(stamp, Some(Instant::now())));
            assert_eq!(
                search.observe(scene.cannon.is_some(), scene.cannon_brake),
                decision
            );
        }
        runner.confirmed_cannon = Some(search);
        assert!(!runner.take_checkpoint_frame(now.get(), Some(Instant::now())));
        let (stamp, scene) = stationary(&mut run.controller);
        assert!(runner.take_checkpoint_frame(stamp, Some(Instant::now())));
        assert!(matches!(
            runner.authorize_cannon_launch(Some(&scene)).unwrap(),
            CannonLaunch::Verified
        ));
        let Some(Operation::RouteSection(steps)) = runner.operations.pop_front() else {
            panic!("expected the authored Pine Tree launch after confirmation");
        };
        assert!(runner.operations.is_empty());
        let mut lowered = lower_steps(steps, context, &MovementCalibration::default()).unwrap();
        let Some(Operation::Batch(actions, true)) = lowered.pop_front() else {
            panic!("the launch and flight must stay in one authored section");
        };
        assert!(lowered.is_empty());
        assert_eq!(
            route_interaction_window(&actions, true, false).unwrap(),
            Some(0..=2)
        );
        assert_eq!(
            actions
                .iter()
                .filter(|action| action.key == 8)
                .map(|action| action.kind.as_str())
                .collect::<Vec<_>>(),
            ["keyDown", "keyUp"]
        );
        assert_eq!(actions[1].duration_ms, 100);

        let nav = &mut run.controller;
        frame(nav, outbound, moving);
        let observe = done(nav);
        let gather = frame(nav, observe.sequence, alive).unwrap();
        assert_eq!(
            gather.kind,
            NavEffectKind::Gather {
                field: field.into()
            }
        );
        run.prepare(gather.clone(), "account", &[], (80, 60))
            .unwrap();
        let default_gather = &run.runner.as_ref().unwrap().operations;
        assert!(matches!(
            default_gather.front(),
            Some(Operation::Gather {
                moving: true,
                hotbar: None,
                shift_lock: None,
                ..
            })
        ));
        let card_profile = BssProfile {
            gather_shift_lock: true,
            tool_clicks: true,
            field: field.into(),
            ..run.profile.clone()
        };
        run.profile.field_rotation = vec![crate::services::macro_bss::GatherField::from_profile(
            &card_profile,
            "pine".into(),
        )];
        run.prepare(gather.clone(), "account", &[], (80, 60))
            .unwrap();
        let gather_operations = &mut run.runner.as_mut().unwrap().operations;
        let Some(Operation::Gather {
            actions: gather_actions,
            moving: true,
            hotbar: None,
            shift_lock: Some(check @ ShiftLockCheck::Gather { .. }),
        }) = gather_operations.pop_front()
        else {
            panic!("expected the selected field's Shift Lock check on its moving Gather batch");
        };
        assert_eq!(check.observe(true), ShiftLockStep::Ready);
        assert_eq!(
            gather_actions[0].tool_click_boundary,
            Some(ToolClickBoundary::Begin)
        );
        assert_eq!(
            gather_actions.last().unwrap().tool_click_boundary,
            Some(ToolClickBoundary::End)
        );
        assert!(gather_operations.is_empty());

        // Automatic Gather keeps the selected card's clock, independently of
        // the intervening walk/hive phases and its separate Shift Lock batch.
        let card = &mut run.profile.field_rotation[0];
        card.pattern = "stationary".into();
        card.gather_seconds = 180;
        card.consumables
            .push(crate::services::macro_bss::HotbarConsumable {
                slot: 3,
                interval_seconds: 300,
                enabled: true,
                ..Default::default()
            });
        let selected = run.profile.field_rotation[0].profile(&run.profile);
        let previous = run.hotbar.visit(Some("pine"), &selected).unwrap();
        run.hotbar.credit(
            previous,
            hotbar::GatherProgress {
                elapsed_ms: 180_000,
                ..Default::default()
            },
        );
        run.prepare(gather, "account", &[], (80, 60)).unwrap();
        let operations = &mut run.runner.as_mut().unwrap().operations;
        let Some(Operation::Gather {
            actions,
            moving: false,
            hotbar: Some(visit),
            shift_lock: Some(ShiftLockCheck::Gather { .. }),
        }) = operations.pop_front()
        else {
            panic!("expected the selected card's Shift Lock check and receipt plan together");
        };
        assert_eq!(visit.remaining_ms, [120_000]);
        let tap = actions
            .iter()
            .position(|a| a.gather_timing == Some(GatherTiming::HotbarTap(0)))
            .unwrap();
        assert_eq!(actions[tap].key, 32);
        assert_eq!(
            actions[tap - 1].gather_timing,
            Some(GatherTiming::Checkpoint(120_000))
        );
        assert!(run.active_hotbar.is_none());

        let home = done(&mut run.controller);
        assert_eq!(
            home.kind,
            NavEffectKind::RouteHome {
                field: field.into()
            }
        );
        assert_eq!(run.return_context(field).hive_slot, 2);
        assert_eq!(run.return_context(field).move_method, MoveMethod::Walk);
        run.prepare(home, "account", &[], (80, 60)).unwrap();
        assert!(matches!(
            run.runner.as_ref().unwrap().operations.front(),
            Some(Operation::ShiftLock(ShiftLockCheck::Travel { taps: 0 }))
        ));
        assert!(matches!(
            run.runner.as_ref().unwrap().operations.back(),
            Some(Operation::FindHive(_))
        ));
        let nav = &mut run.controller;
        let observe = done(nav);
        let observe = frame(nav, observe.sequence, owned).unwrap();
        let observe = frame(nav, observe.sequence, owned).unwrap();
        assert_eq!(
            frame(nav, observe.sequence, owned).unwrap().kind,
            NavEffectKind::Stop {
                reason: StopReason::Completed
            }
        );
        assert_eq!(nav.claimed_slot(), Some(2));
        assert_eq!(nav.resets(), 1);
        assert_eq!(nav.completed_cycles(), 1);
    }
    #[test]
    fn resume_stays_paused_on_a_loading_stale_or_unfocused_view() {
        let (mut run, departure) = run_at_owned_hive_for(2, "Pine Tree");
        let sequence = departure.sequence;
        run.prepare(departure, "account", &[], (80, 60)).unwrap();
        run.runner.as_mut().unwrap().batch_running = true;
        run.controller.tick(NavInput {
            now_ms: 10,
            event: NavEvent::Pause,
        });
        let frame = FreshWindowFrame {
            window_id: 7,
            timestamp_ns: 4,
            observed_at_ms: 20,
            focused: true,
            visible: true,
            input_active: false,
        };
        for (candidate, now_ms, usable) in [
            (frame, 21, false),
            (frame, frame.observed_at_ms + NAV_FRAME_MAX_AGE_MS + 1, true),
            (
                FreshWindowFrame {
                    focused: false,
                    ..frame
                },
                21,
                true,
            ),
        ] {
            let error = run
                .resume_from_view(candidate, now_ms, usable, true)
                .unwrap_err();
            assert!(matches!(error, AppError::Conflict(_)));
            assert!(error.to_string().contains("Macro remains paused"));
            assert!(run.controller.is_paused());
            assert_eq!(run.controller.active_sequence(), Some(sequence));
            assert!(run.runner.as_ref().unwrap().batch_running);
        }
        let effect = run
            .resume_from_view(frame, 22, true, true)
            .unwrap()
            .unwrap();
        assert_eq!(effect.kind, NavEffectKind::Observe);
        assert!(!run.controller.is_paused());
        assert_eq!(run.controller.active_sequence(), Some(sequence));
    }

    #[test]
    fn a_prompt_intercepted_on_resume_cannot_restart_a_stopped_search() {
        let mut commands = Vec::new();
        resume_with_cleanup(2, false, |command| {
            commands.push(command);
            Ok(())
        })
        .unwrap();
        assert_eq!(commands, [3]);
        commands.clear();
        resume_with_cleanup(2, true, |command| {
            commands.push(command);
            Ok(())
        })
        .unwrap();
        assert_eq!(commands, [2]);
        commands.clear();
        let error = resume_with_cleanup(2, true, |command| {
            commands.push(command);
            if command == 2 {
                Err(invalid("resume failed"))
            } else {
                Ok(())
            }
        })
        .unwrap_err();
        assert!(error.to_string().contains("resume failed"));
        assert_eq!(commands, [2, 3]);
    }
    #[test]
    fn long_field_routes_receive_calculated_bounded_deadlines() {
        let context = RouteContext {
            hive_slot: 3,
            hive_bees: 35,
            move_method: MoveMethod::Walk,
        };
        let calibration = MovementCalibration {
            speed_studs_per_second: 12.0,
            ..MovementCalibration::default()
        };
        let long =
            field_travel_deadline(RouteKind::Field, "Mountain Top", context, &calibration).unwrap();
        assert!((120_001..=600_000).contains(&long));
        let normal = field_travel_deadline(
            RouteKind::Field,
            "Sunflower",
            context,
            &MovementCalibration::default(),
        )
        .unwrap();
        assert_eq!(normal, 120_000);
        let unsupported = MovementCalibration {
            speed_studs_per_second: 1.0,
            ..calibration
        };
        assert!(
            field_travel_deadline(RouteKind::Field, "Mountain Top", context, &unsupported).is_err()
        );
    }
    #[test]
    fn reset_probe_grace_does_not_invent_respawn_or_skip_anchor_validation() {
        let frame = vision::CapturedFrame {
            width: 160,
            height: 120,
            window_id: 7,
            timestamp_ns: 1,
            pixels: vec![0; 160 * 120 * 4],
        };
        let mut scene = vision::detect(&frame, false).unwrap();
        assert!(!may_probe_reset(
            ResetHealth::Confirmed,
            &scene,
            9_000,
            8_000
        ));
        scene.world_visible = true;
        assert!(!may_probe_reset(ResetHealth::Unseen, &scene, 7_999, 8_000));
        assert!(may_probe_reset(ResetHealth::Unseen, &scene, 8_000, 8_000));
        let hit = vision::Detection {
            x: 100,
            y: 20,
            width: 40,
            height: 6,
            scale: 1.0,
            confidence: 1.0,
        };
        let one = ResetHealth::Unseen.observe(Some(hit));
        assert!(!may_probe_reset(one.observe(None), &scene, 2_000, 8_000));
        let moved = one.observe(Some(vision::Detection { x: 110, ..hit }));
        assert!(!may_probe_reset(moved.observe(None), &scene, 2_000, 8_000));
        let confirmed = one.observe(Some(hit));
        assert!(may_probe_reset(
            confirmed.observe(None),
            &scene,
            2_000,
            8_000
        ));
        scene.reset_health = Some(hit);
        assert!(!may_probe_reset(confirmed, &scene, 2_000, 8_000));
        scene.hive_claim = Some(hit);
        assert!(may_probe_reset(confirmed, &scene, 8_000, 8_000));

        let mut held = HashSet::new();
        let mut elapsed = 0;
        let mut presses = Vec::new();
        for action in reset_menu_actions() {
            if action.kind == "keyDown" {
                assert!(held.insert(action.key));
                presses.push((action.key, elapsed));
            }
            if action.kind == "keyUp" {
                assert!(held.remove(&action.key));
            }
            elapsed += action.duration_ms + action.delay_ms;
        }
        assert_eq!(
            presses.iter().map(|(key, _)| *key).collect::<Vec<_>>(),
            [41, 21, 40]
        );
        assert!(presses[1].1 - presses[0].1 >= 500);
        assert!(presses[2].1 - presses[1].1 >= 500);
        assert!(held.is_empty());
    }
    #[test]
    fn known_hive_prompt_establishes_liveness_without_world_texture() {
        let frame = vision::CapturedFrame {
            width: 160,
            height: 120,
            window_id: 7,
            timestamp_ns: 1,
            pixels: vec![0; 160 * 120 * 4],
        };
        let mut scene = vision::detect(&frame, false).unwrap();
        assert!(!scene_is_alive(&scene));
        let prompt = vision::Detection {
            x: 50,
            y: 10,
            width: 25,
            height: 14,
            scale: 1.0,
            confidence: 1.0,
        };
        scene.hive_claim = Some(prompt);
        assert!(scene_is_alive(&scene));
        assert!(claim_prompt_is_available(&scene));
        scene.hive_claim = None;
        scene.occupied_hive = Some(prompt);
        assert!(scene_is_alive(&scene));
        assert!(!claim_prompt_is_available(&scene));
        scene.occupied_hive = None;
        scene.press_e = Some(prompt);
        assert!(!scene_is_alive(&scene));
        assert!(!claim_scene_is_alive(&scene, false));
        assert!(claim_scene_is_alive(&scene, true));
        assert!(!claim_prompt_is_available(&scene));
        scene.press_e = None;
        scene.hive_alignment = Some(vision::AlignmentEvidence {
            variant: "day",
            matching_windows: 32,
            required_windows: 32,
            independent_patches: 0,
            region: vision::ImageRegion {
                x: 0,
                y: 90,
                width: 160,
                height: 30,
            },
        });
        assert!(!scene_is_alive(&scene));
        assert!(!claim_scene_is_alive(&scene, false));
        assert!(claim_scene_is_alive(&scene, true));
        assert!(!claim_prompt_is_available(&scene));
        scene.hive_claim = Some(prompt);
        scene.reset_health = Some(prompt);
        assert!(scene_is_alive(&scene));
        assert!(claim_prompt_is_available(&scene));
        for conflict in ["trade", "make", "collect", "cannon"] {
            let mut ambiguous = scene.clone();
            match conflict {
                "trade" => ambiguous.occupied_hive = Some(prompt),
                "make" => ambiguous.make_honey = Some(prompt),
                "collect" => ambiguous.collect_pollen = Some(prompt),
                _ => ambiguous.cannon = Some(prompt),
            }
            assert!(!claim_prompt_is_available(&ambiguous), "{conflict}");
        }
    }

    #[test]
    fn owned_only_reset_and_collection_veto_distinguish_hive_prompts_from_world_texture() {
        let frame = vision::CapturedFrame {
            width: 160,
            height: 120,
            window_id: 7,
            timestamp_ns: 1,
            pixels: vec![0; 160 * 120 * 4],
        };
        let mut scene = vision::detect(&frame, false).unwrap();
        scene.world_visible = true;
        assert!(matches!(
            reset_origin(&scene, false),
            Some(ResetOrigin::Spawn)
        ));
        assert!(reset_origin(&scene, true).is_none());
        assert!(collection_prompt_is_available(&scene));
        let hit = vision::Detection {
            x: 50,
            y: 10,
            width: 25,
            height: 14,
            scale: 1.0,
            confidence: 1.0,
        };
        scene.occupied_hive = Some(hit);
        assert!(reset_origin(&scene, true).is_none());
        assert!(!collection_prompt_is_available(&scene));
        scene.occupied_hive = None;
        scene.collect_pollen = Some(hit);
        assert!(matches!(
            reset_origin(&scene, true),
            Some(ResetOrigin::OwnedHive)
        ));
        assert!(!collection_prompt_is_available(&scene));
        scene.collect_pollen = None;
        scene.cannon = Some(hit);
        assert!(reset_origin(&scene, true).is_none());
        assert!(!collection_prompt_is_available(&scene));
        scene.cannon = None;
        scene.hive_glyph_hint = true;
        assert!(!collection_prompt_is_available(&scene));
    }
    #[test]
    fn collection_preflight_rejects_routes_that_cannot_finish_before_deadline() {
        let context = RouteContext {
            hive_slot: 1,
            hive_bees: 35,
            move_method: MoveMethod::Walk,
        };
        let mut calibration = MovementCalibration {
            speed_studs_per_second: 32.0,
            ..MovementCalibration::default()
        };
        for target in crate::services::macro_bss::BUILTIN_COLLECTION_KEYS {
            validate_collection_travel(target, context, &calibration).unwrap();
        }
        calibration.speed_studs_per_second = 1.0;
        assert!(validate_collection_travel("lidart", context, &calibration).is_err());
    }
    fn pressed_keys(actions: &[Action]) -> Vec<u32> {
        actions
            .iter()
            .filter(|action| action.kind == "keyDown")
            .map(|action| action.key)
            .collect()
    }
    #[test]
    fn reset_camera_normalization_preserves_hive_facing_yaw_without_spinning() {
        let keys = pressed_keys(&reset_camera_actions());
        assert_eq!(keys, [12, 12, 12, 12, 12, 18, 18, 18]);
        assert!(!keys.contains(&54));
        assert!(!keys.contains(&55));
        assert!(!keys.contains(&75));
        assert!(!keys.contains(&78));
    }
    #[test]
    fn slot_transitions_keep_hive_facing_left_for_higher_slots_and_right_for_lower() {
        assert_eq!(
            slot_transition(3, 5).unwrap(),
            vec![RouteStep::Walk {
                tiles: 18.4,
                keys: vec![4],
            }]
        );
        assert_eq!(
            slot_transition(5, 2).unwrap(),
            vec![RouteStep::Walk {
                tiles: 3.0 * 9.2,
                keys: vec![7],
            }]
        );
        assert!(slot_transition(4, 4).unwrap().is_empty());
    }
    fn camera_program(actions: Vec<Action>) -> Program {
        Program {
            version: 2,
            id: "camera-test".into(),
            name: "Camera test".into(),
            description: String::new(),
            actions,
            speed: 1.0,
            loops: 1,
            account_id: None,
            extra: HashMap::new(),
        }
    }
    #[test]
    fn automatic_return_accepts_restored_yaw_in_every_image_branch() {
        let mut actions = vec![Action {
            kind: "ifImage".into(),
            template_id: 1,
            skip_count: 8,
            ..Action::default()
        }];
        actions.extend(tap(55));
        actions.extend(tap(54));
        let profile = BssProfile::default();
        assert!(validate_gather_camera(&profile, &camera_program(actions.clone())).is_ok());
        // The straight path still returns to zero, but skipping only the
        // clockwise tap leaves the early branch facing left.
        actions[0].skip_count = 4;
        assert!(validate_gather_camera(&profile, &camera_program(actions)).is_err());
    }
    #[test]
    fn automatic_return_rejects_unrestored_or_uncalibrated_script_yaw() {
        let mut actions = tap(55);
        actions.extend(tap(54));
        let mut profile = BssProfile {
            pattern: "script".into(),
            ..BssProfile::default()
        };
        assert!(validate_gather_camera(&profile, &camera_program(actions.clone())).is_ok());
        profile.script_start_yaw = 2;
        assert!(validate_gather_camera(&profile, &camera_program(actions)).is_err());
        profile.script_start_yaw = 0;
        assert!(validate_gather_camera(&profile, &camera_program(tap(55))).is_err());
    }
    #[test]
    fn automatic_return_rejects_non_discrete_camera_inputs_and_bad_branches() {
        let profile = BssProfile::default();
        for key in [75, 78, 79, 80, 81, 82, 225, 229] {
            assert!(validate_gather_camera(&profile, &camera_program(tap(key))).is_err());
        }
        for (kind, key) in [("scroll", 0), ("mouseDown", 2), ("mouseDown", 3)] {
            let program = camera_program(vec![Action {
                kind: kind.into(),
                key,
                ..Action::default()
            }]);
            assert!(validate_gather_camera(&profile, &program).is_err());
        }
        let invalid = camera_program(vec![Action {
            kind: "ifImage".into(),
            skip_count: u32::MAX,
            ..Action::default()
        }]);
        assert!(validate_gather_camera(&profile, &invalid).is_err());
    }
    #[test]
    fn movement_uses_only_confirmed_temporary_buffs_on_the_explicit_base() {
        let base = MovementCalibration {
            speed_studs_per_second: 24.0,
            ..MovementCalibration::default()
        };
        let buffs = MovementBuffs {
            haste_stacks: 2,
            oil: true,
            ..MovementBuffs::default()
        };
        assert_eq!(
            navigation_calibration(base, None)
                .unwrap()
                .speed_studs_per_second,
            24.0
        );
        assert!(
            (navigation_calibration(base, Some(buffs))
                .unwrap()
                .speed_studs_per_second
                - 34.56)
                .abs()
                < 1e-10
        );
        assert_eq!(
            navigation_calibration(base, None)
                .unwrap()
                .speed_studs_per_second,
            24.0
        );
        assert!(
            navigation_calibration(
                base,
                Some(MovementBuffs {
                    haste_stacks: 11,
                    ..buffs
                })
            )
            .is_err()
        );
        assert!(
            navigation_calibration(
                MovementCalibration {
                    speed_studs_per_second: 500.0,
                    ..base
                },
                Some(MovementBuffs {
                    haste_stacks: 10,
                    haste_plus: true,
                    oil: true,
                    smoothie: true,
                    coconut_haste: true,
                    bear: true,
                }),
            )
            .is_err()
        );
    }
    #[test]
    fn a_failed_pause_retries_full_cleanup_and_returns_the_original_failure() {
        let mut commands = Vec::new();
        let error = pause_with_cleanup(1, |command| {
            commands.push(command);
            Err(invalid(if command == 1 {
                "pause release failed"
            } else {
                "cleanup failed"
            }))
        })
        .unwrap_err();
        assert_eq!(commands, [1, 3]);
        assert!(error.to_string().contains("pause release failed"));
        commands.clear();
        pause_with_cleanup(3, |command| {
            commands.push(command);
            Ok(())
        })
        .unwrap();
        assert!(commands.is_empty());
    }
    #[test]
    fn conversion_deadline_honors_positive_settings_and_defaults_only_zero() {
        assert_eq!(conversion_timeout_ms(0), 120_000);
        assert_eq!(conversion_timeout_ms(15), 15_000);
        assert_eq!(conversion_timeout_ms(600), 600_000);
    }

    #[test]
    fn conversion_gate_uses_the_current_full_prompt_or_keeps_e_released() {
        let mut scene = planter_fixtures::scene();
        scene.press_e = Some(hive_hit());
        scene.hive_glyph_hint = true;
        assert_eq!(conversion_prompt(&scene), ConversionPrompt::Wait);
        scene.make_honey = Some(hive_hit());
        assert_eq!(conversion_prompt(&scene), ConversionPrompt::MakeHoney);
        scene.occupied_hive = Some(hive_hit());
        assert_eq!(conversion_prompt(&scene), ConversionPrompt::Wait);
        scene.occupied_hive = None;
        scene.collect_pollen = Some(hive_hit());
        assert_eq!(conversion_prompt(&scene), ConversionPrompt::Wait);
        scene.make_honey = None;
        assert_eq!(conversion_prompt(&scene), ConversionPrompt::AlreadyEmpty);

        let (mut run, mut effect) = run_at_owned_hive(2);
        effect.kind = NavEffectKind::Convert;
        run.prepare(effect, "account", &[], (80, 60)).unwrap();
        let runner = run.runner.as_mut().unwrap();
        assert!(runner.at_hive_checkpoint());
        assert!(matches!(
            runner.operations.front(),
            Some(Operation::Convert)
        ));
        assert!(!runner.take_checkpoint_frame(run.last_frame_ns, Some(Instant::now())));
        assert!(!runner.take_checkpoint_frame(
            run.last_frame_ns + 1,
            Some(Instant::now() - Duration::from_secs(2)),
        ));
        let actions = hive_interaction_actions(500);
        assert_eq!((actions[0].kind.as_str(), actions[0].key), ("keyDown", 8));
        assert_eq!(actions[1].duration_ms, 100);
        assert_eq!((actions[2].kind.as_str(), actions[2].key), ("keyUp", 8));
    }

    fn hive_hit() -> vision::Detection {
        vision::Detection {
            x: 50,
            y: 10,
            width: 25,
            height: 14,
            scale: 1.0,
            confidence: 1.0,
        }
    }

    #[test]
    fn hive_search_covers_the_source_full_fifteen_second_left_sweep() {
        let actions = hive_search_actions();
        assert_eq!(actions.len(), 3);
        assert_eq!((actions[0].kind.as_str(), actions[0].key), ("keyDown", 4));
        assert_eq!(actions[1].duration_ms, 15_000);
        assert_eq!((actions[2].kind.as_str(), actions[2].key), ("keyUp", 4));
        // Even the slow normal 18-stud stat covers the farthest pad spacing.
        assert!(
            18.0 * f64::from(actions[1].duration_ms) / 1000.0 / routes::STUDS_PER_TILE
                > 9.2 * 6.0 - 4.0
        );
    }

    #[test]
    fn a_full_left_miss_still_checks_all_six_pads_to_the_right() {
        let blank = planter_fixtures::scene();
        let mut owned = blank.clone();
        owned.collect_pollen = Some(hive_hit());
        for flickers in [false, true] {
            let mut search = HiveSearch::default();
            if flickers {
                assert_eq!(search.observe(&owned), HiveSearchStep::CheckAgain);
                assert_eq!(search.observe(&blank), HiveSearchStep::CheckAgain);
            }
            assert_eq!(search.observe(&blank), HiveSearchStep::SweepLeft);
            for _ in 0..6 {
                assert_eq!(search.observe(&blank), HiveSearchStep::StrideRight);
            }
            assert_eq!(search.observe(&blank), HiveSearchStep::Missing);
        }
    }

    #[test]
    fn a_return_brake_needs_two_new_checks_and_never_restarts_its_search_budget() {
        let blank = planter_fixtures::scene();
        let mut owned = blank.clone();
        owned.make_honey = Some(hive_hit());
        let (mut run, mut effect) = run_at_owned_hive(2);
        effect.kind = NavEffectKind::RouteHome {
            field: "Sunflower".into(),
        };
        run.prepare(effect, "account", &[], (80, 60)).unwrap();
        let runner = run.runner.as_mut().unwrap();
        let Some(Operation::FindHive(mut search)) = runner.operations.pop_back() else {
            panic!("a return must search for the owned prompt");
        };
        assert_eq!(search.observe(&blank), HiveSearchStep::SweepLeft);
        assert_eq!(search.observe(&blank), HiveSearchStep::StrideRight);
        runner.operations = VecDeque::from([Operation::FindHive(search)]);
        runner.batch_running = true;
        runner.expects_movement = true;
        runner.hive_search_moving = true;
        let moving_stamp = runner.frame_floor_ns + 1;
        assert!(
            !runner
                .stop_hive_search(moving_stamp - 1, || panic!("not fresh"))
                .unwrap()
        );
        assert!(runner.stop_hive_search(moving_stamp, || Ok(())).unwrap());
        assert!(!runner.batch_running && !runner.expects_movement && !runner.hive_search_moving);
        let now = Some(Instant::now());
        assert!(!runner.take_checkpoint_frame(moving_stamp, now));
        assert!(runner.take_checkpoint_frame(moving_stamp + 1, now));
        let Some(Operation::FindHive(search)) = runner.operations.front_mut() else {
            unreachable!();
        };
        assert_eq!(search.streak, 0);
        assert_eq!(search.observe(&owned), HiveSearchStep::CheckAgain);
        assert!(search.swept_left);
        assert_eq!(search.right_strides, 1);
        assert_eq!(search.observe(&blank), HiveSearchStep::CheckAgain);
        assert_eq!(search.observe(&owned), HiveSearchStep::Confirmed);
    }

    #[test]
    fn rejected_capture_breaks_the_planter_collection_and_return_confirmation_pairs() {
        let (mut run, effect) = run_at_owned_hive(2);
        run.prepare(effect, "account", &[], (80, 60)).unwrap();
        run.runner.as_mut().unwrap().operations = VecDeque::from([
            Operation::PlanterCheck {
                stage: planter_tasks::Check::Ready,
                checks: 3,
                streak: 1,
            },
            Operation::CollectionPrompt {
                checks: 3,
                streak: 1,
            },
            Operation::FindHive(HiveSearch {
                swept_left: true,
                right_strides: 2,
                streak: 1,
                blank_grace: 1,
            }),
        ]);
        run.planter_match = true;
        run.interaction_prompt = true;
        run.last_scene = Some(planter_fixtures::scene());
        run.reject_capture();
        assert!(!run.planter_match && !run.interaction_prompt && run.last_scene.is_none());
        let ops = &mut run.runner.as_mut().unwrap().operations;
        assert!(matches!(
            ops[0],
            Operation::PlanterCheck {
                checks: 3,
                streak: 0,
                ..
            }
        ));
        assert!(matches!(
            ops[1],
            Operation::CollectionPrompt {
                checks: 3,
                streak: 0
            }
        ));
        let Operation::FindHive(search) = &mut ops[2] else {
            unreachable!()
        };
        assert_eq!(search.streak, 0);
        let mut owned = planter_fixtures::scene();
        owned.collect_pollen = Some(hive_hit());
        assert_eq!(search.observe(&owned), HiveSearchStep::CheckAgain);
        let mut conflicting = owned.clone();
        conflicting.occupied_hive = Some(hive_hit());
        assert_eq!(search.observe(&conflicting), HiveSearchStep::StrideRight);
        assert_eq!(search.right_strides, 3);
        assert_eq!(search.observe(&owned), HiveSearchStep::CheckAgain);
    }
    #[test]
    fn released_keys_and_jumps_remain_in_one_authored_route_section() {
        let context = RouteContext {
            hive_slot: 1,
            hive_bees: 35,
            move_method: MoveMethod::Walk,
        };
        let steps = vec![
            RouteStep::Walk {
                tiles: 2.0,
                keys: vec![26],
            },
            RouteStep::Tap { key: 44 },
            RouteStep::Walk {
                tiles: 1.0,
                keys: vec![26],
            },
            RouteStep::CheckpointCannon,
            RouteStep::Walk {
                tiles: 3.0,
                keys: vec![7],
            },
        ];
        let mut operations = route_sections(steps.clone(), context).unwrap();
        assert_eq!(operations.len(), 3);
        assert!(
            matches!(operations.pop_front(), Some(Operation::RouteSection(section)) if section == steps[..3])
        );
        assert!(matches!(
            operations.pop_front(),
            Some(Operation::Cannon { .. })
        ));
        assert!(
            matches!(operations.pop_front(), Some(Operation::RouteSection(section)) if section == steps[4..])
        );
    }
    #[test]
    fn every_field_route_lowers_to_released_bounded_native_batches() {
        let calibration = MovementCalibration::default();
        for field in routes::FIELD_NAMES {
            for slot in 1..=6 {
                for kind in [RouteKind::Field, RouteKind::Return] {
                    let context = RouteContext {
                        hive_slot: slot,
                        hive_bees: 35,
                        move_method: MoveMethod::Walk,
                    };
                    let operations = lower_steps(
                        routes::compile_route(kind, field, context).unwrap(),
                        context,
                        &calibration,
                    )
                    .unwrap();
                    for op in operations {
                        if let Operation::Batch(actions, _) = op {
                            let mut held = HashSet::new();
                            for action in actions {
                                if action.kind == "keyDown" {
                                    assert!(held.insert(action.key));
                                }
                                if action.kind == "keyUp" {
                                    assert!(held.remove(&action.key));
                                }
                            }
                            assert!(held.is_empty());
                        }
                    }
                }
            }
        }
    }
    #[test]
    fn post_respawn_settle_wait_totals_three_seconds_in_bounded_chunks() {
        let actions = wait_actions(3_000);
        assert!(!actions.is_empty());
        assert_eq!(
            actions
                .iter()
                .map(|action| u64::from(action.duration_ms))
                .sum::<u64>(),
            3_000
        );
        assert!(
            actions
                .iter()
                .all(|action| action.kind == "wait"
                    && action.duration_ms <= routes::MAX_WAIT_CHUNK_MS)
        );
    }
}
