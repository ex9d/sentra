use super::*;
use crate::services::macro_patterns::{CompileSettings, compile};
use sha2::{Digest, Sha256};

#[test]
#[ignore = "requires SENTRA_KETTLE_FIXTURE pointing to the audited local kettle.lua"]
fn local_kettle_builds_a_closed_automatic_gather_plan() {
    let path = std::env::var_os("SENTRA_KETTLE_FIXTURE").expect("Select the local kettle.lua");
    let source = std::fs::read_to_string(&path).unwrap();
    let hash = Sha256::digest(source.as_bytes());
    assert_eq!(
        hex::encode(hash),
        "40bd7ec3f941aa55e63df0c58ac057e4fb7a7856c52fcc8e3cda0b3ac33fd4c2"
    );
    let settings = CompileSettings {
        allow_drift_fallback: true,
        interrupt_after_ms: Some(600_000),
        ..CompileSettings::default()
    };
    let first = compile(&source, &settings).unwrap();
    assert_eq!(first.name, "Kettle");
    let metadata = &first.metadata;
    let declared = metadata.comment_settings.as_ref().unwrap();
    assert_eq!(declared["field"], "pinetree");
    assert_eq!(declared["seconds"], 600);
    assert_eq!(declared["shiftLock"], true);
    assert_eq!(declared["backpackPercent"], 95);
    let profile = gather_profile(&BssProfile {
        automatic_navigation: true,
        field: "Pine Tree".into(),
        pattern: "script".into(),
        script_pattern: Some(macro_bss::ScriptPattern {
            name: first.name,
            source,
        }),
        pattern_width: metadata.width,
        pattern_length: metadata.length,
        pattern_repetitions: metadata.repetitions,
        script_alignment: metadata.alignment,
        gather_seconds: 600,
        gather_shift_lock: true,
        // Exercise the early return path with a synthetic backpack template ID.
        // Planning checks the branch without loading an image or a native context.
        backpack_template_id: Some(1),
        backpack_threshold: 0.95,
        ..BssProfile::default()
    });
    let exact = compile(
        &profile.script_pattern.as_ref().unwrap().source,
        &CompileSettings {
            width: Some(profile.pattern_width),
            length: Some(profile.pattern_length),
            repetitions: Some(profile.pattern_repetitions),
            alignment: Some(profile.script_alignment),
            ..settings
        },
    )
    .unwrap();
    assert!(source_movement(&exact.actions));
    let camera_taps = exact
        .actions
        .iter()
        .filter(|action| action.kind == "keyDown" && matches!(action.key, 54 | 55))
        .count();
    // Observed with the pinned fixture at its declared settings. Keep the
    // authored camera input and timing in the generated plan, not just closure.
    assert_eq!(camera_taps, 12);
    assert_eq!(exact.duration_ms, 21_882);
    assert_eq!(exact.actions, first.actions);

    let program = profile.cycle("offline-fixture", &[], (320, 240)).unwrap();
    validate_gather_camera(&profile, &program).unwrap();
    macro_path_integrity::validate_closed(&program, &profile.movement.unwrap_or_default()).unwrap();
    let first_check = program
        .actions
        .iter()
        .position(|action| action.kind == "ifImage")
        .unwrap();
    assert_eq!(
        program.actions[0].tool_click_boundary,
        Some(ToolClickBoundary::Begin)
    );
    assert!(program.actions[first_check + 1..].starts_with(&exact.actions));
    assert_eq!(
        program.actions.last().unwrap().tool_click_boundary,
        Some(ToolClickBoundary::End)
    );
    assert!(
        program
            .actions
            .iter()
            .all(|action| !matches!(action.key, 225 | 229))
    );
    assert_eq!(Sha256::digest(std::fs::read(&path).unwrap()), hash);

    let duration_ms: u64 = program
        .actions
        .iter()
        .map(|action| u64::from(action.delay_ms) + u64::from(action.duration_ms))
        .sum();
    assert_eq!(duration_ms, 600_000);
    assert_eq!(program.actions.len(), 7_258);
    println!(
        "Kettle: first pass {} ms / {camera_taps} camera taps; full plan {duration_ms} ms / {} actions; wall-aligned: {}",
        exact.duration_ms,
        program.actions.len(),
        exact.uses_wall_align,
    );
}
