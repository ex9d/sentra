//! Built-in planter trips authorize a local interaction from two fresh
//! pre-input frames and require separate visual evidence afterward.
use super::*;
#[cfg(target_os = "macos")]
use crate::services::macro_navigation_vision::detect_cannon_hud;
use crate::services::{
    macro_bss::{self, Planter},
    macro_collection_vision,
    macro_navigation_vision::{CapturedFrame, SceneObservation},
};

pub(super) const RETRY_AFTER_MS: u64 = 300_000;
pub(super) const INTERRUPTED: &str = "Planter input was interrupted before its result was confirmed. The timer is still due. Check Roblox before restarting.";

pub(super) struct Retry {
    job: Planter,
    until: u64,
}

pub(super) fn defer(retries: &mut HashMap<String, Retry>, job: &Planter, elapsed: u64) {
    retries.retain(|_, retry| retry.until > elapsed);
    retries.insert(
        job.id.clone(),
        Retry {
            job: job.clone(),
            until: elapsed.saturating_add(RETRY_AFTER_MS),
        },
    );
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Check {
    Ready,
    Result,
}

#[derive(PartialEq)]
struct Image {
    x: usize,
    y: usize,
    width: usize,
    height: usize,
    pixels: Vec<u8>,
    contrast: Vec<usize>,
}

impl Image {
    fn new(template: Template, dimensions: (u32, u32)) -> Result<Self> {
        let pixels = template.pixels()?;
        let mut image = Self {
            x: template.x as usize,
            y: template.y as usize,
            width: template.width as usize,
            height: template.height as usize,
            pixels,
            contrast: Vec::new(),
        };
        if image.x + image.width > dimensions.0 as usize
            || image.y + image.height > dimensions.1 as usize
        {
            return Err(AppError::InvalidInput(
                "Planter images do not fit this Roblox window. Restore its capture size or recapture them."
                    .into(),
            ));
        }
        // A flat patch is not an interaction label or result indicator.
        let pixels = image.pixels.as_chunks::<4>().0;
        for i in 0..pixels.len() {
            let below = i + image.width;
            let right = i + 1;
            let edge = |j: usize| difference(&pixels[i], &pixels[j]) > 64;
            if (!right.is_multiple_of(image.width) && edge(right))
                || (below < pixels.len() && edge(below))
            {
                image.contrast.push(i);
            }
        }
        if image.contrast.len() < 16 {
            return Err(AppError::InvalidInput(
                "Crop a distinguishable planter label or indicator, not a blank area".into(),
            ));
        }
        Ok(image)
    }

    fn matches(&self, frame: &CapturedFrame) -> bool {
        let stride = frame.width as usize * 4;
        if self.x + self.width > frame.width as usize
            || self.y + self.height > frame.height as usize
            || frame.pixels.len() != stride * frame.height as usize
        {
            return false;
        }
        // Require both a low total error and that almost every pixel agrees.
        // Only compare the saved crop at its original window coordinates.
        let count = self.width * self.height;
        let mut mismatches = 0;
        let mut error = 0;
        for (dy, expected) in self.pixels.chunks_exact(self.width * 4).enumerate() {
            let start = (self.y + dy) * stride + self.x * 4;
            let actual = &frame.pixels[start..start + self.width * 4];
            for (actual, expected) in actual
                .as_chunks::<4>()
                .0
                .iter()
                .zip(expected.as_chunks::<4>().0)
            {
                let diff = difference(actual, expected);
                mismatches += usize::from(diff > 24);
                error += usize::from(diff);
            }
            if mismatches * 100 > count * 4 || error > count * 10 {
                return false;
            }
        }
        // The label strokes matter even when the background dominates the crop.
        let edge_mismatches = self
            .contrast
            .iter()
            .filter(|&&index| {
                let start =
                    (self.y + index / self.width) * stride + (self.x + index % self.width) * 4;
                difference(
                    &frame.pixels[start..start + 4],
                    &self.pixels[index * 4..index * 4 + 4],
                ) > 24
            })
            .count();
        edge_mismatches * 100 <= self.contrast.len() * 8
    }
}

fn difference(left: &[u8], right: &[u8]) -> u8 {
    left[0]
        .abs_diff(right[0])
        .max(left[1].abs_diff(right[1]))
        .max(left[2].abs_diff(right[2]))
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Interaction {
    Pending,
    Submitted,
    Interrupted,
    Confirmed,
}

pub(super) struct Attempt {
    pub job: Planter,
    interaction: Interaction,
    actions: Vec<Action>,
    ready: Image,
    result: Image,
}

impl Attempt {
    pub fn prepare(
        job: Planter,
        account: &str,
        records: &[Value],
        dimensions: (u32, u32),
    ) -> Result<Self> {
        let builtin = job
            .builtin
            .as_ref()
            .ok_or_else(|| AppError::InvalidInput("Choose a built-in planter path".into()))?;
        if builtin.ready_image_id == builtin.result_image_id {
            return Err(AppError::InvalidInput(
                "Choose different ready and result images for the planter path".into(),
            ));
        }
        let ready = Image::new(
            macro_bss::planter_image(builtin.ready_image_id, records)?,
            dimensions,
        )?;
        let result = Image::new(
            macro_bss::planter_image(builtin.result_image_id, records)?,
            dimensions,
        )?;
        if (ready.width, ready.height) == (result.width, result.height)
            && ready.pixels == result.pixels
        {
            return Err(AppError::InvalidInput("The ready and result planter crops are identical. Save a different label or indicator for the result.".into()));
        }
        let actions = if job.program_id.is_empty() {
            super::collection_tasks::interaction_actions()
        } else {
            let mut actions =
                macro_bss::find_planter_field_program(&job.program_id, account, records)?.actions;
            actions.push(Action {
                duration_ms: 500,
                ..Action::default()
            });
            actions
        };
        Ok(Self {
            job,
            actions,
            ready,
            result,
            interaction: Interaction::Pending,
        })
    }

    pub fn input_sent(&self) -> bool {
        self.interaction != Interaction::Pending
    }

    pub fn confirmed(&self) -> bool {
        self.interaction == Interaction::Confirmed
    }

    pub fn interrupted(&self) -> bool {
        self.interaction == Interaction::Interrupted
    }

    pub fn interrupt(&mut self) {
        if self.interaction == Interaction::Submitted {
            self.interaction = Interaction::Interrupted;
        }
    }

    fn references_match(&self, account: &str, records: &[Value], dimensions: (u32, u32)) -> bool {
        // Image and recording IDs can be reused by edits. Compare the actual
        // validated inputs, not names or the IDs we froze before departure.
        Self::prepare(self.job.clone(), account, records, dimensions).is_ok_and(|current| {
            self.ready == current.ready
                && self.result == current.result
                && self.actions == current.actions
        })
    }

    pub fn is_current(&self, saved: ScheduleView<'_>, dimensions: (u32, u32)) -> bool {
        saved.profile().ok().flatten().is_some_and(|profile| {
            profile.automatic_navigation && is_current_visit(&self.job, &profile.planters)
        }) && self.references_match(saved.account_id, saved.records, dimensions)
    }

    pub fn authorize_input(
        &mut self,
        saved: ScheduleView<'_>,
        dimensions: (u32, u32),
        frame_is_fresh: impl FnOnce() -> bool,
    ) -> Option<Vec<Action>> {
        if self.input_sent() || !self.is_current(saved, dimensions) || !frame_is_fresh() {
            return None;
        }
        // Record commitment before calling the native engine. A failed or
        // interrupted submission cannot be replayed in this trip.
        self.interaction = Interaction::Submitted;
        Some(self.actions.clone())
    }

    pub fn confirm_result(
        &mut self,
        saved: ScheduleView<'_>,
        dimensions: (u32, u32),
        frame_is_fresh: impl FnOnce() -> bool,
    ) -> Result<()> {
        if self.interrupted() {
            return Err(AppError::InvalidInput(INTERRUPTED.into()));
        }
        if self.interaction != Interaction::Submitted
            || !self.is_current(saved, dimensions)
            || !frame_is_fresh()
        {
            return Err(AppError::InvalidInput(
                "The planter visit changed or its result was no longer fresh".into(),
            ));
        }
        self.interaction = Interaction::Confirmed;
        Ok(())
    }

    pub fn matches(&self, check: Check, scene: &SceneObservation, frame: &CapturedFrame) -> bool {
        if !scene.world_visible
            || scene.hive_claim.is_some()
            || scene.occupied_hive.is_some()
            || scene.make_honey.is_some()
            || scene.collect_pollen.is_some()
            || scene.cannon.is_some()
        {
            return false;
        }
        let result = self.result.matches(frame);
        let accepted = match check {
            // The result must be absent before we try. A static indicator
            // already on screen must not qualify as work done by this trip.
            Check::Ready => {
                !self.input_sent()
                    && !result
                    && self.ready.matches(frame)
                    && (!self.job.program_id.is_empty()
                        || scene.press_e.is_some()
                        || macro_collection_vision::detect(frame)
                            .is_ok_and(|hit| !hit.budget_exhausted && hit.prompt.is_some()))
            }
            Check::Result => self.interaction == Interaction::Submitted && result,
        };
        // A custom crop can match while the nearby cannon owns the generic E
        // prompt, and the usual scene scan may miss its full macOS label.
        // Read the label only for an otherwise valid stationary candidate;
        // the banner's shape alone must not veto a planter match.
        #[cfg(target_os = "macos")]
        let accepted = accepted && detect_cannon_hud(frame).is_ok_and(|hud| hud.cannon.is_none());
        accepted
    }
}

pub(super) fn due<'a>(
    jobs: &'a [Planter],
    now: i64,
    elapsed: u64,
    retry_after: &HashMap<String, Retry>,
) -> Option<&'a Planter> {
    macro_bss::due_planter(jobs, now, true, |job| {
        retry_after
            .get(&job.id)
            .is_none_or(|retry| elapsed >= retry.until || !retry.job.same_visit(job))
    })
}

pub(super) fn is_current_visit(job: &Planter, jobs: &[Planter]) -> bool {
    macro_bss::validate_planter_layout(jobs).is_ok()
        && jobs.iter().any(|saved| {
            saved.enabled && saved.interval_minutes == job.interval_minutes && saved.same_visit(job)
        })
        && job.is_lane_head(jobs)
}

pub(super) fn completion(job: &Planter, account: &str, now: i64) -> Result<Value> {
    let next = job.deadline_after_completion(now).ok_or_else(|| {
        AppError::InvalidInput(
            "The next planter rotation visit is outside the schedule range".into(),
        )
    })?;
    Ok(json!({
        "jobKind":"planter", "jobId":job.id, "accountId":account,
        "field":job.field, "programId":job.program_id, "builtin":job.builtin,
        "rotation":job.rotation,
        "intervalMinutes":job.interval_minutes,"enabled":job.enabled,
        "previousDueAt":job.next_due_at,"completedAt":now,
        "nextDueAt":next
    }))
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;
    use macro_bss::{BssProfile, PlanterFieldRoute, PlanterRotation, profile_record};

    pub(in crate::services::macros) const DIMENSIONS: (u32, u32) = (120, 60);
    const CROP: (usize, usize) = (40, 12);

    fn crop(a: bool) -> Vec<u8> {
        (0..CROP.0 * CROP.1)
            .flat_map(|i| {
                let stripe = if a { i % CROP.0 } else { i / CROP.0 };
                let b = if stripe % 6 < 2 { 238 } else { 42 };
                [b, b, b, 255]
            })
            .collect()
    }

    pub(in crate::services::macros) fn scenario(field: &str) -> (Planter, Vec<Value>) {
        let job = Planter {
            id: "paper".into(),
            name: "Paper".into(),
            field: field.into(),
            interval_minutes: 30,
            next_due_at: 123,
            enabled: true,
            builtin: Some(PlanterFieldRoute {
                ready_image_id: Some(81),
                result_image_id: Some(82),
            }),
            ..Planter::default()
        };
        let template = |id, x, a| {
            json!({ "kind":"template", "template": {
                "id":id, "name":"Synthetic label", "width":CROP.0, "height":CROP.1,
                "x":x, "y":5, "bgra":STANDARD.encode(crop(a)),
            }})
        };
        let records = vec![
            profile_record(
                "account",
                &BssProfile {
                    automatic_navigation: true,
                    planters: vec![job.clone()],
                    ..BssProfile::default()
                },
            ),
            template(81, 4, true),
            template(82, 57, false),
        ];
        (job, records)
    }

    fn saved_program() -> Value {
        json!({ "version":2, "id":"interaction", "name":"Place planter", "accountId":"account",
            "loops":1, "speed":1.0, "actions":[
                {"kind":"keyDown", "key":30}, {"kind":"wait", "durationMs":100}, {"kind":"keyUp", "key":30},
                {"kind":"mouseDown", "key":1, "x":40, "y":20}, {"kind":"mouseUp", "key":1, "x":40, "y":20}
            ] })
    }

    pub(in crate::services::macros) fn frame(ns: u64, ready: bool, result: bool) -> CapturedFrame {
        let (width, height) = DIMENSIONS;
        let stride = width as usize * 4;
        let mut pixels = vec![0; stride * height as usize];
        for (draw, x, a) in [(ready, 4, true), (result, 57, false)] {
            if draw {
                for (dy, row) in crop(a).as_chunks::<{ CROP.0 * 4 }>().0.iter().enumerate() {
                    let start = (5 + dy) * stride + x * 4;
                    pixels[start..start + row.len()].copy_from_slice(row);
                }
            }
        }
        CapturedFrame {
            width,
            height,
            window_id: 7,
            timestamp_ns: ns,
            pixels,
        }
    }

    pub(in crate::services::macros) fn scene() -> SceneObservation {
        SceneObservation {
            world_visible: true,
            press_e: Some(crate::services::macro_navigation_vision::Detection {
                x: 5,
                y: 5,
                width: 20,
                height: 20,
                scale: 1.0,
                confidence: 1.0,
            }),
            ..crate::services::macro_navigation_vision::detect(&frame(1, false, false), false)
                .unwrap()
        }
    }

    #[test]
    fn ready_requires_an_unambiguous_prompt_and_a_new_result_after_input() {
        let (job, records) = scenario("Clover");
        let mut attempt = Attempt::prepare(job, "account", &records, DIMENSIONS).unwrap();
        let ready = frame(1, true, false);
        let result = frame(2, false, true);
        let both = frame(3, true, true);
        let scene = scene();
        let hive = SceneObservation {
            occupied_hive: scene.press_e,
            ..scene.clone()
        };
        let not_playable = SceneObservation {
            world_visible: false,
            ..scene.clone()
        };
        let missing_e = SceneObservation {
            press_e: None,
            ..scene.clone()
        };
        assert!(attempt.matches(Check::Ready, &scene, &ready));
        assert!(!attempt.matches(Check::Ready, &hive, &ready));
        assert!(!attempt.matches(Check::Ready, &not_playable, &ready));
        assert!(!attempt.matches(Check::Ready, &missing_e, &ready));
        assert!(!attempt.matches(Check::Ready, &scene, &both));
        assert!(!attempt.matches(Check::Result, &scene, &result));
        assert!(
            attempt
                .confirm_result(ScheduleView::fixture(&records), DIMENSIONS, || true)
                .is_err()
        );
        let actions = attempt
            .authorize_input(ScheduleView::fixture(&records), DIMENSIONS, || true)
            .unwrap();
        assert_eq!((actions[0].kind.as_str(), actions[0].key), ("keyDown", 8));
        assert_eq!(actions[1].duration_ms, 100);
        assert_eq!((actions[2].kind.as_str(), actions[2].key), ("keyUp", 8));
        assert!(!attempt.matches(Check::Ready, &scene, &ready));
        assert!(!attempt.matches(Check::Result, &scene, &ready));
        assert!(attempt.matches(Check::Result, &scene, &result));
        attempt
            .confirm_result(ScheduleView::fixture(&records), DIMENSIONS, || true)
            .unwrap();
        assert!(attempt.confirmed());
        assert!(
            attempt
                .authorize_input(ScheduleView::fixture(&records), DIMENSIONS, || true)
                .is_none()
        );
    }

    #[test]
    fn preflight_rejects_non_distinct_blank_deleted_or_off_window_crops() {
        let (job, records) = scenario("Clover");
        for (field, value) in [
            ("bgra", records[1]["template"]["bgra"].clone()),
            ("bgra", json!(STANDARD.encode(vec![0; CROP.0 * CROP.1 * 4]))),
            ("x", json!(100)),
            ("id", json!(81)),
        ] {
            let mut invalid = records.clone();
            invalid[2]["template"][field] = value;
            assert!(Attempt::prepare(job.clone(), "account", &invalid, DIMENSIONS).is_err());
        }
        assert!(Attempt::prepare(job, "account", &records[..2], DIMENSIONS).is_err());
    }

    #[test]
    fn reference_edits_with_the_same_id_never_authorize_or_confirm_old_work() {
        let (mut job, mut records) = scenario("Clover");
        job.program_id = "interaction".into();
        records[0]["profile"]["planters"][0] = json!(job);
        records.push(saved_program());
        let mut attempt = Attempt::prepare(job, "account", &records, DIMENSIONS).unwrap();
        let mut edited = records.clone();
        edited[3]["actions"][1]["durationMs"] = json!(200);
        assert!(
            attempt
                .authorize_input(ScheduleView::fixture(&edited), DIMENSIONS, || true)
                .is_none()
        );
        edited = records.clone();
        edited[1]["template"]["x"] = json!(6);
        assert!(
            attempt
                .authorize_input(ScheduleView::fixture(&edited), DIMENSIONS, || true)
                .is_none()
        );
        assert!(!attempt.input_sent());
        // Renaming without changing any relevant data is fine.
        records[3]["name"] = json!("Renamed");
        records[2]["template"]["name"] = json!("Renamed result");
        let actions = attempt
            .authorize_input(ScheduleView::fixture(&records), DIMENSIONS, || true)
            .unwrap();
        assert_eq!(actions[0].key, 30);
        assert_eq!(actions.last().unwrap().duration_ms, 500);
        edited = records.clone();
        edited.pop();
        assert!(
            attempt
                .confirm_result(ScheduleView::fixture(&edited), DIMENSIONS, || true)
                .is_err()
        );
        edited = records;
        edited[2]["template"]["bgra"] = json!(STANDARD.encode(crop(true)));
        assert!(
            attempt
                .confirm_result(ScheduleView::fixture(&edited), DIMENSIONS, || true)
                .is_err()
        );
        assert!(!attempt.confirmed());
    }

    #[test]
    fn expired_frames_and_edits_after_input_do_not_confirm_a_visit() {
        let (job, records) = scenario("Clover");
        let mut attempt = Attempt::prepare(job.clone(), "account", &records, DIMENSIONS).unwrap();
        let saved = ScheduleView::fixture(&records);
        assert!(
            attempt
                .authorize_input(saved, DIMENSIONS, || false)
                .is_none()
        );
        assert!(!attempt.input_sent());
        assert!(
            attempt
                .authorize_input(saved, DIMENSIONS, || true)
                .is_some()
        );
        assert!(attempt.confirm_result(saved, DIMENSIONS, || false).is_err());

        let mut edited = records.clone();
        edited[0]["profile"]["planters"][0]["intervalMinutes"] = json!(55);
        assert!(
            attempt
                .confirm_result(ScheduleView::fixture(&edited), DIMENSIONS, || true)
                .is_err()
        );
        let pending = completion(&job, "account", 1000).unwrap();
        assert!(
            attempt
                .confirm_result(
                    ScheduleView {
                        pending_updates: std::slice::from_ref(&pending),
                        ..saved
                    },
                    DIMENSIONS,
                    || true
                )
                .is_err()
        );
        assert!(!attempt.confirmed());
    }

    #[test]
    fn changed_or_pending_schedule_cannot_submit_and_completion_merges_only_matching_track() {
        let (job, records) = scenario("Clover");
        let mut attempt = Attempt::prepare(job.clone(), "account", &records, DIMENSIONS).unwrap();
        let pending = completion(&job, "account", 1_000).unwrap();
        assert!(
            attempt
                .authorize_input(
                    ScheduleView {
                        pending_updates: std::slice::from_ref(&pending),
                        ..ScheduleView::fixture(&records)
                    },
                    DIMENSIONS,
                    || true,
                )
                .is_none()
        );
        assert_eq!(pending["nextDueAt"], json!(1_801_000));
        for (field, value) in [
            ("nextDueAt", json!(5)),
            ("field", json!("Pine Tree")),
            ("programId", json!("other")),
            ("builtin", json!({"readyImageId":91, "resultImageId":82})),
        ] {
            let mut edited = records.clone();
            edited[0]["profile"]["planters"][0][field] = value;
            assert!(
                attempt
                    .authorize_input(ScheduleView::fixture(&edited), DIMENSIONS, || true)
                    .is_none()
            );
            assert!(!macro_bss::merge_schedule_completion(&mut edited, &pending));
        }
        let mut edited = records;
        let track = &mut edited[0]["profile"]["planters"][0];
        track["intervalMinutes"] = json!(45);
        track["name"] = json!("Renamed plan");
        assert!(macro_bss::merge_schedule_completion(&mut edited, &pending));
        assert_eq!(
            edited[0]["profile"]["planters"][0]["nextDueAt"],
            json!(2_701_000)
        );
        assert!(!macro_bss::merge_schedule_completion(&mut edited, &pending));
    }

    #[test]
    fn ready_backoff_blocks_only_its_lane_and_a_reshaped_block_invalidates_the_attempt() {
        let (mut job, mut records) = scenario("Clover");
        let block = PlanterRotation {
            lane: 1,
            start_minute: 0,
            duration_minutes: 120,
        };
        job.rotation = Some(block);
        job.next_due_at = block.next_visit(0).unwrap();
        let later = PlanterRotation {
            start_minute: 120,
            ..block
        };
        let mut second = Planter {
            id: "second".into(),
            rotation: Some(later),
            next_due_at: later.next_visit(0).unwrap(),
            ..job.clone()
        };
        let mut jobs = vec![second.clone(), job.clone()];
        let now = second.next_due_at;
        let mut retries = HashMap::new();
        assert_eq!(due(&jobs, now, 0, &retries).unwrap().id, job.id);
        defer(&mut retries, &job, 100);
        assert!(due(&jobs, now, 300_099, &retries).is_none());
        assert_eq!(due(&jobs, now, 300_100, &retries).unwrap().id, job.id);
        second.rotation.as_mut().unwrap().lane = 2;
        jobs[0] = second.clone();
        assert_eq!(due(&jobs, now, 300_099, &retries).unwrap().id, second.id);
        // A timing edit that keeps the same end still invalidates frozen work
        // and lets a new attempt be evaluated without stale backoff.
        jobs[1].rotation = Some(PlanterRotation {
            start_minute: 15,
            duration_minutes: 105,
            ..block
        });
        assert_eq!(due(&jobs, now, 101, &retries).unwrap().id, job.id);
        records[0]["profile"]["planters"] = json!(jobs);
        let mut attempt = Attempt::prepare(job.clone(), "account", &records, DIMENSIONS).unwrap();
        assert!(
            attempt
                .authorize_input(ScheduleView::fixture(&records), DIMENSIONS, || true)
                .is_none()
        );
        let update = completion(&job, "account", now).unwrap();
        assert!(!macro_bss::merge_schedule_completion(&mut records, &update));

        // Newly enabled earlier work makes the frozen second visit stale too.
        second.rotation.as_mut().unwrap().lane = 1;
        jobs[0] = second.clone();
        records[0]["profile"]["planters"] = json!(jobs);
        let mut later_attempt = Attempt::prepare(second, "account", &records, DIMENSIONS).unwrap();
        assert!(
            later_attempt
                .authorize_input(ScheduleView::fixture(&records), DIMENSIONS, || true)
                .is_none()
        );
        jobs[1].enabled = false;
        records[0]["profile"]["planters"] = json!(jobs);
        assert!(
            later_attempt
                .authorize_input(ScheduleView::fixture(&records), DIMENSIONS, || true)
                .is_some()
        );
    }
}
