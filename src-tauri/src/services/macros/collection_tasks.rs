//! Built-in jobs share one detour per gathering pass. Collection timers mark
//! interaction attempts, not inferred rewards.
use super::*;
use crate::services::macro_bss::{self, BssProfile, Collection, JobPriority, Planter};

pub(super) fn refresh_automatic(
    profile: &mut BssProfile,
    account: &str,
    records: &[Value],
    updates: &[Value],
) -> Result<()> {
    let saved = records
        .iter()
        .find(|record| record["kind"] == "bssProfile" && record["accountId"] == account)
        .map(|record| &record["profile"]);
    let get = |key: &str, default: Value| {
        saved
            .and_then(|saved| saved.get(key))
            .cloned()
            .unwrap_or(default)
    };
    // Validate the live jobs independently of the frozen field/controller
    // geometry. Unsupported or recorded automatic jobs must never be run.
    let mut live = BssProfile {
        automatic_navigation: true,
        planters: serde_json::from_value(get("planters", json!([])))?,
        collections: serde_json::from_value(get("collections", json!([])))?,
        job_priority: serde_json::from_value(get("jobPriority", json!(JobPriority::default())))?,
        ..BssProfile::default()
    };
    live.validate()?;
    live.validate_collection_routes(account, records)?;
    overlay_pending(&mut live, account, updates)?;
    profile.planters = live.planters;
    profile.collections = live.collections;
    profile.job_priority = live.job_priority;
    Ok(())
}

fn overlay_pending(profile: &mut BssProfile, account: &str, updates: &[Value]) -> Result<()> {
    let mut records = [macro_bss::profile_record(account, profile)];
    for update in updates {
        macro_bss::merge_schedule_completion(&mut records, update);
    }
    let updated: BssProfile = serde_json::from_value(records[0]["profile"].clone())?;
    profile.collections = updated.collections;
    profile.planters = updated.planters;
    Ok(())
}

pub(super) enum DueJob<'a> {
    Planter(&'a Planter),
    Collection(&'a Collection),
}

pub(super) fn choose<'a>(
    planter: Option<&'a Planter>,
    collection: Option<&'a Collection>,
    priority: JobPriority,
) -> Option<DueJob<'a>> {
    match (planter, collection) {
        (Some(p), Some(c)) => Some(match priority {
            JobPriority::PlantersFirst => DueJob::Planter(p),
            JobPriority::CollectionsFirst => DueJob::Collection(c),
            JobPriority::EarliestDue if c.next_due_at < p.next_due_at => DueJob::Collection(c),
            JobPriority::EarliestDue => DueJob::Planter(p),
        }),
        (Some(p), None) => Some(DueJob::Planter(p)),
        (None, Some(c)) => Some(DueJob::Collection(c)),
        (None, None) => None,
    }
}

#[derive(Debug, PartialEq, Eq)]
pub(super) enum Gate {
    Wait { checks: u8, streak: u8 },
    Ready,
    Unavailable,
}
pub(super) fn observe(checks: u8, streak: u8, matched: bool) -> Gate {
    let checks = checks.saturating_add(1);
    let streak = if matched { streak.saturating_add(1) } else { 0 };
    if streak >= 2 {
        Gate::Ready
    } else if checks >= 8 {
        Gate::Unavailable
    } else {
        Gate::Wait { checks, streak }
    }
}

pub(super) struct Retry {
    job: Collection,
    until: u64,
}

pub(super) fn defer(retries: &mut HashMap<String, Retry>, job: &Collection, elapsed: u64) {
    retries.retain(|_, retry| retry.until > elapsed);
    retries.insert(
        job.id.clone(),
        Retry {
            job: job.clone(),
            until: elapsed.saturating_add(300_000),
        },
    );
}

pub(super) fn retain_current_retries(retries: &mut HashMap<String, Retry>, jobs: &[Collection]) {
    retries.retain(|_, retry| jobs.iter().any(|job| same_visit(job, &retry.job)));
}

pub(super) fn due<'a>(
    jobs: &'a [Collection],
    now: i64,
    elapsed: u64,
    retry_after: &HashMap<String, Retry>,
) -> Option<&'a Collection> {
    jobs.iter()
        .filter(|job| {
            job.enabled
                && job.builtin_key().is_some()
                && job.next_due_at <= now
                && retry_after
                    .get(&job.id)
                    .is_none_or(|retry| elapsed >= retry.until || !same_visit(job, &retry.job))
        })
        .min_by(|left, right| (left.next_due_at, &left.id).cmp(&(right.next_due_at, &right.id)))
}

/// The user can edit a routine during a long detour. Arrival at the old
/// destination cannot authorize input for a replaced or rescheduled job.
pub(super) fn still_due(profile: &BssProfile, launched: &Collection, now: i64) -> bool {
    launched.builtin_key().is_some()
        && launched.next_due_at <= now
        && profile
            .collections
            .iter()
            .any(|current| same_visit(current, launched))
}

pub(super) fn same_visit(current: &Collection, launched: &Collection) -> bool {
    current.id == launched.id
        && current.enabled
        && current.builtin == launched.builtin
        && current.program_id == launched.program_id
        && current.category == launched.category
        && current.interval_minutes == launched.interval_minutes
        && current.next_due_at == launched.next_due_at
}

pub(super) fn interaction_actions() -> Vec<Action> {
    vec![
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
        Action {
            duration_ms: 500,
            ..Action::default()
        },
    ]
}

pub(super) fn completion(job: &Collection, account_id: &str, now: i64) -> Value {
    json!({
        "jobKind":"collection", "jobId":job.id, "accountId":account_id,
        "programId":job.program_id, "builtin":job.builtin_key(),
        "category":job.category, "intervalMinutes":job.interval_minutes,
        "enabled":job.enabled, "previousDueAt":job.next_due_at,
        "completedAt":now,
        "nextDueAt":now.saturating_add(i64::from(job.interval_minutes)*60_000)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    fn job(id: &str, target: &str, deadline: i64) -> Collection {
        Collection {
            id: id.into(),
            builtin: Some(target.into()),
            next_due_at: deadline,
            enabled: true,
            ..Collection::default()
        }
    }
    #[test]
    fn due_selection_honors_timers_backoff_enable_and_stable_order() {
        let mut jobs = vec![
            job("b", "clock", 5),
            job("a", "honeydis", 5),
            job("future", "treatdis", 50),
        ];
        let mut retries = HashMap::new();
        assert_eq!(due(&jobs, 10, 0, &retries).unwrap().id, "a");
        defer(&mut retries, &jobs[1], 0);
        assert_eq!(due(&jobs, 10, 0, &retries).unwrap().id, "b");
        jobs[0].enabled = false;
        assert!(due(&jobs, 10, 299_999, &retries).is_none());
        assert_eq!(due(&jobs, 10, 300_000, &retries).unwrap().id, "a");
        jobs[1].builtin = None;
        jobs[1].program_id = "recorded".into();
        assert!(due(&jobs, 10, 300_000, &retries).is_none());
    }

    #[test]
    fn a_retargeted_or_rescheduled_visit_does_not_inherit_five_minute_backoff() {
        let original = job("visit", "clock", 0);
        let mut retries = HashMap::new();
        defer(&mut retries, &original, 0);
        assert!(due(std::slice::from_ref(&original), 10, 1, &retries).is_none());
        let mut renamed = original.clone();
        renamed.name = "Display name only".into();
        assert!(due(&[renamed], 10, 1, &retries).is_none());
        let mut retargeted = original.clone();
        retargeted.builtin = Some("honeydis".into());
        assert!(due(&[retargeted], 10, 1, &retries).is_some());
        let mut reconfigured = original.clone();
        reconfigured.interval_minutes += 1;
        assert!(due(&[reconfigured], 10, 1, &retries).is_some());
        let mut rescheduled = original;
        rescheduled.next_due_at = 10;
        assert!(due(&[rescheduled], 10, 1, &retries).is_some());
    }
    #[test]
    fn built_in_planters_and_collections_share_the_same_priority_and_due_filters() {
        let (planter, records) = super::super::planter_tasks::tests::scenario("Clover");
        let mut profile: BssProfile =
            serde_json::from_value(records[0]["profile"].clone()).unwrap();
        let collection = job("clock", "clock", 5);
        let empty = HashMap::new();
        let both = |priority| choose(Some(&planter), Some(&collection), priority);
        assert!(matches!(
            both(JobPriority::PlantersFirst),
            Some(DueJob::Planter(_))
        ));
        assert!(matches!(
            both(JobPriority::CollectionsFirst),
            Some(DueJob::Collection(_))
        ));
        assert!(matches!(
            both(JobPriority::EarliestDue),
            Some(DueJob::Collection(_))
        ));
        use super::super::planter_tasks as planters;
        let mut retry = HashMap::new();
        planters::defer(&mut retry, &planter, 0);
        assert!(planters::due(&profile.planters, 120, 300_000, &empty).is_none());
        assert!(planters::due(&profile.planters, 123, 299_999, &retry).is_none());
        assert!(planters::due(&profile.planters, 123, 300_000, &retry).is_some());
        let update = planters::completion(&planter, "account", 200).unwrap();
        overlay_pending(&mut profile, "account", &[update]).unwrap();
        let not_due = planters::due(&profile.planters, 200, 300_000, &retry);
        assert!(matches!(
            choose(not_due, Some(&collection), JobPriority::PlantersFirst),
            Some(DueJob::Collection(_))
        ));
    }
    #[test]
    fn attempted_interaction_update_retains_target_identity_and_compare_base() {
        let job = job("clock-id", "clock", 123);
        let update = completion(&job, "account", 1000);
        assert_eq!(update["builtin"], "clock");
        assert_eq!(update["previousDueAt"], 123);
        assert_eq!(update["nextDueAt"], 3_601_000);
        assert_eq!(
            crate::services::macro_bss::completion_job(&update)
                .unwrap()
                .1,
            "clock-id"
        );
        let actions = interaction_actions();
        assert_eq!(
            actions.iter().map(|action| action.duration_ms).sum::<u32>(),
            600
        );
        assert_eq!((actions[0].kind.as_str(), actions[0].key), ("keyDown", 8));
        assert_eq!((actions[2].kind.as_str(), actions[2].key), ("keyUp", 8));
    }
    #[test]
    fn prompt_gate_requires_consecutive_fresh_matches_and_fails_finitely() {
        assert_eq!(
            observe(0, 0, true),
            Gate::Wait {
                checks: 1,
                streak: 1
            }
        );
        assert_eq!(
            observe(1, 1, false),
            Gate::Wait {
                checks: 2,
                streak: 0
            }
        );
        assert_eq!(observe(7, 1, true), Gate::Ready);
        assert_eq!(observe(7, 0, false), Gate::Unavailable);
    }
    #[test]
    fn pending_attempts_advance_the_next_compare_base_before_redispatch() {
        let job = job("honey", "honeydis", 0);
        let mut profile = BssProfile {
            automatic_navigation: true,
            collections: vec![job.clone()],
            ..BssProfile::default()
        };
        let update = completion(&job, "account", 1000);
        overlay_pending(&mut profile, "account", &[update]).unwrap();
        assert_eq!(profile.collections[0].next_due_at, 3_601_000);
        assert!(due(&profile.collections, 1000, 0, &HashMap::new()).is_none());
        let later = completion(&profile.collections[0], "account", 4_000_000);
        assert_eq!(later["previousDueAt"], 3_601_000);
    }

    #[test]
    fn changed_or_already_serviced_collection_cannot_send_input_at_the_old_destination() {
        let launched = job("honey", "honeydis", 500);
        let mut profile = BssProfile {
            automatic_navigation: true,
            collections: vec![launched.clone()],
            ..BssProfile::default()
        };
        assert!(still_due(&profile, &launched, 500));
        assert!(!still_due(&profile, &launched, 499));
        profile.collections[0].name = "Renamed".into();
        assert!(still_due(&profile, &launched, 500));
        profile.collections[0].enabled = false;
        assert!(!still_due(&profile, &launched, 500));
        profile.collections[0].enabled = true;
        profile.collections[0].builtin = Some("clock".into());
        assert!(!still_due(&profile, &launched, 500));
        profile.collections[0] = launched.clone();
        overlay_pending(
            &mut profile,
            "account",
            &[completion(&launched, "account", 500)],
        )
        .unwrap();
        assert!(!still_due(&profile, &launched, 500));
        profile.collections.clear();
        assert!(!still_due(&profile, &launched, 500));
    }
}
