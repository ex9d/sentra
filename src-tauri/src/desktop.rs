use crate::commands::{config, files, integrations, macros, roblox, system};
use crate::error::AppError;
use crate::services::{macros::MacroService, paths::AppPaths};
use crate::state::AppState;
use std::sync::{Arc, Mutex};
use tauri::{Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

pub fn run() {
    let _ = tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "sentra_native=info".into()),
        )
        .try_init();
    let paths = AppPaths::discover().expect("Sentra cannot determine its data directories");
    let state = AppState::new(paths).expect("Sentra could not initialize its native services");
    let isolated = state.paths.isolated;
    let shutdown = state.clone();
    let handlers: Box<dyn Fn(tauri::ipc::Invoke<tauri::Wry>) -> bool + Send + Sync> =
        Box::new(tauri::generate_handler![
            config::bootstrap,
            macros::macro_command,
            config::config_read,
            config::config_write,
            config::config_list_edit,
            config::config_recover,
            config::accounts_get,
            config::accounts_save,
            config::vault_unlock,
            config::vault_lock,
            config::vault_set_password,
            config::vault_activity,
            config::vault_status,
            config::account_reveal,
            config::account_secret,
            config::accounts_export_cookies,
            config::performance_parse,
            config::performance_apply,
            config::performance_export,
            config::catalog_query,
            roblox::roblox_http,
            roblox::target_parse,
            roblox::roblox_launch,
            roblox::roblox_launch_input,
            roblox::batch_launch,
            roblox::batch_cancel,
            roblox::sessions_get,
            roblox::session_action,
            roblox::account_health,
            roblox::roblox_login,
            roblox::roblox_browser,
            roblox::quick_login_complete,
            files::file_pick,
            files::logs_command,
            files::backup_export,
            files::backup_import,
            files::diagnostics_get,
            files::recent_places,
            files::network_log,
            files::file_save_text,
            files::file_download,
            files::installation_command,
            files::installation_versions,
            system::processes_get,
            system::system_open_url,
            system::system_focus,
            system::system_info,
            system::window_command,
            integrations::discord_command,
            crate::commands::installations::installation_manage,
        ]);
    let mut application = tauri::Builder::default();
    if !isolated {
        application = application
            .plugin(tauri_plugin_single_instance::init(|app, _, _| {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }))
            .plugin(
                tauri_plugin_window_state::Builder::default()
                    // Fullscreen is opt-in for each session.
                    .with_state_flags(
                        tauri_plugin_window_state::StateFlags::all()
                            - tauri_plugin_window_state::StateFlags::FULLSCREEN,
                    )
                    .build(),
            );
    }
    let application = application
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .manage(state)
        .invoke_handler(move |invoke| {
            let view = invoke.message.webview_ref();
            if view.label() != "main" || !view.url().is_ok_and(|url| is_local_origin(&url)) {
                invoke.resolver.reject(AppError::PermissionDenied("Native commands are restricted to Sentra's local interface".into()));
                return true;
            }
            handlers(invoke)
        })
        .setup(|app| {
            let state = app.state::<Arc<AppState>>().inner().clone();
            if !cfg!(debug_assertions) {
                state.macros.lock().map_err(|_| "Macro state unavailable")?
                    .set_library_path(app.path().resource_dir()?.join(env!("SENTRA_MACRO_RELATIVE")));
            }
            if !cfg!(debug_assertions) {
                let resource = app.path().resource_dir()?.join("catalog/roblox_items.db");
                if let Ok(mut path) = state.catalog_path.lock() { *path = resource; }
            }
            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
                .incognito(state.paths.isolated)
                .title("Sentra").inner_size(1400.0, 900.0).min_inner_size(940.0, 640.0)
                .on_navigation(is_local_origin)
                .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny);
            #[cfg(target_os = "macos")]
            let window = window.title_bar_style(tauri::TitleBarStyle::Overlay).hidden_title(true).traffic_light_position(tauri::LogicalPosition::new(16.0, 16.0));
            #[cfg(target_os = "windows")]
            let window = window.decorations(false);
            window.build()?;
            setup_tray(app)?;
            let handle = app.handle().clone();
            let mut events = state.events.subscribe();
            let cancellation = state.cancellation.clone();
            tauri::async_runtime::spawn(async move {
                loop {
                    tokio::select! {
                        _ = cancellation.cancelled() => break,
                        event = events.recv() => match event {
                            Ok(event) => {
                                if event.name == "configuration-reset" || (event.name == "storage-changed" && event.payload["state"] != "ready") {
                                    if let Ok(mut engine) = handle.state::<Arc<AppState>>().macros.lock()
                                        && engine.has_activity() { engine.emergency_stop();
                                    }
                                    for (label, window) in handle.webview_windows() {
                                        if label.starts_with("login-") || label.starts_with("account-") { let _ = window.clear_all_browsing_data(); let _ = window.close(); }
                                    }
                                }
                                let _ = handle.emit_to("main", "sentra://event", event);
                            }
                            Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => { let _ = handle.emit_to("main", "sentra://resync", ()); }
                            Err(_) => break,
                        }
                    }
                }
            });
            tauri::async_runtime::spawn(async move {
                let initialized = state.clone();
                if let Err(error) = tokio::task::spawn_blocking(move || initialized.initialize()).await {
                    tracing::error!("Native initialization failed: {error}");
                    state.fail_initialization();
                    return;
                }
                tracing::info!("Sentra native services initialized");
                crate::services::discord::spawn(state.clone());
                crate::commands::macros::spawn(state.clone());
                crate::services::monitor::spawn(state);
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Sentra could not start its desktop application");
    application.run(move |_app, event| {
        if matches!(event, tauri::RunEvent::Exit) {
            shutdown.cancellation.cancel();
            crate::services::macros::signal_emergency();
            try_stop_macros(&shutdown.macros);
            let _ = crate::services::client_controls::release(&shutdown);
            let _ = shutdown.with_store(|store| {
                store.lock();
                Ok(())
            });
        }
    });
}

// A controller operation may be waiting for this main thread to activate a
// window or show a permission prompt. The native emergency signal bypasses
// that controller; only perform its bookkeeping here if it is already free.
fn try_stop_macros(macros: &Mutex<MacroService>) -> bool {
    if let Ok(mut engine) = macros.try_lock() {
        engine.emergency_stop();
        true
    } else {
        false
    }
}

fn is_local_origin(url: &url::Url) -> bool {
    (url.scheme() == "tauri" && url.host_str() == Some("localhost"))
        || (["http", "https"].contains(&url.scheme()) && url.host_str() == Some("tauri.localhost"))
        || (cfg!(debug_assertions)
            && url.scheme() == "http"
            && url.host_str() == Some("localhost")
            && url.port() == Some(1420))
}

fn setup_tray(app: &tauri::App) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItem};
    let show = MenuItem::with_id(app, "show", "Show Sentra", true, None::<&str>)?;
    let lock = MenuItem::with_id(app, "lock", "Lock account vault", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit Sentra", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &lock, &quit])?;
    let mut tray = tauri::tray::TrayIconBuilder::new()
        .tooltip("Sentra")
        .menu(&menu)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }
            "lock" => {
                let state = app.state::<Arc<AppState>>();
                crate::services::macros::signal_emergency();
                let _ = state.with_store(|store| {
                    store.lock();
                    Ok(())
                });
                state.events.emit("storage-changed", state.storage_status());
                let state = state.inner().clone();
                tauri::async_runtime::spawn_blocking(move || {
                    // Keep the main thread available to complete any native
                    // focus or permission operation holding the controller.
                    if let Ok(mut engine) = state.macros.lock() {
                        engine.emergency_stop();
                    }
                    let _ = crate::services::client_controls::release(&state);
                });
            }
            "quit" => {
                app.state::<Arc<AppState>>().cancellation.cancel();
                app.exit(0);
            }
            _ => {}
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn main_thread_macro_cleanup_does_not_wait_for_a_busy_controller() {
        let controller = Arc::new(Mutex::new(MacroService::default()));
        let busy = controller.lock().unwrap();
        let (completed, completion) = std::sync::mpsc::channel();
        let worker_controller = controller.clone();
        let worker = std::thread::spawn(move || {
            let _ = completed.send(try_stop_macros(&worker_controller));
        });

        // Keep the controller held until cleanup has returned. A blocking
        // regression times out, then releases the guard so the test can fail
        // without leaving a deadlocked thread behind.
        let attempted = completion.recv_timeout(std::time::Duration::from_secs(5));
        drop(busy);
        worker.join().unwrap();
        assert!(!attempted.expect("Main-thread cleanup waited for the macro controller"));
        assert!(try_stop_macros(&controller));
    }

    #[test]
    fn remote_origins_cannot_become_the_main_interface() {
        for url in [
            "https://www.roblox.com/",
            "https://localhost.evil.test/",
            "file:///tmp/page.html",
            "http://127.0.0.1:9999/",
        ] {
            assert!(!is_local_origin(&url.parse().unwrap()));
        }
        assert!(is_local_origin(&"tauri://localhost/".parse().unwrap()));
    }
}
