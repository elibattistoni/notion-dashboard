//! Scorcio desktop app: a window on the local dashboard server (127.0.0.1:4310).
//!
//! The app starts the server from this checkout's last build, or reuses one that is already
//! running, and stops the one it started when it quits. The page gets no access to the app's
//! native side (the app grants no capabilities, so no command can be called); links open in the
//! default browser. A second launch focuses this window and can move it to a dashboard page
//! (`--url`). See README "Desktop app".

mod links;
mod server;

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::thread;

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu, WINDOW_SUBMENU_ID};
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Manager, RunEvent, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Wry};

const WINDOW: &str = "main";

/// The checkout whose build the app runs: the one it was built from (src-tauri/..).
fn checkout() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .expect("src-tauri has a parent folder")
        .to_path_buf()
}

/// The server this app started, if any: stopped when the app exits.
#[derive(Default)]
struct OwnServer(Mutex<Option<server::Server>>);

/// The page to show once the server answers: a requested one, else the home page.
#[derive(Default)]
struct PendingPage(Mutex<Option<Url>>);

fn main() {
    let first_page = links::requested_page(&std::env::args().collect::<Vec<_>>());

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            let Some(window) = app.get_webview_window(WINDOW) else {
                return;
            };
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
            if let Some(page) = links::requested_page(&args) {
                if window.url().is_ok_and(|url| links::is_dashboard(&url)) {
                    let _ = window.navigate(page);
                } else {
                    // Still starting (or showing an error): go there once the server answers.
                    *app.state::<PendingPage>().0.lock().unwrap() = Some(page);
                }
            }
        }))
        .manage(OwnServer::default())
        .manage(PendingPage(Mutex::new(first_page)))
        .menu(build_menu)
        .on_menu_event(|app, event| {
            let Some(window) = app.get_webview_window(WINDOW) else {
                return;
            };
            match event.id().as_ref() {
                "reload" => reload(app, &window),
                "back" => {
                    let _ = window.eval("history.back()");
                }
                "forward" => {
                    let _ = window.eval("history.forward()");
                }
                _ => {}
            }
        })
        .setup(|app| {
            let window = WebviewWindowBuilder::new(app, WINDOW, WebviewUrl::App("index.html".into()))
                .title("Scorcio")
                .inner_size(1280.0, 860.0)
                .min_inner_size(640.0, 480.0)
                .on_navigation(|url| {
                    if links::is_dashboard(url) || links::is_app_page(url) {
                        return true;
                    }
                    links::open_outside(url);
                    false
                })
                .on_new_window(|url, _features| {
                    // target="_blank" links: never a second window; other sites go to the browser.
                    links::open_outside(&url);
                    NewWindowResponse::Deny
                })
                .on_document_title_changed(|window, title| {
                    let _ = window.set_title(&title);
                })
                .build()?;
            connect(app.handle().clone(), window);
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building Scorcio");

    app.run(|app, event| {
        if let RunEvent::Exit = event {
            if let Some(mut own) = app.state::<OwnServer>().0.lock().unwrap().take() {
                own.stop();
            }
        }
    });
}

/// Reuses or starts the server off the main thread, then shows the dashboard or the error.
fn connect(app: AppHandle, window: WebviewWindow) {
    thread::spawn(move || match prepare_server(&app) {
        Ok(()) => {
            let page = app.state::<PendingPage>().0.lock().unwrap().take();
            let _ = window.navigate(page.unwrap_or_else(links::home));
        }
        Err(message) => show_status(&window, &message),
    });
}

fn prepare_server(app: &AppHandle) -> Result<(), String> {
    match server::check_health() {
        server::Health::Ours => return Ok(()),
        server::Health::Other => return Err(something_else_on_port()),
        server::Health::Down => {}
    }
    let home = std::env::var_os("HOME").map(PathBuf::from).ok_or("HOME is not set.")?;
    let nvm_dir = std::env::var("NVM_DIR").ok();
    let setup = server::setup(&checkout(), &home, nvm_dir.as_deref())?;
    let mut started = server::start(&setup)?;
    match server::wait_for_health(server::START_TIMEOUT, &mut started) {
        server::Health::Ours if started.has_exited() => Ok(()), // another run's server answers
        server::Health::Ours => {
            *app.state::<OwnServer>().0.lock().unwrap() = Some(started);
            Ok(())
        }
        server::Health::Other => {
            started.stop();
            Err(something_else_on_port())
        }
        server::Health::Down => {
            started.stop();
            Err(format!(
                "The dashboard server didn't start within {} s. Its log: {}",
                server::START_TIMEOUT.as_secs(),
                setup.log_file().display()
            ))
        }
    }
}

fn something_else_on_port() -> String {
    format!(
        "Something else answers on http://{}:{}: another program, or a dashboard server from a branch without /api/health. Stop it, then reload (⌘R).",
        links::HOST,
        links::PORT
    )
}

/// Shows a message on the app's own page (ui/index.html reads it from the fragment).
fn show_status(window: &WebviewWindow, message: &str) {
    let mut url = Url::parse("tauri://localhost/index.html").expect("valid app page URL");
    url.set_fragment(Some(message));
    let _ = window.navigate(url);
    let _ = window.set_title("Scorcio");
}

/// ⌘R: reloads the dashboard, or on the app's own page (an error) tries the server again.
fn reload(app: &AppHandle, window: &WebviewWindow) {
    if window.url().is_ok_and(|url| links::is_dashboard(&url)) {
        let _ = window.reload();
    } else {
        let mut url = Url::parse("tauri://localhost/index.html").expect("valid app page URL");
        url.set_fragment(None);
        let _ = window.navigate(url);
        connect(app.clone(), window.clone());
    }
}

/// The macOS menu: Tauri's default plus View > Reload, Back and Forward.
fn build_menu(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let name = app.package_info().name.clone();
    let sep = || PredefinedMenuItem::separator(app);
    Menu::with_items(
        app,
        &[
            &Submenu::with_items(
                app,
                &name,
                true,
                &[
                    &PredefinedMenuItem::about(app, None, None)?,
                    &sep()?,
                    &PredefinedMenuItem::services(app, None)?,
                    &sep()?,
                    &PredefinedMenuItem::hide(app, None)?,
                    &PredefinedMenuItem::hide_others(app, None)?,
                    &PredefinedMenuItem::show_all(app, None)?,
                    &sep()?,
                    &PredefinedMenuItem::quit(app, None)?,
                ],
            )?,
            &Submenu::with_items(
                app,
                "Edit",
                true,
                &[
                    &PredefinedMenuItem::undo(app, None)?,
                    &PredefinedMenuItem::redo(app, None)?,
                    &sep()?,
                    &PredefinedMenuItem::cut(app, None)?,
                    &PredefinedMenuItem::copy(app, None)?,
                    &PredefinedMenuItem::paste(app, None)?,
                    &PredefinedMenuItem::select_all(app, None)?,
                ],
            )?,
            &Submenu::with_items(
                app,
                "View",
                true,
                &[
                    &MenuItem::with_id(app, "reload", "Reload", true, Some("CmdOrCtrl+R"))?,
                    &sep()?,
                    &MenuItem::with_id(app, "back", "Back", true, Some("CmdOrCtrl+["))?,
                    &MenuItem::with_id(app, "forward", "Forward", true, Some("CmdOrCtrl+]"))?,
                    &sep()?,
                    &PredefinedMenuItem::fullscreen(app, None)?,
                ],
            )?,
            &Submenu::with_id_and_items(
                app,
                WINDOW_SUBMENU_ID,
                "Window",
                true,
                &[
                    &PredefinedMenuItem::minimize(app, None)?,
                    &PredefinedMenuItem::maximize(app, None)?,
                    &sep()?,
                    &PredefinedMenuItem::close_window(app, None)?,
                ],
            )?,
        ],
    )
}
