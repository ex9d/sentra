#![cfg(feature = "ipc-tests")]

use sentra_native::{commands::macros, services::paths::AppPaths, state::AppState};
use serde_json::{Value, json};
use tauri::{
    WebviewWindow, WebviewWindowBuilder,
    test::{MockRuntime, get_ipc_response, mock_builder, mock_context, noop_assets},
};

fn with_macro_ipc(check: impl FnOnce(&AppState, &WebviewWindow<MockRuntime>)) {
    let directory = tempfile::tempdir().unwrap();
    let state = AppState::new(AppPaths {
        data: directory.path().join("Sentra"),
        roblox_logs: directory.path().join("logs"),
        legacy_configs: vec![],
        isolated: true,
    })
    .unwrap();
    state.initialize();
    let app = mock_builder()
        .manage(state.clone())
        .invoke_handler(tauri::generate_handler![macros::macro_command])
        .build(mock_context(noop_assets()))
        .unwrap();
    let window = WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .unwrap();
    check(&state, &window);
    state.cancellation.cancel();
}

fn invoke_macro(window: &WebviewWindow<MockRuntime>, body: Value) -> Result<Value, Value> {
    get_ipc_response(
        window,
        tauri::webview::InvokeRequest {
            cmd: "macro_command".into(),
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
}

#[test]
fn client_preparation_and_cancel_validate_the_account_across_real_ipc_without_launching() {
    with_macro_ipc(|_, window| {
        let call = |body| invoke_macro(window, body);
        for action in ["prepareClient", "cancelPreparation"] {
            let error = call(json!({"action":action})).unwrap_err();
            assert_eq!(error["code"], "INVALID_INPUT");
        }
        let blocked = call(json!({
            "action":"prepareClient", "accountId":"fixture", "program":{"input":"1","bss":false}
        }))
        .unwrap_err();
        assert_eq!(blocked["code"], "PERMISSION_DENIED");
        assert_eq!(
            call(json!({"action":"cancelPreparation","accountId":"fixture"})).unwrap(),
            Value::Null
        );
        assert_eq!(
            call(json!({"action":"cancelPreparation","accountId":""})).unwrap_err()["code"],
            "INVALID_INPUT"
        );
    });
}

#[test]
fn route_preview_resolves_hive_pine_return_and_blender_approach_without_saving() {
    with_macro_ipc(|state, window| {
        let config = state.paths.data.join("config.json");
        let before = std::fs::read(&config).unwrap();
        let preview = |kind, name, hive_slot, hive_bees, move_method| {
            invoke_macro(
                window,
                json!({"action":"routePreview","program":{
                    "kind":kind, "name":name, "hiveSlot":hive_slot, "hiveBees":hive_bees,
                    "moveMethod":move_method, "moveSpeed":40, "keyDelayMs":100
                }}),
            )
            .unwrap()
        };

        let hive_one = preview("field", "Pine Tree", 1, 25, "cannon");
        let hive_six = preview("field", "Pine Tree", 6, 25, "cannon");
        assert_eq!(hive_one["file"], "paths/fields/pine_tree.lua");
        assert_eq!(hive_one["usesCannon"], true);
        assert_eq!(
            hive_one["points"][2],
            json!({"x":5.2,"y":-5.0,"cannon":false})
        );
        assert_eq!(
            hive_six["points"][2],
            json!({"x":51.2,"y":-5.0,"cannon":false})
        );
        assert!(
            hive_six["estimatedSeconds"].as_f64().unwrap()
                > hive_one["estimatedSeconds"].as_f64().unwrap()
        );

        // The shortcut is authored in the return route, not a navigator
        // cannon checkpoint. Compare the branch geometry and timing.
        let before_gate = preview("return", "Pine Tree", 3, 24, "cannon");
        assert_eq!(before_gate, preview("return", "Pine Tree", 3, 24, "walk"));
        let walk = preview("return", "Pine Tree", 3, 25, "walk");
        let fast = preview("return", "Pine Tree", 3, 25, "cannon");
        assert_eq!(fast["file"], "paths/returns/pine_tree.lua");
        assert_eq!(before_gate["points"], walk["points"]);
        assert_ne!(fast["points"], walk["points"]);
        // The branch choice, not an ETA ordering, is the contract.
        assert_ne!(fast["estimatedSeconds"], walk["estimatedSeconds"]);
        assert_eq!(fast["estimatedSeconds"], walk["cannonSeconds"]);
        assert_eq!(walk["estimatedSeconds"], fast["walkSeconds"]);
        let other_hive = preview("return", "Pine Tree", 6, 25, "walk");
        assert_ne!(other_hive["points"], walk["points"]);

        let blender = preview("collect", "Blender", 6, 25, "cannon");
        assert_eq!(blender["file"], "paths/collections/blender.lua");
        assert_eq!(blender["usesRamp"], true);
        assert_eq!(blender["usesCannon"], true);
        assert_eq!(blender["stepCount"], 32);
        assert_eq!(blender["estimatedSeconds"], 28.1); // Outbound only.
        assert_eq!(preview("field", "Pine Tree", 1, 25, "cannon"), hive_one);
        assert_eq!(std::fs::read(config).unwrap(), before);
    });
}

#[test]
fn route_preview_rejects_unknown_routes_and_out_of_range_contexts_across_real_ipc() {
    with_macro_ipc(|_, window| {
        let missing = invoke_macro(window, json!({"action":"routePreview"})).unwrap_err();
        assert_eq!(missing["code"], "INVALID_INPUT");
        let valid = json!({"kind":"collect", "name":"Blender", "hiveSlot":1, "hiveBees":25});
        for (key, value) in [
            ("kind", json!("other")),
            ("kind", json!("return")), // No bundled Blender return route.
            ("name", json!("../blender")),
            ("hiveSlot", json!(7)),
            ("hiveSlot", json!(256)),
            ("hiveBees", json!(0)),
            ("hiveBees", json!(51)),
            ("moveSpeed", json!(201)),
            ("keyDelayMs", json!(501)),
        ] {
            let mut program = valid.clone();
            program[key] = value.clone();
            let error = invoke_macro(window, json!({"action":"routePreview", "program":program}))
                .unwrap_err();
            assert_eq!(error["code"], "INVALID_INPUT", "{key} = {value}");
        }
    });
}
