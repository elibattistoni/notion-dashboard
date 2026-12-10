//! Scorcio desktop app: a window on the local dashboard server (127.0.0.1:4310).
//!
//! The app starts the server from this checkout's last build, or reuses one that is already
//! running, and stops the one it started when it quits. The app grants the page no capabilities
//! and registers no commands of its own; links to other sites open in the default browser. A
//! second launch focuses this window and can move it to a dashboard page (`--url`), see
//! instance.rs. See README "Desktop app".

mod instance;
mod links;
mod server;

use std::fs::File;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu, WINDOW_SUBMENU_ID};
use tauri::webview::{NewWindowResponse, PageLoadEvent};
use tauri::{AppHandle, Manager, RunEvent, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent, Wry};

const WINDOW: &str = "main";

/// The checkout whose build the app runs: the one it was built from (src-tauri/..).
fn checkout() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .expect("src-tauri has a parent folder")
        .to_path_buf()
}

/// The server this app started, if any. Set as soon as the server starts, so a quit during
/// startup stops it too; stopped when the app exits.
#[derive(Default)]
struct OwnServer(Mutex<Option<Arc<server::Server>>>);

/// A page asked for by a launch, shown once the window is on the dashboard.
#[derive(Default)]
struct PendingPage(Mutex<Option<Url>>);

/// The page the start sent the window to, until the dashboard has loaded: a ⌘R or a retry in
/// between shows this page again instead of Home.
#[derive(Default)]
struct StartupPage(Mutex<Option<Url>>);

/// True while a worker reuses or starts the server: one at a time.
#[derive(Default)]
struct Connecting(AtomicBool);

/// The single-instance lock (held for the app's life) and the socket's listener (closed first
/// when the app quits).
struct Instance {
    _lock: File,
    listening: Mutex<Option<instance::Listening>>,
}

fn main() {
    let first_page = links::requested_page(&std::env::args().collect::<Vec<_>>());

    // One instance per user: a later launch hands its page to the first one and exits.
    let mut listener = None;
    let mut instance = None;
    match std::env::var_os("HOME").map(|home| PathBuf::from(home).join("Library/Application Support/scorcio")) {
        Some(dir) => {
            let message = first_page.as_ref().map(Url::to_string).unwrap_or_default();
            match instance::acquire(&dir, &message, instance::HANDOFF_WAIT) {
                Ok(instance::Role::Forwarded) => return,
                Ok(instance::Role::First {
                    lock,
                    listener: l,
                    socket,
                }) => {
                    listener = Some((l, socket));
                    instance = Some(Instance {
                        _lock: lock,
                        listening: Mutex::new(None),
                    });
                }
                // Another instance is there but didn't take the page: no second window.
                Err(instance::AcquireError::Handoff(e)) => {
                    eprintln!("scorcio: {e}");
                    std::process::exit(1);
                }
                Err(instance::AcquireError::Setup(e)) => {
                    eprintln!("scorcio: running without the single-instance check: {e}")
                }
            }
        }
        None => eprintln!("scorcio: HOME is not set: running without the single-instance check"),
    }

    let mut builder = tauri::Builder::default()
        .manage(OwnServer::default())
        .manage(PendingPage(Mutex::new(first_page)))
        .manage(StartupPage::default())
        .manage(Connecting::default());
    if let Some(instance) = instance {
        builder = builder.manage(instance);
    }
    let app = builder
        .menu(build_menu)
        .on_window_event(|window, event| {
            // The window is about to go (its close button, which quits): no more pages from later
            // launches.
            if matches!(event, WindowEvent::CloseRequested { .. } | WindowEvent::Destroyed) {
                stop_taking_pages(window.app_handle());
            }
        })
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
        .setup(move |app| {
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
                .on_page_load(|window, payload| {
                    if payload.event() == PageLoadEvent::Finished && links::is_dashboard(payload.url()) {
                        // The start is over; then a page asked for while the window wasn't on the
                        // dashboard yet.
                        window.state::<StartupPage>().0.lock().unwrap().take();
                        show_pending(&window);
                    }
                })
                .on_document_title_changed(|window, title| {
                    let _ = window.set_title(&title);
                })
                .build()?;
            if let Some((listener, socket)) = listener.take() {
                let handle = app.handle().clone();
                let listening = instance::serve(listener, socket, move |message| on_second_launch(&handle, &message));
                if let Some(instance) = app.try_state::<Instance>() {
                    *instance.listening.lock().unwrap() = Some(listening);
                }
            }
            connect(app.handle().clone(), window);
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building Scorcio");

    app.run(|app, event| match event {
        // First stop taking pages: a launch now waits for this process to go, then starts anew.
        RunEvent::ExitRequested { .. } => stop_taking_pages(app),
        RunEvent::Exit => {
            stop_taking_pages(app);
            if let Some(own) = app.state::<OwnServer>().0.lock().unwrap().take() {
                own.stop();
            }
        }
        _ => {}
    });
}

fn stop_taking_pages(app: &AppHandle) {
    if let Some(instance) = app.try_state::<Instance>() {
        if let Some(listening) = instance.listening.lock().unwrap().as_ref() {
            listening.close();
        }
    }
}

/// A later launch (on the socket's thread, which must not wait for the UI thread: closing waits
/// for this): keep its page, then bring the window forward and show the page on the UI thread.
/// False when the window is gone (the app is quitting), so the launch gets no "ok".
fn on_second_launch(app: &AppHandle, message: &str) -> bool {
    if app.get_webview_window(WINDOW).is_none() {
        return false;
    }
    if let Some(page) = links::dashboard_page(message) {
        *app.state::<PendingPage>().0.lock().unwrap() = Some(page);
    }
    let handle = app.clone();
    app.run_on_main_thread(move || {
        let Some(window) = handle.get_webview_window(WINDOW) else {
            return;
        };
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        // On the dashboard: show the page now. Still starting (or an error): on_page_load shows it
        // once the dashboard has loaded.
        if window.url().is_ok_and(|url| links::is_dashboard(&url)) {
            show_pending(&window);
        }
    })
    .is_ok()
}

fn show_pending(window: &WebviewWindow) {
    let page = window.state::<PendingPage>().0.lock().unwrap().take();
    if let Some(page) = page {
        let _ = window.navigate(page);
    }
}

/// Reuses or starts the server off the main thread, then shows the dashboard or the error. Only
/// one worker runs at a time: a ⌘R while one runs does nothing.
fn connect(app: AppHandle, window: WebviewWindow) {
    if app.state::<Connecting>().0.swap(true, Ordering::SeqCst) {
        return;
    }
    thread::spawn(move || {
        let result = prepare_server(&app);
        app.state::<Connecting>().0.store(false, Ordering::SeqCst);
        match result {
            Ok(()) => {
                // A page asked for meanwhile, else the one an earlier start didn't get to load.
                let pending = app.state::<PendingPage>().0.lock().unwrap().take();
                let startup = app.state::<StartupPage>();
                let page = {
                    let mut startup = startup.0.lock().unwrap();
                    let page = pending.or_else(|| startup.take()).unwrap_or_else(links::home);
                    *startup = Some(page.clone());
                    page
                };
                let _ = window.navigate(page);
            }
            Err(message) => show_status(&window, &message),
        }
    });
}

fn prepare_server(app: &AppHandle) -> Result<(), String> {
    match server::check_health_now() {
        server::Health::Ours => return Ok(()),
        server::Health::Other => return Err(something_else_on_port()),
        // Something listens but doesn't answer yet: maybe another starter's server setting up.
        server::Health::NoAnswer => match server::wait_for_health(server::START_TIMEOUT, None) {
            server::Health::Ours => return Ok(()),
            server::Health::Down => {} // it went away: start our own
            _ => return Err(something_else_on_port()),
        },
        server::Health::Down => {}
    }
    let home = std::env::var_os("HOME").map(PathBuf::from).ok_or("HOME is not set.")?;
    let nvm_dir = std::env::var("NVM_DIR").ok();
    let setup = server::setup(&checkout(), &home, nvm_dir.as_deref())?;
    let started = Arc::new(server::start(&setup)?);
    let own = &app.state::<OwnServer>().0;
    *own.lock().unwrap() = Some(started.clone());
    let health = server::wait_for_health(server::START_TIMEOUT, Some(&started));
    if health == server::Health::Ours && !started.has_exited() {
        return Ok(()); // ours: stays in OwnServer
    }
    // Not ours to keep: another starter's server answers, or the start failed.
    {
        let mut own = own.lock().unwrap();
        if own.as_ref().is_some_and(|s| Arc::ptr_eq(s, &started)) {
            *own = None;
        }
    }
    started.stop();
    match health {
        server::Health::Ours => Ok(()), // another starter's server answers
        server::Health::Other => Err(something_else_on_port()),
        server::Health::Down | server::Health::NoAnswer => Err(format!(
            "The dashboard server didn't start within {} s. Its log: {}",
            server::START_TIMEOUT.as_secs(),
            setup.log_file().display()
        )),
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

/// ⌘R: on the error page, tries the server again (keeping the page asked for); while the start's
/// dashboard page hasn't loaded yet, loads that page again (WebKit may already report its URL
/// while still showing the starting page); on the dashboard, reloads it. On the plain starting
/// page it does nothing, so a second attempt can't replace the page the first one will show.
fn reload(app: &AppHandle, window: &WebviewWindow) {
    let Ok(url) = window.url() else { return };
    let connecting = app.state::<Connecting>().0.load(Ordering::SeqCst);
    if links::is_app_page(&url) && url.fragment().is_some_and(|message| !message.is_empty()) {
        if !connecting {
            let url = Url::parse("tauri://localhost/index.html").expect("valid app page URL");
            let _ = window.navigate(url);
            connect(app.clone(), window.clone());
        }
        return;
    }
    let startup = app.state::<StartupPage>().0.lock().unwrap().clone();
    if let Some(page) = startup {
        let _ = window.navigate(page);
    } else if links::is_dashboard(&url) {
        let _ = window.reload();
    }
}

/// The macOS menu: Tauri's default plus View > Reload, Back and Forward, without Window > Close
/// Window. The shortcuts are also listed in lib/shortcuts.ts.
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
                // No Close Window: its ⌘W would quit the app. ⌘W reaches the page instead, which
                // closes a tab (lib/shortcuts.ts); the window's close button still quits.
                &[
                    &PredefinedMenuItem::minimize(app, None)?,
                    &PredefinedMenuItem::maximize(app, None)?,
                ],
            )?,
        ],
    )
}
