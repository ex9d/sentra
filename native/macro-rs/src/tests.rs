//! These tests verify runtime decisions against an in-memory Rust adapter.
//! They do not demonstrate operating-system delivery or game acceptance.
use crate::{abi::*, engine, fake, platform};
use std::{
    sync::MutexGuard,
    thread,
    time::{Duration, Instant},
};

struct Fixture {
    _serial: MutexGuard<'static, ()>,
}
impl Fixture {
    fn new() -> Self {
        let serial = engine::lock(&fake::TEST_SERIAL);
        fake::set_fail_release(false);
        fake::set_emergency(false);
        engine::reset_tests();
        fake::reset();
        Self { _serial: serial }
    }
    fn context(&self) -> u64 {
        let id = engine::create(SMTarget {
            pid: 42,
            ..Default::default()
        })
        .unwrap();
        assert_eq!(engine::status(id).unwrap().target.window, 77);
        id
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        fake::set_fail_release(false);
        fake::set_emergency(false);
        engine::shutdown();
    }
}
fn key(kind: u32, code: u32, delay_ms: u32) -> SMAction {
    SMAction {
        kind,
        code,
        delay_ms,
        ..Default::default()
    }
}
fn await_condition(mut condition: impl FnMut() -> bool) {
    let deadline = Instant::now() + Duration::from_secs(3);
    while !condition() {
        assert!(
            Instant::now() < deadline,
            "deterministic runtime condition timed out"
        );
        thread::sleep(Duration::from_millis(2));
    }
}
fn await_state(id: u64, state: u32) {
    await_condition(|| engine::status(id).unwrap().state == state);
}

#[test]
fn explicit_focus_restores_pinned_window_without_input_or_permission_prompts() {
    let fixture = Fixture::new();
    let id = fixture.context();
    fake::set_focus(false);
    fake::set_minimized(true);
    engine::focus(id).unwrap();
    let status = engine::status(id).unwrap();
    assert_eq!(
        (status.target.window, status.focused, status.minimized),
        (77, 1, 0)
    );
    assert_eq!(status.state, engine::IDLE);
    assert_eq!(fake::focus_requests(), 1);
    assert_eq!(fake::permission_requests(), 0);
    assert!(fake::events().is_empty());
    engine::start(id, vec![key(1, 4, 0), key(2, 4, 0)], 1, 1.0).unwrap();
    await_state(id, engine::COMPLETED);
}

#[test]
fn playback_does_not_implicitly_focus_and_focus_requires_observed_readiness() {
    let fixture = Fixture::new();
    let id = fixture.context();
    fake::set_focus(false);
    assert!(engine::start(id, vec![key(1, 4, 0)], 1, 1.0).is_err());
    assert_eq!(fake::focus_requests(), 0);
    fake::set_focus_effective(false);
    assert!(engine::focus(id).unwrap_err().contains("foreground focus"));
    assert!(fake::events().is_empty());
    fake::set_permissions(false);
    assert!(engine::focus(id).unwrap_err().contains("Accessibility"));
    assert_eq!(fake::permission_requests(), 0);
    fake::set_exists(false);
    assert!(engine::focus(id).unwrap_err().contains("unavailable"));
    fake::set_exists(true);
    fake::set_emergency(true);
    let attempted = fake::focus_requests();
    assert!(engine::focus(id).unwrap_err().contains("Emergency Stop"));
    assert_eq!(fake::focus_requests(), attempted);
    fake::set_emergency(false);
    engine::destroy(id).unwrap();
    let attempted = fake::focus_requests();
    assert!(engine::focus(id).unwrap_err().contains("does not exist"));
    assert_eq!(fake::focus_requests(), attempted);
}

#[test]
fn focus_cannot_steal_another_active_macros_foreground_ownership() {
    let fixture = Fixture::new();
    let first = fixture.context();
    let second = fixture.context();
    engine::start(first, vec![key(1, 4, 500)], 1, 1.0).unwrap();
    assert!(engine::focus(second)
        .unwrap_err()
        .contains("Another focused macro"));
    assert_eq!(fake::focus_requests(), 0);
    engine::control(first, 3).unwrap();
}

#[test]
fn finite_loops_preserve_timing_and_speed() {
    let fixture = Fixture::new();
    let id = fixture.context();
    let began = Instant::now();
    engine::start(id, vec![key(1, 26, 0), key(2, 26, 80)], 2, 2.0).unwrap();
    await_state(id, engine::COMPLETED);
    assert!(began.elapsed() >= Duration::from_millis(75));
    let status = engine::status(id).unwrap();
    assert_eq!(
        (
            status.completed_loops,
            status.dispatched_events,
            status.held_keys
        ),
        (2, 4, 0)
    );
    assert_eq!(
        fake::events()
            .iter()
            .filter(|event| event.kind == 1)
            .count(),
        2
    );
}

#[test]
fn pause_releases_ownership_and_restores_modifiers_before_letters() {
    let fixture = Fixture::new();
    let first = fixture.context();
    let second = fixture.context();
    let actions = vec![
        key(1, 4, 0),
        key(1, 0xe1, 0),
        key(2, 4, 500),
        key(2, 0xe1, 0),
    ];
    engine::start(first, actions.clone(), 1, 1.0).unwrap();
    await_condition(|| engine::status(first).unwrap().held_keys == 2);
    assert!(engine::start(second, actions.clone(), 1, 1.0).is_err());
    engine::control(first, 1).unwrap();
    assert_eq!(engine::status(first).unwrap().held_keys, 0);
    thread::sleep(Duration::from_millis(80));
    assert_eq!(engine::status(first).unwrap().state, engine::PAUSED);
    engine::start(second, actions.clone(), 1, 1.0).unwrap();
    assert!(engine::control(first, 2).is_err());
    engine::control(second, 3).unwrap();
    let before_restore = fake::events().len();
    engine::control(first, 2).unwrap();
    await_condition(|| engine::status(first).unwrap().held_keys == 2);
    let events = fake::events();
    assert_eq!(events[before_restore].key, 0xe1);
    assert_eq!(events[before_restore + 1].key, 4);
    engine::control(first, 3).unwrap();
    assert_eq!(engine::status(first).unwrap().held_keys, 0);
}

#[test]
fn release_all_pauses_and_explicit_resume_does_not_restore_cleared_hold() {
    let fixture = Fixture::new();
    let id = fixture.context();
    engine::start(id, vec![key(1, 4, 0), key(2, 4, 500)], 1, 1.0).unwrap();
    await_condition(|| engine::status(id).unwrap().held_keys == 1);
    engine::control(id, 4).unwrap();
    let before = fake::events().len();
    assert_eq!(engine::status(id).unwrap().state, engine::PAUSED);
    engine::control(id, 2).unwrap();
    thread::sleep(Duration::from_millis(30));
    assert_eq!(engine::status(id).unwrap().held_keys, 0);
    assert_eq!(fake::events().len(), before);
    engine::control(id, 3).unwrap();
}

#[test]
fn long_wait_and_infinite_loop_cancel_promptly() {
    let fixture = Fixture::new();
    let id = fixture.context();
    engine::start(id, vec![key(1, 4, 0), key(2, 4, 86_400_000)], 0, 0.1).unwrap();
    await_condition(|| engine::status(id).unwrap().held_keys == 1);
    let began = Instant::now();
    engine::control(id, 3).unwrap();
    assert!(began.elapsed() < Duration::from_millis(500));
    assert_eq!(
        (
            engine::status(id).unwrap().state,
            engine::status(id).unwrap().held_keys
        ),
        (engine::STOPPED, 0)
    );
    engine::start(id, vec![key(1, 4, 0), key(2, 4, 0)], 0, 1.0).unwrap();
    await_condition(|| engine::status(id).unwrap().completed_loops >= 3);
    engine::control(id, 3).unwrap();
    assert_eq!(engine::status(id).unwrap().held_keys, 0);
}

#[test]
fn lost_focus_minimize_and_target_exit_release_delivered_input() {
    let fixture = Fixture::new();
    let id = fixture.context();
    for failure in 0..3 {
        engine::start(id, vec![key(1, 4, 0), key(2, 4, 500)], 1, 1.0).unwrap();
        await_condition(|| engine::status(id).unwrap().held_keys == 1);
        match failure {
            0 => fake::set_focus(false),
            1 => fake::set_minimized(true),
            _ => fake::set_exists(false),
        }
        await_state(id, engine::ERROR);
        assert_eq!(engine::status(id).unwrap().held_keys, 0);
        assert_eq!(fake::events().last().unwrap().kind, 2);
        fake::set_focus(true);
        fake::set_minimized(false);
        fake::set_exists(true);
    }
}

#[test]
fn failed_cleanup_retains_context_and_global_owner_until_retry() {
    let fixture = Fixture::new();
    let first = fixture.context();
    let second = fixture.context();
    let actions = vec![key(1, 4, 0), key(2, 4, 500)];
    engine::start(first, actions.clone(), 1, 1.0).unwrap();
    await_condition(|| engine::status(first).unwrap().held_keys == 1);
    fake::set_fail_release(true);
    assert!(engine::control(first, 3).is_err());
    assert_eq!(
        (
            engine::status(first).unwrap().state,
            engine::status(first).unwrap().held_keys
        ),
        (engine::ERROR, 1)
    );
    assert!(engine::destroy(first).is_err());
    assert!(engine::status(first).is_ok());
    assert!(engine::start(second, actions, 1, 1.0).is_err());
    fake::set_fail_release(false);
    engine::control(first, 4).unwrap();
    assert_eq!(engine::status(first).unwrap().held_keys, 0);
    engine::destroy(first).unwrap();
    engine::start(second, vec![key(1, 5, 0), key(2, 5, 0)], 1, 1.0).unwrap();
    await_state(second, engine::COMPLETED);
}

#[test]
fn recording_balances_holds_preserves_delays_and_stops_callback_delivery() {
    let fixture = Fixture::new();
    let id = fixture.context();
    engine::record_begin(id).unwrap();
    let timestamp = platform::now();
    fake::emit(SPInputEvent {
        kind: 1,
        key: 4,
        timestamp_us: timestamp,
        ..Default::default()
    });
    fake::emit(SPInputEvent {
        kind: 2,
        key: 4,
        timestamp_us: timestamp + 40_000,
        ..Default::default()
    });
    fake::emit(SPInputEvent {
        kind: 4,
        button: 1,
        x: 2.0,
        y: 3.0,
        timestamp_us: timestamp + 50_000,
        ..Default::default()
    });
    let actions = engine::record_end(id).unwrap();
    assert_eq!(actions.len(), 4);
    assert_eq!((actions[1].kind, actions[1].delay_ms), (2, 40));
    assert_eq!(
        (actions[2].code, actions[3].kind, actions[3].code),
        (2, 5, 2)
    );
    assert_eq!((actions[3].x, actions[3].y), (2, 3));
    fake::emit(SPInputEvent {
        kind: 1,
        key: 5,
        ..Default::default()
    });
    assert_eq!(engine::record_end(id).unwrap().len(), 4);
}

#[test]
fn recording_limit_is_bounded_and_leaves_room_for_balancing_releases() {
    let fixture = Fixture::new();
    let id = fixture.context();
    engine::record_begin(id).unwrap();
    fake::emit(SPInputEvent {
        kind: 1,
        key: 4,
        ..Default::default()
    });
    for _ in 0..engine::MAX_ACTIONS + 20 {
        fake::emit(SPInputEvent {
            kind: 3,
            x: 1.0,
            y: 1.0,
            ..Default::default()
        });
    }
    let actions = engine::record_end(id).unwrap();
    assert!(actions.len() <= engine::MAX_ACTIONS);
    assert_eq!(actions.len(), engine::MAX_ACTIONS - 511);
    assert_eq!(
        (actions.last().unwrap().kind, actions.last().unwrap().code),
        (2, 4)
    );
}

#[test]
fn recording_focus_guard_stops_without_accepting_unfocused_events() {
    let fixture = Fixture::new();
    let id = fixture.context();
    engine::record_begin(id).unwrap();
    fake::emit(SPInputEvent {
        kind: 1,
        key: 4,
        ..Default::default()
    });
    fake::set_focus(false);
    fake::emit(SPInputEvent {
        kind: 1,
        key: 5,
        ..Default::default()
    });
    await_state(id, engine::STOPPED);
    let actions = engine::record_end(id).unwrap();
    assert_eq!(actions.len(), 2);
    assert!(actions.iter().all(|action| action.code == 4));
}

#[test]
fn image_templates_share_references_validate_roi_and_reject_stale_or_wrong_source() {
    let fixture = Fixture::new();
    let id = fixture.context();
    let mut pixels = vec![128; 16];
    for alpha in pixels.iter_mut().skip(3).step_by(4) {
        *alpha = 0;
    }
    let template = engine::template_create(&pixels, 2, 2, 8).unwrap();
    assert_eq!(engine::template_create(&pixels, 2, 2, 8).unwrap(), template);
    assert!((engine::template_match(id, template, 1, 1).unwrap().0 - 1.0).abs() < f64::EPSILON);
    assert!(engine::template_match(id, template, -1, 0).is_err());
    assert!(engine::template_match(id, template, 3, 3).is_err());
    fake::set_stale(true);
    assert!(engine::template_match(id, template, 0, 0)
        .unwrap_err()
        .contains("stale"));
    fake::set_stale(false);
    fake::set_wrong_window(true);
    assert!(engine::template_match(id, template, 0, 0)
        .unwrap_err()
        .contains("different window"));
    fake::set_wrong_window(false);
    engine::template_destroy(template);
    assert!(engine::template_match(id, template, 0, 0).is_ok());
    engine::template_destroy(template);
    assert!(engine::template_match(id, template, 0, 0).is_err());
}

#[test]
fn capture_size_query_does_not_acquire_pixels() {
    let fixture = Fixture::new();
    let id = fixture.context();
    let (metadata, bytes) = engine::query_capture(id).unwrap();
    assert_eq!(
        (
            metadata.width,
            metadata.height,
            bytes,
            metadata.timestamp_ns
        ),
        (4, 4, 64, 0)
    );
    assert_eq!(fake::capture_count(), 0);
    let captured = engine::capture(id).unwrap();
    assert_eq!(captured.pixels.len(), 64);
    assert!(captured.metadata.timestamp_ns > 0);
    assert_eq!(fake::capture_count(), 1);
}

#[test]
fn image_conditions_support_both_directions_and_wait_timeout() {
    let fixture = Fixture::new();
    let id = fixture.context();
    let template = engine::template_create(&[128; 16], 2, 2, 8).unwrap();
    let conditional = SMAction {
        kind: 8,
        template_id: template,
        threshold: 0.99,
        skip_count: 1,
        reserved: 1,
        ..Default::default()
    };
    engine::start(id, vec![conditional, key(1, 5, 0), key(2, 5, 0)], 1, 1.0).unwrap();
    await_state(id, engine::COMPLETED);
    assert_eq!(engine::status(id).unwrap().dispatched_events, 1);
    fake::set_pixels(vec![0; 64]);
    engine::start(
        id,
        vec![
            SMAction {
                reserved: 0,
                ..conditional
            },
            key(1, 5, 0),
            key(2, 5, 0),
        ],
        1,
        1.0,
    )
    .unwrap();
    await_state(id, engine::COMPLETED);
    assert_eq!(engine::status(id).unwrap().dispatched_events, 1);
    let began = Instant::now();
    engine::start(
        id,
        vec![SMAction {
            kind: 7,
            template_id: template,
            threshold: 0.99,
            duration_ms: 50,
            ..Default::default()
        }],
        1,
        1.0,
    )
    .unwrap();
    await_state(id, engine::ERROR);
    assert!(began.elapsed() >= Duration::from_millis(45));
    fake::set_pixels(vec![128; 64]);
    engine::start(
        id,
        vec![SMAction {
            kind: 7,
            template_id: template,
            threshold: 0.99,
            duration_ms: 50,
            ..Default::default()
        }],
        1,
        1.0,
    )
    .unwrap();
    await_state(id, engine::COMPLETED);
}

#[test]
fn running_plan_retains_template_after_external_handle_is_destroyed() {
    let fixture = Fixture::new();
    let id = fixture.context();
    let template = engine::template_create(&[128; 16], 2, 2, 8).unwrap();
    let conditional = SMAction {
        kind: 8,
        delay_ms: 50,
        template_id: template,
        threshold: 0.99,
        ..Default::default()
    };
    engine::start(id, vec![conditional], 1, 1.0).unwrap();
    engine::template_destroy(template);
    await_state(id, engine::COMPLETED);
}

#[test]
fn validation_and_permission_checks_never_prompt_implicitly() {
    let fixture = Fixture::new();
    let id = fixture.context();
    for action in [
        key(1, 0, 0),
        key(4, 4, 0),
        SMAction {
            kind: 9,
            ..Default::default()
        },
        SMAction {
            kind: 0,
            reserved: 1,
            ..Default::default()
        },
        SMAction {
            duration_ms: 86_400_001,
            ..Default::default()
        },
    ] {
        assert!(engine::start(id, vec![action], 1, 1.0).is_err());
    }
    for speed in [f64::NAN, 0.09, 10.01] {
        assert!(engine::start(id, vec![key(1, 4, 0)], 1, speed).is_err());
    }
    assert!(engine::start(id, Vec::new(), 1, 1.0).is_err());
    fake::set_permissions(false);
    assert!(engine::start(id, vec![key(1, 4, 0)], 1, 1.0).is_err());
    assert!(engine::record_begin(id).is_err());
    assert_eq!(fake::permission_requests(), 0);
    assert!(fake::events().is_empty());
    let _ = platform::capabilities(true).unwrap();
    assert_eq!(fake::permission_requests(), 1);
}

#[test]
fn emergency_stops_active_and_paused_contexts_and_prevents_new_work() {
    let fixture = Fixture::new();
    let first = fixture.context();
    let second = fixture.context();
    let actions = vec![key(1, 4, 0), key(2, 4, 500)];
    engine::start(first, actions.clone(), 0, 1.0).unwrap();
    await_condition(|| engine::status(first).unwrap().held_keys == 1);
    engine::control(first, 1).unwrap();
    engine::start(second, actions.clone(), 0, 1.0).unwrap();
    await_condition(|| engine::status(second).unwrap().held_keys == 1);
    fake::set_emergency(true);
    assert!(engine::start(first, actions.clone(), 1, 1.0).is_err());
    assert!(engine::control(first, 2).is_err());
    await_state(first, engine::STOPPED);
    await_state(second, engine::STOPPED);
    assert_eq!(engine::status(second).unwrap().held_keys, 0);
    assert!(engine::start(second, actions, 1, 1.0).is_err());
    assert!(engine::record_begin(second).is_err());
}

#[test]
fn explicit_emergency_stop_balances_recording_and_shutdown_retains_failed_cleanup() {
    let fixture = Fixture::new();
    let id = fixture.context();
    engine::record_begin(id).unwrap();
    fake::emit(SPInputEvent {
        kind: 1,
        key: 4,
        ..Default::default()
    });
    engine::emergency_stop();
    assert_eq!(engine::status(id).unwrap().state, engine::STOPPED);
    assert_eq!(engine::record_end(id).unwrap().len(), 2);
    engine::start(id, vec![key(1, 4, 0), key(2, 4, 500)], 1, 1.0).unwrap();
    await_condition(|| engine::status(id).unwrap().held_keys == 1);
    fake::set_fail_release(true);
    engine::shutdown();
    assert_eq!(engine::status(id).unwrap().held_keys, 1);
    fake::set_fail_release(false);
    engine::control(id, 4).unwrap();
    engine::destroy(id).unwrap();
}

#[test]
fn public_c_abi_preserves_layout_errors_queries_and_output_capacities() {
    let fixture = Fixture::new();
    assert_eq!(std::mem::size_of::<SMStatus>(), 608);
    assert_eq!(std::mem::size_of::<SMAction>(), 48);
    assert_eq!(std::mem::size_of::<SMCapabilities>(), 112);
    assert_eq!(std::mem::size_of::<SMFrame>(), 32);
    let mut error = [0; 512];
    unsafe {
        assert_eq!(crate::sm_abi_version(), 1);
        assert_eq!(crate::sm_capabilities(std::ptr::null_mut()), -1);
        assert_eq!(crate::sm_request_permissions(std::ptr::null_mut()), -1);
        let mut truncated = [b'x' as std::ffi::c_char; 8];
        assert_eq!(
            crate::sm_context_create(SMTarget::default(), truncated.as_mut_ptr(), truncated.len()),
            0
        );
        assert_eq!(truncated[7], 0);
        assert!(truncated[..7].iter().all(|byte| *byte != 0));
        let id = crate::sm_context_create(
            SMTarget {
                pid: 42,
                ..Default::default()
            },
            error.as_mut_ptr(),
            error.len(),
        );
        assert_ne!(id, 0);
        fake::set_focus(false);
        assert_eq!(crate::sm_focus(id, error.as_mut_ptr(), error.len()), 0);
        assert_eq!(error[0], 0);
        assert_eq!(engine::status(id).unwrap().focused, 1);
        assert_eq!(
            crate::sm_focus(u64::MAX, truncated.as_mut_ptr(), truncated.len()),
            -1
        );
        assert_eq!(truncated[7], 0);
        assert_eq!(crate::sm_focus(u64::MAX, std::ptr::null_mut(), 0), -1);
        assert_eq!(
            crate::sm_status(id, std::ptr::null_mut(), error.as_mut_ptr(), error.len()),
            -1
        );
        let action = key(1, 4, 0);
        assert_eq!(
            crate::sm_start(id, &action, 1, 1, f64::NAN, error.as_mut_ptr(), error.len()),
            -1
        );
        assert_eq!(
            crate::sm_record_begin(id, error.as_mut_ptr(), error.len()),
            0
        );
        fake::emit(SPInputEvent {
            kind: 1,
            key: 4,
            ..Default::default()
        });
        let mut count = 0;
        assert_eq!(
            crate::sm_record_end(
                id,
                std::ptr::null_mut(),
                0,
                &mut count,
                error.as_mut_ptr(),
                error.len()
            ),
            0
        );
        assert_eq!(
            (count, engine::status(id).unwrap().state),
            (2, engine::STOPPED)
        );
        let mut too_small = [SMAction::default(); 1];
        count = 0;
        assert_eq!(
            crate::sm_record_end(
                id,
                too_small.as_mut_ptr(),
                too_small.len(),
                &mut count,
                error.as_mut_ptr(),
                error.len()
            ),
            -1
        );
        assert_eq!(count, 2);
        let mut recorded = [SMAction::default(); 2];
        assert_eq!(
            crate::sm_record_end(
                id,
                recorded.as_mut_ptr(),
                recorded.len(),
                &mut count,
                error.as_mut_ptr(),
                error.len()
            ),
            0
        );
        assert_eq!((recorded[0].kind, recorded[1].kind), (1, 2));
        let mut frame = SMFrame::default();
        let mut required = 0;
        assert_eq!(
            crate::sm_capture(
                id,
                &mut frame,
                std::ptr::null_mut(),
                0,
                &mut required,
                error.as_mut_ptr(),
                error.len()
            ),
            0
        );
        assert_eq!(
            (required, frame.timestamp_ns, fake::capture_count()),
            (64, 0, 0)
        );
        assert_eq!(
            crate::sm_context_destroy(id, error.as_mut_ptr(), error.len()),
            0
        );
    }
    drop(fixture);
}

#[test]
fn recording_end_drains_concurrent_callbacks_and_rejects_later_events() {
    use std::sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    };
    let fixture = Fixture::new();
    let id = fixture.context();
    engine::record_begin(id).unwrap();
    let running = Arc::new(AtomicBool::new(true));
    let emitter_running = running.clone();
    let emitter = thread::spawn(move || {
        let mut emitted = 0;
        while emitter_running.load(Ordering::Acquire) {
            fake::emit(SPInputEvent {
                kind: if emitted % 2 == 0 { 1 } else { 2 },
                key: 4,
                ..Default::default()
            });
            emitted += 1;
            if emitted % 64 == 0 {
                thread::yield_now();
            }
        }
    });
    await_condition(|| engine::status(id).unwrap().recording_actions >= 10);
    let finalized = engine::record_end(id).unwrap();
    assert!(!finalized.is_empty());
    assert!(finalized.len() <= engine::MAX_ACTIONS);
    // The emitter is still running while stop has returned. A safe adapter
    // must have removed the callback before Rust frees its opaque token.
    for _ in 0..100 {
        fake::emit(SPInputEvent {
            kind: 1,
            key: 5,
            ..Default::default()
        });
    }
    assert_eq!(engine::record_end(id).unwrap().len(), finalized.len());
    running.store(false, Ordering::Release);
    emitter.join().unwrap();
    assert_eq!(
        engine::status(id).unwrap().recording_actions as usize,
        finalized.len()
    );
    assert!(finalized.iter().all(|action| action.code == 4));
}
