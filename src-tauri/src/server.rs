//! The dashboard server: is it running, can it start, start it, stop the one this app started.
//!
//! Same rules as the `scorcio` launcher (scripts/scorcio): `next start` from the checkout's last
//! build on 127.0.0.1:4310, Node from nvm's install of the `.nvmrc` version, a minimal
//! environment, its output in ~/Library/Logs/scorcio/server.log. The app never reads the Notion
//! token: the server reads it from the Keychain itself.

use std::fs::{self, File, OpenOptions};
use std::io::{ErrorKind, Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt, PermissionsExt};
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, Instant};

use crate::links::{HOST, PORT};

pub const START_TIMEOUT: Duration = Duration::from_secs(15);
pub const STOP_TIMEOUT: Duration = Duration::from_secs(5);
const HEALTH_TIMEOUT: Duration = Duration::from_millis(500);
const HEALTH_INTERVAL: Duration = Duration::from_millis(100);

/// The Node versions the server runs on: package.json "engines", >=26.13.1 <27.
const NODE_MIN: (u64, u64, u64) = (26, 13, 1);
const NODE_BELOW_MAJOR: u64 = 27;

/// The server's PATH: the system folders only (it runs `security` for the Keychain). An app
/// started from Finder gets no shell PATH anyway.
const SERVER_PATH: &str = "/usr/bin:/bin:/usr/sbin:/sbin";
const SERVER_ENV_KEYS: &[&str] = &["HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "LC_CTYPE", "TMPDIR", "TZ"];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Health {
    /// The dashboard answers `/api/health`.
    Ours,
    /// Nothing listens on the port.
    Down,
    /// Something else answers, or the answer is not the dashboard's.
    Other,
    /// Something accepts the connection but gives no full answer in time: possibly a dashboard
    /// server that is still setting up (Next.js accepts connections before it can answer).
    NoAnswer,
}

/// `GET /api/health` on the dashboard port; the whole check (connect, send, read) ends within
/// `timeout`, however the other side answers.
pub fn check_health(timeout: Duration) -> Health {
    check_health_at(SocketAddr::from(([127, 0, 0, 1], PORT)), timeout)
}

fn check_health_at(addr: SocketAddr, timeout: Duration) -> Health {
    let deadline = Instant::now() + timeout;
    let mut stream = match TcpStream::connect_timeout(&addr, timeout) {
        Ok(stream) => stream,
        Err(e) if e.kind() == ErrorKind::ConnectionRefused => return Health::Down,
        Err(_) => return Health::NoAnswer,
    };
    let remaining = || deadline.checked_duration_since(Instant::now()).filter(|d| !d.is_zero());
    let Some(left) = remaining() else {
        return Health::NoAnswer;
    };
    let _ = stream.set_write_timeout(Some(left));
    // HTTP/1.0: the answer comes without chunked encoding and the server closes the connection.
    let request = format!("GET /api/health HTTP/1.0\r\nHost: {HOST}:{PORT}\r\nAccept: application/json\r\n\r\n");
    if stream.write_all(request.as_bytes()).is_err() {
        return Health::NoAnswer;
    }
    let mut response = Vec::new();
    let mut chunk = [0u8; 4096];
    loop {
        let Some(left) = remaining() else {
            return Health::NoAnswer;
        };
        let _ = stream.set_read_timeout(Some(left));
        match stream.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => response.extend_from_slice(&chunk[..n]),
            Err(e) if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => return Health::NoAnswer,
            Err(_) => return Health::Other,
        }
        if response.len() > MAX_HEALTH_RESPONSE {
            return Health::Other;
        }
        match framing(&response) {
            Framing::Complete => break,
            Framing::Invalid => return Health::Other,
            Framing::Incomplete | Framing::UntilClose => {}
        }
    }
    // The connection closed: the answer must be whole.
    match framing(&response) {
        Framing::Complete | Framing::UntilClose => parse_health(&response),
        Framing::Incomplete | Framing::Invalid => Health::Other,
    }
}

/// The health answer is tiny: anything bigger is not the dashboard.
const MAX_HEALTH_RESPONSE: usize = 16 * 1024;

#[derive(Debug, PartialEq, Eq)]
enum Framing {
    /// Headers and as many body bytes as Content-Length says.
    Complete,
    /// Headers not finished, or fewer body bytes than Content-Length.
    Incomplete,
    /// Headers without Content-Length: the body ends when the server closes the connection.
    UntilClose,
    /// A Content-Length that can't be right (not a number, or more than a health answer can be).
    Invalid,
}

fn framing(response: &[u8]) -> Framing {
    let Some(head_end) = response.windows(4).position(|w| w == b"\r\n\r\n") else {
        return Framing::Incomplete;
    };
    let head = String::from_utf8_lossy(&response[..head_end]);
    let declared = head.lines().find_map(|line| {
        let (name, value) = line.split_once(':')?;
        name.trim()
            .eq_ignore_ascii_case("content-length")
            .then(|| value.trim().to_string())
    });
    let Some(declared) = declared else {
        return Framing::UntilClose;
    };
    let Ok(length) = declared.parse::<usize>() else {
        return Framing::Invalid;
    };
    if length > MAX_HEALTH_RESPONSE {
        return Framing::Invalid;
    }
    let body = response.len() - (head_end + 4);
    if body >= length {
        Framing::Complete
    } else {
        Framing::Incomplete
    }
}

/// Reads a raw HTTP answer: status 200 and the JSON body `{"app":"scorcio"}`.
fn parse_health(response: &[u8]) -> Health {
    let text = String::from_utf8_lossy(response);
    let Some((head, body)) = text.split_once("\r\n\r\n") else {
        return Health::Other;
    };
    let status_ok = head
        .lines()
        .next()
        .and_then(|line| line.split_whitespace().nth(1))
        .is_some_and(|code| code == "200");
    if !status_ok {
        return Health::Other;
    }
    match serde_json::from_str::<serde_json::Value>(body.trim()) {
        Ok(value) if value.get("app").and_then(|v| v.as_str()) == Some("scorcio") => Health::Ours,
        _ => Health::Other,
    }
}

/// Checks until the dashboard answers or the time is up; returns the last answer. With `server`
/// (one this app started): if it has exited and nothing listens, it failed, no point waiting.
/// Without (waiting for another starter's server): nothing listening means that one is gone. If
/// something answers that isn't the dashboard yet, keep waiting: another starter's server (the
/// launcher's) may still be setting up.
pub fn wait_for_health(total: Duration, server: Option<&Server>) -> Health {
    let end = Instant::now() + total;
    loop {
        let left = end.saturating_duration_since(Instant::now());
        let health = check_health(HEALTH_TIMEOUT.min(left.max(Duration::from_millis(1))));
        let now = Instant::now();
        let failed = health == Health::Down && server.is_none_or(Server::has_exited);
        if health == Health::Ours || now >= end || failed {
            return health;
        }
        thread::sleep(HEALTH_INTERVAL.min(end - now));
    }
}

/// The first check on launch.
pub fn check_health_now() -> Health {
    check_health(HEALTH_TIMEOUT)
}

/// Everything a server start needs, checked before anything starts.
#[derive(Debug)]
pub struct Setup {
    checkout: PathBuf,
    node: PathBuf,
    next_bin: PathBuf,
    stopper: PathBuf,
    log_file: PathBuf,
}

pub fn setup(checkout: &Path, home: &Path, nvm_dir: Option<&str>) -> Result<Setup, String> {
    let next_bin = checkout.join("node_modules/next/dist/bin/next");
    let stopper = checkout.join("src-tauri/server/stop-with-app.js");
    if !next_bin.is_file() {
        return Err(format!(
            "Dependencies are missing in {}: run `npm ci` there.",
            checkout.display()
        ));
    }
    if !checkout.join(".next/BUILD_ID").is_file() {
        return Err(format!(
            "No production build in {}: run `npm run build` there.",
            checkout.display()
        ));
    }
    if !stopper.is_file() {
        return Err(format!("{} is missing.", stopper.display()));
    }
    let node = server_node(checkout, home, nvm_dir)?;
    Ok(Setup {
        checkout: checkout.to_path_buf(),
        node,
        next_bin,
        stopper,
        log_file: home.join("Library/Logs/scorcio/server.log"),
    })
}

impl Setup {
    pub fn log_file(&self) -> &Path {
        &self.log_file
    }
}

/// nvm's install of the `.nvmrc` version, which must be an exact version that fits "engines".
fn server_node(checkout: &Path, home: &Path, nvm_dir: Option<&str>) -> Result<PathBuf, String> {
    let nvmrc = checkout.join(".nvmrc");
    let wanted = fs::read_to_string(&nvmrc).map_err(|_| {
        format!(
            "{} is missing: it names the Node version the server runs on.",
            nvmrc.display()
        )
    })?;
    let wanted = wanted.trim();
    let Some(version) = parse_version(wanted) else {
        return Err(format!(
            "{} holds \"{wanted}\", not an exact version like 26.13.1.",
            nvmrc.display()
        ));
    };
    if !satisfies_server_node(version) {
        return Err(format!(
            "The server needs Node >=26.13.1 <27; .nvmrc asks for {wanted}."
        ));
    }
    let node = nvm_node_path(version, home, nvm_dir);
    if !is_executable(&node) {
        return Err(format!(
            "nvm has no Node {wanted} ({}). Install it with `nvm install` in {}.",
            node.display(),
            checkout.display()
        ));
    }
    Ok(node)
}

/// "26.13.1" or "v26.13.1": no pre-release suffix, alias or comment.
fn parse_version(text: &str) -> Option<(u64, u64, u64)> {
    let mut parts = text.trim().strip_prefix('v').unwrap_or(text.trim()).split('.');
    let mut next = || -> Option<u64> {
        let part = parts.next()?;
        if part.is_empty() || !part.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        part.parse().ok()
    };
    let version = (next()?, next()?, next()?);
    parts.next().is_none().then_some(version)
}

fn satisfies_server_node(version: (u64, u64, u64)) -> bool {
    version.0 < NODE_BELOW_MAJOR && version >= NODE_MIN
}

/// Where nvm installs a Node version: $NVM_DIR (if absolute) or ~/.nvm.
fn nvm_node_path(version: (u64, u64, u64), home: &Path, nvm_dir: Option<&str>) -> PathBuf {
    let dir = match nvm_dir {
        Some(dir) if dir.starts_with('/') => PathBuf::from(dir),
        _ => home.join(".nvm"),
    };
    dir.join(format!(
        "versions/node/v{}.{}.{}/bin/node",
        version.0, version.1, version.2
    ))
}

fn is_executable(path: &Path) -> bool {
    fs::metadata(path).is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
}

/// A server this app started. It stops on its own when the app ends (its stdin pipe closes, see
/// server/stop-with-app.js); `stop` does it right away and waits. Shared between the start worker
/// and the exit handler, so a quit during startup stops it too.
pub struct Server {
    child: Mutex<Child>,
    stdin: Mutex<Option<ChildStdin>>,
}

pub fn start(setup: &Setup) -> Result<Server, String> {
    let log = open_log(&setup.log_file)?;
    let log_err = log.try_clone().map_err(|e| format!("Can't use the log file: {e}"))?;
    let mut command = Command::new(&setup.node);
    command
        .arg("--require")
        .arg(&setup.stopper)
        .arg(&setup.next_bin)
        .args(["start", "--hostname", HOST, "--port", &PORT.to_string()])
        .current_dir(&setup.checkout)
        .env_clear()
        .env("PATH", SERVER_PATH)
        .env("NODE_ENV", "production")
        .env("DATA_SOURCE", "notion")
        .stdin(Stdio::piped())
        .stdout(log)
        .stderr(log_err)
        // Its own process group, so a Ctrl-C in a terminal that started the app doesn't reach it.
        .process_group(0);
    for key in SERVER_ENV_KEYS {
        if let Some(value) = std::env::var_os(key) {
            command.env(key, value);
        }
    }
    let mut child = command
        .spawn()
        .map_err(|e| format!("Couldn't start the dashboard server: {e}"))?;
    let stdin = child.stdin.take();
    Ok(Server {
        child: Mutex::new(child),
        stdin: Mutex::new(stdin),
    })
}

impl Server {
    pub fn has_exited(&self) -> bool {
        !matches!(self.child.lock().unwrap().try_wait(), Ok(None))
    }

    /// Stops the server and waits for it (up to STOP_TIMEOUT, then it is killed).
    pub fn stop(&self) {
        {
            // Held from the check to the signal: no one else can reap the child in between, so its
            // process ID can't have gone to another process.
            let mut child = self.child.lock().unwrap();
            if !matches!(child.try_wait(), Ok(None)) {
                return;
            }
            // Closing the pipe asks the server to stop (SIGTERM to itself); signal it too, in case.
            drop(self.stdin.lock().unwrap().take());
            // SAFETY: kill(2) on the process this app spawned; it is still running (just checked)
            // and can't be reaped while this lock is held.
            unsafe { libc::kill(child.id() as libc::pid_t, libc::SIGTERM) };
        }
        let end = Instant::now() + STOP_TIMEOUT;
        while Instant::now() < end {
            if self.has_exited() {
                return;
            }
            thread::sleep(Duration::from_millis(50));
        }
        let mut child = self.child.lock().unwrap();
        let _ = child.kill();
        let _ = child.wait();
    }
}

/// Opens the log file emptied, with the launcher's checks: the folder is a real folder of this
/// user that others can't write to; the file is never opened through a link, never blocks on a
/// special file, and must be a regular file of this user that others can't write to. It is emptied
/// only after those checks.
fn open_log(path: &Path) -> Result<File, String> {
    let dir = path.parent().ok_or("The log file has no folder.")?;
    ensure_private_dir(dir)?;
    let file = OpenOptions::new()
        .write(true)
        .create(true)
        .mode(0o600)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)
        .map_err(|e| format!("Can't open {}: {e}", path.display()))?;
    let meta = file
        .metadata()
        .map_err(|e| format!("Can't check {}: {e}", path.display()))?;
    // SAFETY: getuid(2) has no preconditions and can't fail.
    let uid = unsafe { libc::getuid() };
    if !meta.is_file() || meta.uid() != uid || meta.mode() & 0o022 != 0 {
        return Err(format!(
            "{} must be a regular file of yours that others can't write to.",
            path.display()
        ));
    }
    file.set_len(0)
        .map_err(|e| format!("Can't empty {}: {e}", path.display()))?;
    Ok(file)
}

pub(crate) fn ensure_private_dir(dir: &Path) -> Result<(), String> {
    if fs::symlink_metadata(dir).is_err() {
        fs::DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(dir)
            .map_err(|e| format!("Can't create {}: {e}", dir.display()))?;
    }
    let meta = fs::symlink_metadata(dir).map_err(|e| format!("Can't check {}: {e}", dir.display()))?;
    // SAFETY: getuid(2) has no preconditions and can't fail.
    let uid = unsafe { libc::getuid() };
    if !meta.is_dir() || meta.uid() != uid || meta.mode() & 0o022 != 0 {
        return Err(format!(
            "{} must be a folder of yours (not a link) that others can't write to.",
            dir.display()
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn health_answer() {
        let ours = b"HTTP/1.1 200 OK\r\ncontent-type: application/json\r\n\r\n{\"app\":\"scorcio\"}";
        assert_eq!(parse_health(ours), Health::Ours);
        let other_app = b"HTTP/1.1 200 OK\r\n\r\n{\"app\":\"something\"}";
        assert_eq!(parse_health(other_app), Health::Other);
        let not_found = b"HTTP/1.1 404 Not Found\r\n\r\n{\"app\":\"scorcio\"}";
        assert_eq!(parse_health(not_found), Health::Other);
        let html = b"HTTP/1.1 200 OK\r\n\r\n<html></html>";
        assert_eq!(parse_health(html), Health::Other);
        assert_eq!(parse_health(b""), Health::Other);
        assert_eq!(parse_health(b"garbage"), Health::Other);
    }

    #[test]
    fn response_framing() {
        assert_eq!(
            framing(b"HTTP/1.1 200 OK\r\nContent-Length: 17\r\n"),
            Framing::Incomplete
        );
        assert_eq!(
            framing(b"HTTP/1.1 200 OK\r\nContent-Length: 17\r\n\r\n{\"app\""),
            Framing::Incomplete
        );
        assert_eq!(
            framing(b"HTTP/1.1 200 OK\r\ncontent-length: 17\r\n\r\n{\"app\":\"scorcio\"}"),
            Framing::Complete
        );
        assert_eq!(
            framing(b"HTTP/1.1 200 OK\r\n\r\n{\"app\":\"scorcio\"}"),
            Framing::UntilClose
        );
        // A length that would overflow an offset, or can't be a health answer.
        let huge = format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n", usize::MAX);
        assert_eq!(framing(huge.as_bytes()), Framing::Invalid);
        assert_eq!(
            framing(b"HTTP/1.1 200 OK\r\nContent-Length: 99999\r\n\r\n"),
            Framing::Invalid
        );
        assert_eq!(
            framing(b"HTTP/1.1 200 OK\r\nContent-Length: -1\r\n\r\n"),
            Framing::Invalid
        );
    }

    #[test]
    fn health_check_rejects_a_body_cut_short() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        thread::spawn(move || {
            if let Ok((mut stream, _)) = listener.accept() {
                let mut buf = [0u8; 1024];
                let _ = stream.read(&mut buf);
                // Declares 17 bytes, sends 7, closes.
                let _ = stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 17\r\n\r\n{\"app\":");
            }
        });
        assert_eq!(check_health_at(addr, Duration::from_millis(500)), Health::Other);
    }

    #[test]
    fn health_check_stops_at_its_deadline() {
        // A listener that keeps sending one byte every 100 ms, never finishing its answer.
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        thread::spawn(move || {
            if let Ok((mut stream, _)) = listener.accept() {
                for _ in 0..50 {
                    if stream.write_all(b"x").is_err() {
                        break;
                    }
                    thread::sleep(Duration::from_millis(100));
                }
            }
        });
        let started = Instant::now();
        assert_eq!(check_health_at(addr, Duration::from_millis(500)), Health::NoAnswer);
        assert!(
            started.elapsed() < Duration::from_millis(800),
            "{:?}",
            started.elapsed()
        );
    }

    #[test]
    fn health_check_reads_a_complete_answer_without_waiting_for_close() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        thread::spawn(move || {
            if let Ok((mut stream, _)) = listener.accept() {
                let mut buf = [0u8; 1024];
                let _ = stream.read(&mut buf);
                let body = r#"{"app":"scorcio"}"#;
                let answer = format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n{body}", body.len());
                let _ = stream.write_all(answer.as_bytes());
                thread::sleep(Duration::from_secs(2)); // keeps the connection open
            }
        });
        let started = Instant::now();
        assert_eq!(check_health_at(addr, Duration::from_millis(500)), Health::Ours);
        assert!(
            started.elapsed() < Duration::from_millis(400),
            "{:?}",
            started.elapsed()
        );
    }

    #[test]
    fn versions() {
        assert_eq!(parse_version("26.13.1"), Some((26, 13, 1)));
        assert_eq!(parse_version("v26.13.1\n"), Some((26, 13, 1)));
        assert_eq!(parse_version("lts/*"), None);
        assert_eq!(parse_version("26.13"), None);
        assert_eq!(parse_version("26.13.1-rc.1"), None);
        assert_eq!(parse_version("26.13.1.0"), None);
        assert!(satisfies_server_node((26, 13, 1)));
        assert!(satisfies_server_node((26, 20, 0)));
        assert!(!satisfies_server_node((26, 13, 0)));
        assert!(!satisfies_server_node((27, 0, 0)));
        assert!(!satisfies_server_node((24, 22, 3)));
    }

    #[test]
    fn nvm_path() {
        let home = Path::new("/Users/someone");
        assert_eq!(
            nvm_node_path((26, 13, 1), home, None),
            PathBuf::from("/Users/someone/.nvm/versions/node/v26.13.1/bin/node")
        );
        assert_eq!(
            nvm_node_path((26, 13, 1), home, Some("/opt/nvm")),
            PathBuf::from("/opt/nvm/versions/node/v26.13.1/bin/node")
        );
        assert_eq!(
            nvm_node_path((26, 13, 1), home, Some("relative")),
            PathBuf::from("/Users/someone/.nvm/versions/node/v26.13.1/bin/node")
        );
    }

    #[test]
    fn setup_reports_what_is_missing() {
        let dir = std::env::temp_dir().join(format!("scorcio-setup-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let err = setup(&dir, Path::new("/nonexistent-home"), None).unwrap_err();
        assert!(err.contains("npm ci"), "{err}");
        fs::create_dir_all(dir.join("node_modules/next/dist/bin")).unwrap();
        fs::write(dir.join("node_modules/next/dist/bin/next"), "").unwrap();
        let err = setup(&dir, Path::new("/nonexistent-home"), None).unwrap_err();
        assert!(err.contains("npm run build"), "{err}");
        fs::create_dir_all(dir.join(".next")).unwrap();
        fs::write(dir.join(".next/BUILD_ID"), "x").unwrap();
        fs::create_dir_all(dir.join("src-tauri/server")).unwrap();
        fs::write(dir.join("src-tauri/server/stop-with-app.js"), "").unwrap();
        fs::write(dir.join(".nvmrc"), "lts/*\n").unwrap();
        let err = setup(&dir, Path::new("/nonexistent-home"), None).unwrap_err();
        assert!(err.contains("not an exact version"), "{err}");
        fs::write(dir.join(".nvmrc"), "26.13.1\n").unwrap();
        let err = setup(&dir, Path::new("/nonexistent-home"), None).unwrap_err();
        assert!(err.contains("nvm install"), "{err}");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn log_file_checks() {
        let dir = std::env::temp_dir().join(format!("scorcio-log-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let log = dir.join("logs/server.log");
        open_log(&log).unwrap().write_all(b"old").unwrap();
        assert_eq!(fs::metadata(&log).unwrap().mode() & 0o777, 0o600);
        open_log(&log).unwrap();
        assert_eq!(fs::read(&log).unwrap(), b"", "emptied on each start");
        // A link in place of the file is refused.
        let link = dir.join("logs/link.log");
        std::os::unix::fs::symlink(&log, &link).unwrap();
        assert!(open_log(&link).is_err());
        // A folder others can write to is refused.
        fs::set_permissions(dir.join("logs"), fs::Permissions::from_mode(0o777)).unwrap();
        assert!(open_log(&log).is_err());
        fs::remove_dir_all(&dir).unwrap();
    }
}
