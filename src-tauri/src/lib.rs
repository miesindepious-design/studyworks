use std::sync::Mutex;

use tauri::{Emitter, Manager};
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_updater::UpdaterExt;

/// The one-time sign-in code, waiting to be picked up by the frontend.
///
/// The browser hands the code to the app over `studyworks://auth/callback`.
/// On Windows and Linux that launches a new instance of the app with the URL
/// as an argument, so the code can arrive before the webview exists and
/// before the frontend has registered its listener. The code is therefore
/// kept here, and the frontend collects it once it is running.
#[derive(Default)]
pub struct PendingDesktopCode(Mutex<Option<String>>);

/// Pull the one-time code out of `studyworks://auth/callback?code=...`.
///
/// The code is base64url, so it needs no percent-decoding.
fn desktop_auth_code(url: &str) -> Option<String> {
    let query = url.split('?').nth(1)?;
    query
        .split('&')
        .find_map(|pair| {
            let (key, value) = pair.split_once('=')?;
            if key == "code" {
                Some(value.to_string())
            } else {
                None
            }
        })
        .filter(|code| !code.is_empty())
}

/// Open a URL in the system browser — used for Google OAuth so the redirect
/// lands in a real browser that can handle cookies and https:// correctly.
#[tauri::command]
async fn open_in_browser(url: String, _app: tauri::AppHandle) -> Result<(), String> {
    tauri_plugin_opener::open_url(&url, None::<&str>)
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// Hand the frontend the code that arrived while the app was starting, if
/// any. Returns it once — a code can only be redeemed once anyway.
#[tauri::command]
fn take_desktop_auth_code(state: tauri::State<'_, PendingDesktopCode>) -> Option<String> {
    state.0.lock().ok().and_then(|mut slot| slot.take())
}

/// Check for and install updates.
#[tauri::command]
async fn check_for_updates(app: tauri::AppHandle) -> Result<String, String> {
    let updater = app.updater().map_err(|e| e.to_string())?;
    match updater.check().await {
        Ok(Some(update)) => {
            let version = update.version.clone();
            let notes = update.body.clone().unwrap_or_default();
            update
                .download_and_install(|_chunk, _total| {}, || {})
                .await
                .map_err(|e| e.to_string())?;
            Ok(format!(
                "{{\"status\":\"updated\",\"version\":\"{}\",\"notes\":\"{}\"}}",
                version,
                notes.replace('"', "'")
            ))
        }
        Ok(None) => Ok("{\"status\":\"up_to_date\"}".to_string()),
        Err(e) => Err(e.to_string()),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // The single-instance plugin has to come first. On Windows and Linux
        // a deep link starts a new process; this plugin hands that process's
        // command line to the app that is already running (and closes the
        // new one), so the student ends up with one window that signs in.
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            app.deep_link().handle_cli_arguments(argv.into_iter());
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_deep_link::init())
        .manage(PendingDesktopCode::default())
        .setup(|app| {
            // Make sure the `studyworks://` scheme is registered. The
            // installer does this for released builds; a dev build has to do
            // it for itself.
            let _ = app.deep_link().register_all();

            let handle = app.handle().clone();

            // The app was launched by the deep link itself: the code is here
            // already, and the frontend may not be listening yet — so it is
            // kept as well as announced.
            if let Ok(Some(urls)) = handle.deep_link().get_current() {
                for url in urls {
                    if let Some(code) = desktop_auth_code(url.as_str()) {
                        if let Ok(mut slot) = handle.state::<PendingDesktopCode>().0.lock() {
                            *slot = Some(code.clone());
                        }
                        let _ = handle.emit("desktop-auth-code", code);
                    }
                }
            }

            // The app was already running: hand the code over straight away.
            let emitter = handle.clone();
            handle.deep_link().on_open_url(move |event| {
                for url in event.urls() {
                    if let Some(code) = desktop_auth_code(url.as_str()) {
                        let _ = emitter.emit("desktop-auth-code", code);
                    }
                }
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            check_for_updates,
            open_in_browser,
            take_desktop_auth_code,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
