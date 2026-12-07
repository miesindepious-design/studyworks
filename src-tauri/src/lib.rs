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
    let code = state.0.lock().ok().and_then(|mut slot| slot.take());
    eprintln!("[deep-link] take_desktop_auth_code -> {:?}", code);
    code
}

/// Remove the webview's service worker cache.
///
/// The desktop app serves its frontend from inside the binary, so a service
/// worker in the webview can only ever hand the app an old copy of what it
/// already has — which is how a fresh desktop release kept showing the
/// previous version's interface. Only the worker's own cache is removed; the
/// app's data (notes, cards) lives in IndexedDB and is left alone.
fn clear_webview_service_worker_cache() {
    #[cfg(windows)]
    {
        let Ok(local) = std::env::var("LOCALAPPDATA") else {
            return;
        };
        let worker_cache = std::path::Path::new(&local)
            .join("com.studyworks.desktop")
            .join("EBWebView")
            .join("Default")
            .join("Service Worker");
        if worker_cache.exists() {
            match std::fs::remove_dir_all(&worker_cache) {
                Ok(()) => eprintln!("[sw] removed the webview's service worker cache"),
                Err(err) => eprintln!("[sw] could not remove the service worker cache: {err}"),
            }
        }
    }
}

/// Temporary diagnostic channel: lets the frontend report what it sees in
/// the app's own log, so the handoff can be traced end to end.
#[tauri::command]
fn log_frontend(msg: String) {
    eprintln!("[frontend] {msg}");
}

/// Check whether an update is available. This never downloads or installs it:
/// startup calls this before the student has chosen anything.
#[tauri::command]
async fn check_for_updates(app: tauri::AppHandle) -> Result<String, String> {
    let updater = app.updater().map_err(|e| e.to_string())?;
    match updater.check().await {
        Ok(Some(update)) => Ok(serde_json::json!({
            "status": "available",
            "version": update.version,
            "notes": update.body.unwrap_or_default(),
        }).to_string()),
        Ok(None) => Ok(serde_json::json!({ "status": "up_to_date" }).to_string()),
        Err(e) => Err(e.to_string()),
    }
}

/// Download and install the update, but only when the student asks for it.
#[tauri::command]
async fn install_update(app: tauri::AppHandle) -> Result<String, String> {
    let updater = app.updater().map_err(|e| e.to_string())?;
    match updater.check().await {
        Ok(Some(update)) => {
            let version = update.version.clone();
            update
                .download_and_install(|_chunk, _total| {}, || {})
                .await
                .map_err(|e| e.to_string())?;
            Ok(serde_json::json!({ "status": "installed", "version": version }).to_string())
        }
        Ok(None) => Ok(serde_json::json!({ "status": "up_to_date" }).to_string()),
        Err(e) => Err(e.to_string()),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // The desktop app has no use for a service worker — see the function's
    // comment. This runs before the webview exists, so nothing holds the
    // files open.
    clear_webview_service_worker_cache();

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
        // The wake word needs the microphone. Tauri only installs a WebView2
        // permission handler when one is configured, so without this the app
        // rides on the webview's default — and a single "block" is remembered
        // for the app's lifetime with no way to undo it from inside. Voice is
        // the whole point of the assistant, so the microphone is granted
        // outright; everything else keeps the platform default.
        .on_permission_request(|_webview, kind| match kind {
            tauri::webview::PermissionKind::Microphone => tauri::webview::PermissionResponse::Allow,
            _ => tauri::webview::PermissionResponse::Default,
        })
        .manage(PendingDesktopCode::default())
        .setup(|app| {
            eprintln!("[deep-link] setup: argv = {:?}", std::env::args().collect::<Vec<_>>());

            // Make sure the `studyworks://` scheme is registered. The
            // installer does this for released builds; a dev build has to do
            // it for itself.
            let _ = app.deep_link().register_all();

            let handle = app.handle().clone();

            // The app was launched by the deep link itself: the code is here
            // already, and the frontend may not be listening yet — so it is
            // kept as well as announced.
            match handle.deep_link().get_current() {
                Ok(Some(urls)) => {
                    eprintln!("[deep-link] current urls = {:?}", urls);
                    for url in urls {
                        if let Some(code) = desktop_auth_code(url.as_str()) {
                            eprintln!("[deep-link] cold start code = {code}");
                            if let Ok(mut slot) = handle.state::<PendingDesktopCode>().0.lock() {
                                *slot = Some(code.clone());
                            }
                            let _ = handle.emit("desktop-auth-code", code);
                        }
                    }
                }
                Ok(None) => eprintln!("[deep-link] no current url"),
                Err(err) => eprintln!("[deep-link] get_current failed: {err}"),
            }

            // The app was already running: hand the code over straight away.
            let emitter = handle.clone();
            handle.deep_link().on_open_url(move |event| {
                for url in event.urls() {
                    eprintln!("[deep-link] open url = {url}");
                    if let Some(code) = desktop_auth_code(url.as_str()) {
                        eprintln!("[deep-link] warm code = {code}");
                        let _ = emitter.emit("desktop-auth-code", code);
                    }
                }
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            check_for_updates,
            install_update,
            open_in_browser,
            take_desktop_auth_code,
            log_frontend,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::desktop_auth_code;

    #[test]
    fn reads_the_code_from_the_deep_link() {
        assert_eq!(
            desktop_auth_code("studyworks://auth/callback?code=abc-123_XYZ"),
            Some("abc-123_XYZ".to_string())
        );
    }

    #[test]
    fn ignores_a_link_without_a_code() {
        assert_eq!(desktop_auth_code("studyworks://auth/callback"), None);
        assert_eq!(desktop_auth_code("studyworks://auth/callback?other=1"), None);
        assert_eq!(desktop_auth_code("studyworks://auth/callback?code="), None);
    }
}
