//! Which URLs stay in the window, which leave it for the default browser, and which page a
//! launch asks for.

use tauri::Url;

pub const HOST: &str = "127.0.0.1";
pub const PORT: u16 = 4310;

/// The dashboard's home page.
pub fn home() -> Url {
    Url::parse(&format!("http://{HOST}:{PORT}/")).expect("valid home URL")
}

/// A page of the dashboard server: the only pages the window shows, besides the app's own.
pub fn is_dashboard(url: &Url) -> bool {
    url.scheme() == "http"
        && url.host_str() == Some(HOST)
        && url.port() == Some(PORT)
        && url.username().is_empty()
        && url.password().is_none()
}

/// The app's own start and error page, bundled in the app (`ui/`).
pub fn is_app_page(url: &Url) -> bool {
    url.scheme() == "tauri" && url.host_str() == Some("localhost")
}

/// A link the default browser (or mail app) may open. Anything else (file:, javascript:, other
/// apps' schemes) is dropped.
pub fn opens_outside(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https" | "mailto") && !is_dashboard(url)
}

/// Hands a link to macOS, which opens it in the default browser.
pub fn open_outside(url: &Url) {
    if !opens_outside(url) {
        return;
    }
    // A parsed http(s)/mailto URL never starts with "-", so `open` can't read it as an option.
    if let Err(e) = std::process::Command::new("/usr/bin/open").arg(url.as_str()).spawn() {
        eprintln!("scorcio: couldn't open a link in the browser: {e}");
    }
}

/// The page a launch asks for: `--url <dashboard URL>`. Any other value is ignored, so a second
/// launch can only move the window to a page of the dashboard.
pub fn requested_page(args: &[String]) -> Option<Url> {
    let pos = args.iter().position(|a| a == "--url")?;
    dashboard_page(args.get(pos + 1)?)
}

/// A dashboard page given as text (a launch's `--url`, or a later launch's message).
pub fn dashboard_page(text: &str) -> Option<Url> {
    let url = Url::parse(text.trim()).ok()?;
    is_dashboard(&url).then_some(url)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(s: &str) -> Url {
        Url::parse(s).unwrap()
    }

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn dashboard_is_only_the_local_server() {
        assert!(is_dashboard(&url("http://127.0.0.1:4310/")));
        assert!(is_dashboard(&url("http://127.0.0.1:4310/projects/abc?task=1")));
        assert!(!is_dashboard(&url("https://127.0.0.1:4310/")));
        assert!(!is_dashboard(&url("http://127.0.0.1:4311/")));
        assert!(!is_dashboard(&url("http://localhost:4310/")));
        assert!(!is_dashboard(&url("http://127.0.0.1/")));
        assert!(!is_dashboard(&url("http://user:pw@127.0.0.1:4310/")));
        assert!(!is_dashboard(&url("http://example.com:4310/")));
    }

    #[test]
    fn only_web_and_mail_links_leave_the_window() {
        assert!(opens_outside(&url("https://app.notion.com/p/abc")));
        assert!(opens_outside(&url("http://example.com/")));
        assert!(opens_outside(&url("mailto:someone@example.com")));
        assert!(!opens_outside(&url("http://127.0.0.1:4310/")));
        assert!(!opens_outside(&url("file:///etc/passwd")));
        assert!(!opens_outside(&url("javascript:alert(1)")));
        assert!(!opens_outside(&url("notion://www.notion.so/abc")));
        assert!(!opens_outside(&url("tauri://localhost/index.html")));
    }

    #[test]
    fn app_page_is_the_bundled_one() {
        assert!(is_app_page(&url("tauri://localhost/index.html")));
        assert!(!is_app_page(&url("tauri://example.com/")));
        assert!(!is_app_page(&url("http://localhost/")));
    }

    #[test]
    fn requested_page_takes_only_dashboard_urls() {
        let task = "http://127.0.0.1:4310/projects/p?task=t";
        assert_eq!(requested_page(&args(&["scorcio", "--url", task])), Some(url(task)));
        assert_eq!(
            requested_page(&args(&["scorcio", "--url", "https://example.com/"])),
            None
        );
        assert_eq!(requested_page(&args(&["scorcio", "--url", "not a url"])), None);
        assert_eq!(requested_page(&args(&["scorcio", "--url"])), None);
        assert_eq!(requested_page(&args(&["scorcio"])), None);
        // macOS adds -psn_… when Finder starts an app: ignored.
        assert_eq!(requested_page(&args(&["scorcio", "-psn_0_12345"])), None);
    }
}
