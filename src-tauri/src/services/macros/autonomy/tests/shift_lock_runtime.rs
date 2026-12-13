use super::*;
use crate::services::{macros::tests::fake_engine, monitor::tests::session_fixture};

const FRAME_SIZE: (u32, u32) = (640, 480);
const WINDOW: u64 = 77;

fn set_view(engine: &MacroService, enabled_icon: bool) {
    set_frame(engine, true, enabled_icon);
}

fn set_frame(engine: &MacroService, world: bool, enabled_icon: bool) {
    let (width, height) = FRAME_SIZE;
    let mut pixels = vec![0; (width * height * 4) as usize];
    for (i, pixel) in pixels.as_chunks_mut::<4>().0.iter_mut().enumerate() {
        // World texture only in the central band, away from icon recognition.
        let (x, y) = (i % width as usize, i / width as usize);
        let luma = if world && (160..400).contains(&y) {
            ((x * 13 + y * 3) % 128 + 52) as u8
        } else {
            72
        };
        pixel.copy_from_slice(&[luma, luma, luma, 255]);
    }
    if enabled_icon {
        let icon =
            include_bytes!("../../../../../../native/macro/navigation-assets/shiftlock.rgba");
        for (i, &[r, g, b, a]) in icon.as_chunks::<4>().0.iter().enumerate() {
            if a != 0 {
                let start = ((432 + i / 25) * width as usize + 12 + i % 25) * 4;
                pixels[start..start + 4].copy_from_slice(&[b, g, r, 255]);
            }
        }
    }
    // fake_engine checks that this library is the deterministic test adapter.
    // The adapter copies these bytes synchronously.
    unsafe {
        engine
            .native
            .as_ref()
            .unwrap()
            .library
            .get::<unsafe extern "C" fn(u32, u32, *const u8)>(b"sentra_fake_set_frame\0")
            .unwrap()(width, height, pixels.as_ptr());
    }
}

fn key_downs(engine: &MacroService, key: u32) -> usize {
    // No real input engine exports this symbol.
    unsafe {
        engine
            .native
            .as_ref()
            .unwrap()
            .library
            .get::<unsafe extern "C" fn(u32) -> usize>(b"sentra_fake_key_downs\0")
            .unwrap()(key)
    }
}

fn at_field() -> (AutonomousRun, NavEffect) {
    let (mut run, departure) = run_at_owned_hive_in(2, "Pine Tree", WINDOW);
    let observe = run
        .controller
        .tick(NavInput {
            now_ms: 4,
            event: NavEvent::Completed {
                run_epoch: departure.run_epoch,
                sequence: departure.sequence,
                success: true,
            },
        })
        .unwrap();
    let gather = run
        .controller
        .tick(NavInput {
            now_ms: 5,
            event: NavEvent::Frame {
                run_epoch: observe.run_epoch,
                sequence: observe.sequence,
                frame: FreshWindowFrame {
                    window_id: WINDOW,
                    timestamp_ns: 5,
                    observed_at_ms: 5,
                    focused: true,
                    visible: true,
                    input_active: false,
                },
                scene: crate::services::macro_navigation::SceneObservation {
                    alive: true,
                    movement_delta: Some(0.12),
                    ..Default::default()
                },
            },
        })
        .unwrap();
    assert!(matches!(gather.kind, NavEffectKind::Gather { .. }));
    run.started = Instant::now() - Duration::from_millis(6);
    run.last_frame_ns = 5;
    run.dimensions = FRAME_SIZE;
    (run, gather)
}

fn gather_run(
    session: &Session,
    shift_lock: bool,
    with_hotbar: bool,
    seconds: u32,
) -> AutonomousRun {
    let (mut run, gather) = at_field();
    run.profile.field = "Pine Tree".into();
    run.profile.pattern = "script".into();
    run.profile.script_pattern = Some(macro_bss::ScriptPattern {
        name: "Camera trace".into(),
        source: format!(
            "KeyPress(Key.RotLeft) KeyPress(Key.RotRight) Sleep({})",
            seconds * 1000 - 400
        ),
    });
    run.profile.tool_clicks = false;
    run.profile.gather_seconds = seconds;
    run.profile.gather_shift_lock = shift_lock;
    if with_hotbar {
        run.profile.consumables.push(macro_bss::HotbarConsumable {
            id: "rule".into(),
            enabled: true,
            slot: 3,
            interval_seconds: 300,
        });
    }
    run.prepare(gather, &session.account_id, &[], (320, 240))
        .unwrap();
    run
}

fn offset_run(session: &Session) -> AutonomousRun {
    let (mut run, gather) = at_field();
    let profile = BssProfile {
        automatic_navigation: true,
        pattern: "stationary".into(),
        field_position: macro_bss::FieldPosition::TopRight,
        field_offset_studs: 8,
        gather_shift_lock: true,
        tool_clicks: false,
        gather_seconds: 1,
        movement: Some(MovementCalibration {
            speed_studs_per_second: 8.0,
            ..MovementCalibration::default()
        }),
        ..BssProfile::default()
    };
    run.profile.field_rotation = vec![macro_bss::GatherField::from_profile(
        &profile,
        "pine".into(),
    )];
    run.prepare(gather, &session.account_id, &[], (320, 240))
        .unwrap();
    run
}

fn client() -> Session {
    let mut session = session_fixture("shift-lock");
    session.place_id = macro_bss::PLACE_ID;
    session.status = SessionStatus::Running;
    session
}

fn drive(engine: &mut MacroService, session: &Session, id: u64, run: &mut AutonomousRun) {
    // Advance just the host observation interval; the native playback clock
    // remains real and is checked separately through the fake adapter.
    run.started -= Duration::from_millis(2);
    let status = engine.native().unwrap().status(id).unwrap();
    engine.drive_autonomous(session, &[], &status, run).unwrap();
}

fn wait_for_status(engine: &mut MacroService, id: u64, ready: impl Fn(&Status) -> bool) -> Status {
    let deadline = Instant::now() + Duration::from_secs(3);
    loop {
        let status = engine.native().unwrap().status(id).unwrap();
        if ready(&status) {
            return status;
        }
        assert!(
            Instant::now() < deadline,
            "native cursor did not reach the checkpoint"
        );
        std::thread::sleep(Duration::from_millis(2));
    }
}

#[test]
#[ignore = "requires SENTRA_MACRO_FAKE_DYLIB (offline C++ fake adapter)"]
fn gather_dispatch_uses_the_frame_with_the_enabled_icon() {
    for with_hotbar in [false, true] {
        let (mut engine, _temp) = fake_engine();
        let session = client();
        let id = engine.context(&session).unwrap();
        let mut run = gather_run(&session, true, with_hotbar, 5);
        let mut started_on = Vec::new();
        for enabled_icon in [true, false] {
            let was_running = run.runner.as_ref().unwrap().batch_running;
            set_view(&engine, enabled_icon);
            drive(&mut engine, &session, id, &mut run);
            let scene = run.last_scene.as_ref().unwrap();
            assert!(scene.world_visible);
            assert_eq!(scene.shift_lock, enabled_icon.then_some(true));
            if !was_running && run.runner.as_ref().unwrap().batch_running {
                started_on.push(scene.shift_lock);
            }
        }
        engine.native().unwrap().control(id, 3).unwrap();
        assert_eq!(started_on, [Some(true)], "with hotbar: {with_hotbar}");
        assert_eq!(run.active_hotbar.is_some(), with_hotbar);
        assert_eq!(
            key_downs(&engine, 225),
            0,
            "must not toggle an enabled icon"
        );
    }
}

#[test]
#[ignore = "requires SENTRA_MACRO_FAKE_DYLIB (offline C++ fake adapter)"]
fn an_opted_in_gather_taps_shift_once_and_waits_for_a_live_post_release_icon() {
    let (mut engine, _temp) = fake_engine();
    let session = client();
    let id = engine.context(&session).unwrap();
    let mut run = gather_run(&session, true, true, 5);
    set_view(&engine, false);
    drive(&mut engine, &session, id, &mut run);
    assert!(run.runner.as_ref().unwrap().batch_running);
    assert!(run.active_hotbar.is_none());
    let completed = wait_for_status(&mut engine, id, |status| status.state == 3);
    assert_eq!((completed.keys, completed.buttons), (0, 0));
    for (world, icon) in [(false, true), (true, false)] {
        set_frame(&engine, world, icon);
        drive(&mut engine, &session, id, &mut run);
        assert!(!run.runner.as_ref().unwrap().batch_running);
        assert!(run.active_hotbar.is_none());
        assert_eq!(key_downs(&engine, 225), 1);
    }
    set_view(&engine, true);
    drive(&mut engine, &session, id, &mut run);
    assert!(run.runner.as_ref().unwrap().batch_running);
    assert!(run.active_hotbar.is_some());
    assert_eq!(key_downs(&engine, 225), 1);
    engine.native().unwrap().control(id, 3).unwrap();
}

#[test]
#[ignore = "requires SENTRA_MACRO_FAKE_DYLIB (offline C++ fake adapter)"]
fn gather_resume_requires_an_enabled_icon_without_replaying_a_released_tap() {
    for shift_lock in [true, false] {
        let (mut engine, _temp) = fake_engine();
        let session = client();
        let id = engine.context(&session).unwrap();
        let mut run = gather_run(&session, shift_lock, false, 5);
        set_view(&engine, shift_lock);
        for _ in 0..2 {
            if !run.runner.as_ref().unwrap().batch_running {
                drive(&mut engine, &session, id, &mut run);
            }
        }
        wait_for_status(&mut engine, id, |status| {
            status.dispatched == 4 && status.keys == 0
        });
        engine.autonomous.insert(session.id.clone(), run);
        assert!(engine.control_autonomous(id, 1).unwrap());
        let paused = engine.native().unwrap().status(id).unwrap();
        assert_eq!((paused.state, paused.keys, paused.buttons), (2, 0, 0));
        set_view(&engine, false);
        if shift_lock {
            let error = engine.control_autonomous(id, 2).unwrap_err();
            assert!(matches!(error, AppError::Conflict(_)));
            assert!(error.to_string().contains("Shift Lock"));
            let blocked = engine.native().unwrap().status(id).unwrap();
            assert_eq!(
                (blocked.state, blocked.index, blocked.dispatched),
                (2, paused.index, paused.dispatched)
            );
            assert!(engine.autonomous[&session.id].controller.is_paused());
            set_view(&engine, true);
        }
        assert!(engine.control_autonomous(id, 2).unwrap());
        let resumed = engine.native().unwrap().status(id).unwrap();
        assert_eq!((resumed.state, resumed.dispatched), (1, paused.dispatched));
        assert!(!engine.autonomous[&session.id].controller.is_paused());
        assert_eq!(
            (
                key_downs(&engine, 54),
                key_downs(&engine, 55),
                key_downs(&engine, 225)
            ),
            (1, 1, 0)
        );
        engine.control_autonomous(id, 3).unwrap();
    }
}

#[test]
#[ignore = "requires SENTRA_MACRO_FAKE_DYLIB (offline C++ fake adapter)"]
fn completed_shift_lock_gather_hands_off_without_the_icon_or_losing_its_receipt() {
    let (mut engine, _temp) = fake_engine();
    let session = client();
    let id = engine.context(&session).unwrap();
    let mut run = gather_run(&session, true, true, 1);
    set_view(&engine, true);
    drive(&mut engine, &session, id, &mut run);
    let completed = wait_for_status(&mut engine, id, |status| status.state == 3);
    assert_eq!((completed.keys, completed.buttons), (0, 0));
    assert!(run.active_hotbar.is_some());
    engine.autonomous.insert(session.id.clone(), run);
    assert!(engine.control_autonomous(id, 1).unwrap());
    set_view(&engine, false);
    assert!(engine.control_autonomous(id, 2).unwrap());
    let mut run = engine.autonomous.remove(&session.id).unwrap();
    drive(&mut engine, &session, id, &mut run);
    assert_eq!(run.controller.phase(), NavPhase::ReturnToHive);
    assert!(run.active_hotbar.is_none());
    let profile = run.selected_profile("Pine Tree").unwrap();
    assert_eq!(
        run.hotbar.visit(None, &profile).unwrap().remaining_ms,
        [299_000]
    );
    assert_eq!(key_downs(&engine, 225), 0);
    assert_eq!((key_downs(&engine, 54), key_downs(&engine, 55)), (1, 1));
}

#[test]
#[ignore = "requires SENTRA_MACRO_FAKE_DYLIB (offline C++ fake adapter)"]
fn offset_gather_waits_for_released_retrace_before_same_hive_return() {
    let (mut engine, _temp) = fake_engine();
    let session = client();
    let id = engine.context(&session).unwrap();
    let mut run = offset_run(&session);
    let Some(Operation::Gather {
        actions,
        moving: true,
        ..
    }) = run.runner.as_ref().unwrap().operations.front()
    else {
        panic!("even Stationary needs a moving batch when offset from the route");
    };
    let retrace_wait = actions
        .iter()
        .position(|action| action.kind == "keyDown" && action.key == 22)
        .unwrap() as u32
        + 2;
    set_view(&engine, true);
    drive(&mut engine, &session, id, &mut run);
    wait_for_status(&mut engine, id, |status| {
        status.state == 1 && status.index == retrace_wait && status.keys == 2
    });
    assert_eq!(run.controller.phase(), NavPhase::Gather);
    assert_eq!((key_downs(&engine, 26), key_downs(&engine, 7)), (1, 1));
    engine.autonomous.insert(session.id.clone(), run);

    assert!(engine.control_autonomous(id, 1).unwrap());
    let paused = engine.native().unwrap().status(id).unwrap();
    assert_eq!(
        (paused.state, paused.index, paused.keys, paused.buttons),
        (2, retrace_wait, 0, 0)
    );
    set_view(&engine, false);
    assert!(matches!(
        engine.control_autonomous(id, 2),
        Err(AppError::Conflict(_))
    ));
    let blocked = engine.native().unwrap().status(id).unwrap();
    assert_eq!((blocked.state, blocked.dispatched), (2, paused.dispatched));
    assert_eq!(
        engine.autonomous[&session.id].controller.phase(),
        NavPhase::Gather
    );
    set_view(&engine, true);
    assert!(engine.control_autonomous(id, 2).unwrap());
    let completed = wait_for_status(&mut engine, id, Status::released_completion);
    assert!(completed.index > retrace_wait);
    assert_eq!((key_downs(&engine, 26), key_downs(&engine, 7)), (1, 1));
    assert_eq!((key_downs(&engine, 22), key_downs(&engine, 4)), (2, 2)); // Resume only restores held WASD.
    assert_eq!((key_downs(&engine, 225), key_downs(&engine, 8)), (0, 0));

    let mut run = engine.autonomous.remove(&session.id).unwrap();
    drive(&mut engine, &session, id, &mut run);
    assert_eq!(run.controller.phase(), NavPhase::ReturnToHive);
    assert_eq!(run.return_context("Pine Tree").hive_slot, 2);
}

#[test]
#[ignore = "requires SENTRA_MACRO_FAKE_DYLIB (offline C++ fake adapter)"]
fn stopping_or_releasing_an_offset_walk_withdraws_its_return() {
    for command in [3, 4] {
        let (mut engine, _temp) = fake_engine();
        let session = client();
        let id = engine.context(&session).unwrap();
        let mut run = offset_run(&session);
        set_view(&engine, true);
        drive(&mut engine, &session, id, &mut run);
        wait_for_status(&mut engine, id, |status| {
            status.index == 2 && status.keys == 2
        });
        engine.autonomous.insert(session.id.clone(), run);

        assert!(engine.control_autonomous(id, command).unwrap());
        assert!(!engine.autonomous.contains_key(&session.id));
        assert!(!engine.control_autonomous(id, 2).unwrap());
        let stopped = engine.native().unwrap().status(id).unwrap();
        assert_eq!((stopped.state, stopped.keys, stopped.buttons), (4, 0, 0));
        for key in [22, 4, 8] {
            assert_eq!(key_downs(&engine, key), 0, "no retrace or return input");
        }
    }
}
