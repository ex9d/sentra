use sentra_native::{
    commands::roblox::browser_cookie_smoke, services::paths::AppPaths, state::AppState,
};

fn main() {
    let paths = AppPaths::discover().expect("test paths");
    assert!(
        paths.isolated,
        "Set SENTRA_TEST_MODE=1 and a disposable SENTRA_DATA_DIR"
    );
    let state = AppState::new(paths).expect("test state");
    state.initialize();
    let app = tauri::Builder::default().manage(state).setup(|app| {
        let handle = app.handle().clone();
        tauri::async_runtime::spawn(async move {
            match browser_cookie_smoke(handle.clone()).await {
                Ok(()) => { println!("PASS: isolated native cookies, visible browsers, intercepted Play, cancellation on close, no network navigation"); handle.exit(0); }
                Err(error) => { eprintln!("FAIL: {error}"); handle.exit(1); }
            }
        });
        Ok(())
    }).build(tauri::test::mock_context(tauri::test::noop_assets())).expect("native browser harness");
    app.run(|_, _| {});
}
