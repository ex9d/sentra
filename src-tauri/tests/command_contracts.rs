#![cfg(feature = "ipc-tests")]

use sentra_native::commands::config;
use sentra_native::services::config::ConfigStore;
use sentra_native::services::paths::AppPaths;
use sentra_native::state::AppState;
use serde_json::{Value, json};
use tauri::test::{get_ipc_response, mock_builder, mock_context, noop_assets};

#[test]
fn account_save_crosses_the_real_tauri_json_boundary_and_survives_reload() {
    let directory = tempfile::tempdir().unwrap();
    let paths = AppPaths {
        data: directory.path().join("Sentra"),
        roblox_logs: directory.path().join("logs"),
        legacy_configs: Vec::new(),
        isolated: true,
    };
    let state = AppState::new(paths.clone()).unwrap();
    state.initialize();
    let credential = state
        .with_store(|store| store.remember_cookie("synthetic-test-credential-never-sent-to-roblox"))
        .unwrap();
    let app = mock_builder()
        .manage(state.clone())
        .invoke_handler(tauri::generate_handler![
            config::accounts_get,
            config::accounts_save,
            config::config_read,
            config::config_write
        ])
        .build(mock_context(noop_assets()))
        .unwrap();
    let window = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .unwrap();
    let call = |command: &str, body: Value| {
        get_ipc_response(
            &window,
            tauri::webview::InvokeRequest {
                cmd: command.into(),
                callback: tauri::ipc::CallbackFn(0),
                error: tauri::ipc::CallbackFn(1),
                url: if cfg!(windows) {
                    "http://tauri.localhost"
                } else {
                    "tauri://localhost"
                }
                .parse()
                .unwrap(),
                body: tauri::ipc::InvokeBody::Json(body),
                headers: Default::default(),
                invoke_key: tauri::test::INVOKE_KEY.into(),
            },
        )
        .map(|response| response.deserialize::<Value>().unwrap())
    };
    let account = json!({"id":"fixture","userId":"123","username":"Fixture","cookie":credential,"notes":"original"});
    assert_eq!(
        call(
            "accounts_save",
            json!({"accounts":[account],"expectedAccounts":[]})
        )
        .unwrap(),
        Value::Null
    );
    let original = call("accounts_get", json!({})).unwrap();
    assert_eq!(original[0]["cookie"], "sentra-account:fixture");
    let mut updated = original.clone();
    updated[0]["notes"] = json!("Saved through Tauri");
    assert_eq!(
        call(
            "accounts_save",
            json!({"accounts":updated,"expectedAccounts":original})
        )
        .unwrap(),
        Value::Null
    );
    assert_eq!(
        call("accounts_get", json!({})).unwrap()[0]["notes"],
        "Saved through Tauri"
    );
    let reloaded = ConfigStore::open(paths).unwrap();
    assert_eq!(
        reloaded.accounts().unwrap()[0]["notes"],
        "Saved through Tauri"
    );
    let mut stale_edit = original.clone();
    stale_edit[0]["notes"] = json!("Stale overwrite");
    assert!(
        call(
            "accounts_save",
            json!({"accounts":stale_edit,"expectedAccounts":original})
        )
        .is_err()
    );
    assert_eq!(
        call("accounts_get", json!({})).unwrap()[0]["notes"],
        "Saved through Tauri"
    );
    assert_eq!(
        call("config_read", json!({"key":"generatorConfig"})).unwrap(),
        json!({})
    );
    let current = call("accounts_get", json!({})).unwrap();
    let reference = state
        .with_store(|store| store.remember_cookie("synthetic-generated-session"))
        .unwrap();
    let mut generated = current.clone();
    generated.as_array_mut().unwrap().push(
        json!({"id":"generated","userId":"456","username":"GeneratedFixture","cookie":reference}),
    );
    call(
        "accounts_save",
        json!({"accounts":generated,"expectedAccounts":current,"generatedAccountId":"generated"}),
    )
    .unwrap();
    let history =
        call("config_read", json!({"key":"generatorConfig"})).unwrap()["createdAccounts"].clone();
    assert_eq!(history[0]["id"], "generated");
    assert_eq!(history[0]["source"], "generator");
    let saved = call("accounts_get", json!({})).unwrap();
    call(
        "accounts_save",
        json!({"accounts":saved,"expectedAccounts":saved,"generatedAccountId":"generated"}),
    )
    .unwrap();
    assert_eq!(
        call("config_read", json!({"key":"generatorConfig"})).unwrap()["createdAccounts"],
        history
    );
    call(
        "config_write",
        json!({"key":"generatorConfig","value":{"passwordLength":20}}),
    )
    .unwrap();
    assert_eq!(
        call("config_read", json!({"key":"generatorConfig"})).unwrap()["createdAccounts"],
        history
    );
    let bytes = std::fs::read(state.paths.data.join("config.json")).unwrap();
    assert!(
        call(
            "accounts_save",
            json!({"accounts":saved,"expectedAccounts":saved,"generatedAccountId":"missing"})
        )
        .is_err()
    );
    assert_eq!(
        std::fs::read(state.paths.data.join("config.json")).unwrap(),
        bytes
    );
    call(
        "accounts_save",
        json!({"accounts":saved,"expectedAccounts":saved,"generatedAccountId":null}),
    )
    .unwrap();
    let reloaded = ConfigStore::open(state.paths.clone()).unwrap();
    assert_eq!(reloaded.accounts().unwrap().len(), 2);
    assert_eq!(
        reloaded.read("generatorConfig").unwrap()["createdAccounts"],
        history
    );
    assert_eq!(
        reloaded.read("generatorConfig").unwrap()["passwordLength"],
        20
    );
    assert!(reloaded.accounts().unwrap()[1].get("password").is_none());
    state.cancellation.cancel();
}
