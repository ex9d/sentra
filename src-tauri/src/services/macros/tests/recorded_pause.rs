use super::*;
use crate::services::{macro_bss, monitor::tests::session_fixture};

fn client() -> Session {
    let mut session = session_fixture("recorded-pause");
    session.place_id = macro_bss::PLACE_ID;
    session.status = SessionStatus::Running;
    session
}

fn completed_batch(
    engine: &mut MacroService,
    session: &Session,
    program: &Program,
    schedule: BssSchedule,
    records: &[Value],
) -> Status {
    let id = engine.context(session).unwrap();
    let native = engine.native.as_ref().unwrap();
    let target = native.status(id).unwrap().target;
    assert_eq!((target.pid, target.window), (42, 77));
    assert_eq!(
        engine.start(session, program, records).unwrap()["contextId"],
        id
    );
    engine.scheduled.insert(session.id.clone(), schedule);
    await_completion(engine, id)
}

fn await_completion(engine: &MacroService, id: u64) -> Status {
    let deadline = Instant::now() + Duration::from_secs(3);
    loop {
        let status = engine.native.as_ref().unwrap().status(id).unwrap();
        if status.state == 3 {
            assert_eq!((status.keys, status.buttons), (0, 0));
            return status;
        }
        assert_eq!(status.state, 1, "{}", message(&status.message));
        assert!(Instant::now() < deadline, "fake playback never completed");
        std::thread::sleep(Duration::from_millis(2));
    }
}

fn control(engine: &mut MacroService, all: bool, id: u64, command: u32, records: &[Value]) {
    if all {
        assert_eq!(
            engine.control_all(command, records).unwrap()["errors"],
            json!([])
        );
    } else {
        engine.control(id, command, records).unwrap();
    }
}

fn set_fake_focus(engine: &MacroService, focused: bool) {
    // fake_engine checked the test adapter's identity before exposing it.
    let native = engine.native.as_ref().unwrap();
    unsafe {
        native
            .library
            .get::<unsafe extern "C" fn(u32)>(b"sentra_fake_set_focused\0")
            .unwrap()(u32::from(focused));
    }
}

fn assert_completed_gather_pauses(all: bool) {
    let (mut engine, _temp) = fake_engine();
    let session = client();
    let sessions = std::slice::from_ref(&session);
    let mut schedule = scheduled_profile();
    schedule.profile.planters.clear();
    schedule.profile.pattern = "stationary".into();
    schedule.profile.gather_seconds = 1;
    schedule.profile.loops = 2;
    schedule.profile.tool_clicks = false;
    schedule.profile.consumables = vec![macro_bss::HotbarConsumable {
        id: "rule".into(),
        slot: 3,
        interval_seconds: 10,
        enabled: true,
    }];
    schedule.cycles = 0;
    schedule.active = Some(BssTask::Gather {
        field_id: None,
        finishes_round: true,
        ends_at: RecordedAnchor::Hive,
        hotbar: schedule.hotbar.visit(None, &schedule.profile),
    });
    schedule.profile.validate().unwrap();
    let records = records_for_schedule(&schedule);
    // A shortened batch exercises native checkpoints and one real (fake
    // adapter) submission without waiting for a full authored hotbar interval.
    let mut program = migrate(records[0].clone()).unwrap();
    program.id = "first-gather".into();
    program.actions = vec![
        Action {
            gather_timing: Some(GatherTiming::Checkpoint(1_000)),
            ..Action::default()
        },
        Action {
            gather_timing: Some(GatherTiming::HotbarTap(0)),
            key: 32,
            duration_ms: hotbar::TAP_MS,
            ..Action::default()
        },
        Action {
            gather_timing: Some(GatherTiming::Checkpoint(1_250)),
            ..Action::default()
        },
    ];
    let done = completed_batch(&mut engine, &session, &program, schedule, &records);
    assert_eq!(done.dispatched, 2);
    assert_eq!(
        engine.snapshot(sessions, &records).unwrap()["runtimes"][0]["state"],
        "running"
    );

    control(&mut engine, all, done.id, 1, &records);
    assert!(matches!(
        engine.start(&session, &program, &records),
        Err(AppError::Conflict(_))
    ));
    assert!(matches!(
        engine.record_start(&session),
        Err(AppError::Conflict(_))
    ));
    set_fake_focus(&engine, false);
    if all {
        let result = engine.control_all(2, &records).unwrap();
        assert_eq!(result["errors"][0]["id"], done.id);
    } else {
        assert!(matches!(
            engine.control(done.id, 2, &records),
            Err(AppError::Conflict(_))
        ));
    }
    for _ in 0..2 {
        assert!(engine.tick(sessions, &records).is_empty());
        let snapshot = engine.snapshot(sessions, &records).unwrap();
        let row = &snapshot["runtimes"][0];
        assert_eq!(row["state"], "paused", "Pause must park the host handoff");
        assert_eq!(row["programId"], program.id);
        assert_eq!(row["dispatchedEvents"], done.dispatched);
        let native = engine.native.as_ref().unwrap();
        assert_eq!(native.status(done.id).unwrap().state, 3);
        let progress = native.gather_progress(done.id).unwrap();
        assert_eq!(
            (progress.elapsed_ms, progress.after_tap_ms[0]),
            (1_250, 1_080)
        );
    }

    set_fake_focus(&engine, true);
    control(&mut engine, all, done.id, 2, &records);
    assert!(engine.tick(sessions, &records).is_empty());
    assert_ne!(engine.runtimes[&session.id].program_id, program.id);
    let schedule = &engine.scheduled[&session.id];
    assert_eq!(schedule.cycles, 1);
    assert_eq!(
        schedule
            .hotbar
            .visit(None, &schedule.profile)
            .unwrap()
            .remaining_ms,
        [9_830],
        "credit the parked batch's receipt exactly once, before replacing it"
    );
    engine.control(done.id, 3, &records).unwrap();
}

#[test]
#[ignore = "requires SENTRA_MACRO_FAKE_DYLIB (offline C++ fake adapter)"]
fn accepted_pause_still_blocks_handoff_if_native_later_completes() {
    let (mut engine, _temp) = fake_engine();
    let session = client();
    let sessions = std::slice::from_ref(&session);
    let mut schedule = scheduled_profile();
    schedule.profile.planters.clear();
    schedule.profile.pattern = "stationary".into();
    schedule.profile.gather_seconds = 1;
    let mut records = records_for_schedule(&schedule);
    records[0]["actions"][0]["durationMs"] = json!(500);
    let program = migrate(records[0].clone()).unwrap();
    let id = engine.start(&session, &program, &records).unwrap()["contextId"]
        .as_u64()
        .unwrap();
    engine.scheduled.insert(session.id.clone(), schedule);

    engine.control(id, 1, &records).unwrap();
    assert_eq!(engine.native.as_ref().unwrap().status(id).unwrap().state, 2);
    engine.control(id, 2, &records).unwrap();
    assert_eq!(engine.native.as_ref().unwrap().status(id).unwrap().state, 1);
    engine.control(id, 1, &records).unwrap();
    assert_eq!(engine.native.as_ref().unwrap().status(id).unwrap().state, 2);
    // Emulate the native worker finalizing after Pause succeeded but before
    // the watchdog next checks status. This input-free batch can finish
    // without sending anything, and there is no host Resume here.
    engine.native.as_ref().unwrap().control(id, 2).unwrap();
    await_completion(&engine, id);
    assert!(engine.tick(sessions, &records).is_empty());
    let snapshot = engine.snapshot(sessions, &records).unwrap();
    assert_eq!(snapshot["runtimes"][0]["programId"], program.id);
    assert_eq!(snapshot["runtimes"][0]["state"], "paused");
    engine.control(id, 3, &records).unwrap();
    assert!(!engine.has_bss_run(&session.id));
    assert!(engine.tick(sessions, &records).is_empty());
}

#[test]
#[ignore = "requires SENTRA_MACRO_FAKE_DYLIB (offline C++ fake adapter)"]
fn individual_pause_parks_completed_gather() {
    assert_completed_gather_pauses(false);
}

#[test]
#[ignore = "requires SENTRA_MACRO_FAKE_DYLIB (offline C++ fake adapter)"]
fn pause_all_parks_completed_gather() {
    assert_completed_gather_pauses(true);
}

#[test]
#[ignore = "requires SENTRA_MACRO_FAKE_DYLIB (offline C++ fake adapter)"]
fn pause_discards_completed_but_unacknowledged_recorded_detours() {
    let (mut engine, _temp) = fake_engine();
    let session = client();
    let sessions = std::slice::from_ref(&session);
    for planter in [false, true] {
        for all in [false, true] {
            let (mut schedule, program_index) = if planter {
                (scheduled_profile(), 2)
            } else {
                let mut schedule = collection_schedule();
                schedule.profile.planters.clear();
                (schedule, 3)
            };
            let mut records = records_for_schedule(&schedule);
            records[program_index]["actions"] = json!([
                {"kind": "keyDown", "key": 8}, {"kind": "keyUp", "key": 8}
            ]);
            let program = schedule
                .next_program(false, 1, "account", &records, (4, 4))
                .unwrap()
                .unwrap();
            let done = completed_batch(&mut engine, &session, &program, schedule, &records);
            assert_eq!(done.dispatched, 2);

            control(&mut engine, all, done.id, 1, &records);
            assert!(
                engine.tick(sessions, &records).is_empty(),
                "Pause credited a detour before the watchdog acknowledged it (planter={planter}, all={all})"
            );
            assert!(!engine.has_bss_run(&session.id));
            control(&mut engine, true, done.id, 2, &records);
            let native = engine.native.as_ref().unwrap().status(done.id).unwrap();
            assert_eq!((native.state, native.dispatched), (4, done.dispatched));
        }
    }
}
