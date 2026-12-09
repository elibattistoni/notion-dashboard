//! One instance of the app per user. The first launch holds a lock file for its whole life and
//! listens on a socket next to it; a later launch finds the lock taken, hands its requested page to
//! the first one through the socket, and exits.
//!
//! Both files live in a folder only this user can write to (~/Library/Application Support/scorcio,
//! checked like the log folder), and both ends check the other side's user ID, so no other account
//! can receive a launch's page or send one. The lock (flock) is released by the OS when the process
//! ends in any way, so a crash leaves no stale owner.
//!
//! Hand-off: the later launch sends its message, closes its side for writing, and waits for "ok".
//! The first instance answers "ok" only once it has taken the message, and stops answering when it
//! starts to quit (it removes its socket first). A launch that gets no "ok" tries again, taking the
//! lock itself once the old instance has gone, for up to HANDOFF_WAIT; then it gives up with an
//! error instead of opening a second window.

use std::fs::{self, File, OpenOptions};
use std::io::{ErrorKind, Read, Write};
use std::net::Shutdown;
use std::os::fd::AsRawFd;
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::{MetadataExt, OpenOptionsExt, PermissionsExt};
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

use crate::server::ensure_private_dir;

/// A message is one dashboard URL (or nothing): far below this.
const MAX_MESSAGE: usize = 4 * 1024;
/// The whole read of one message, and the wait for its "ok".
const IO_TIMEOUT: Duration = Duration::from_secs(1);
/// How long a later launch keeps trying to hand over its page, or to become the first instance.
/// Longer than a quitting instance can take to stop its server (server::STOP_TIMEOUT, then a kill).
pub const HANDOFF_WAIT: Duration = Duration::from_secs(8);
const ACK: &[u8] = b"ok";
/// macOS keeps a socket path in 104 bytes, the last one a NUL (sys/un.h).
const MAX_SOCKET_PATH: usize = 103;

pub enum Role {
    /// This is the first instance: keep `lock` alive and serve `listener`.
    First {
        lock: File,
        listener: UnixListener,
        socket: PathBuf,
    },
    /// Another instance took the message: exit.
    Forwarded,
}

pub enum AcquireError {
    /// The check can't work here (folder, lock file, socket path): run without it.
    Setup(String),
    /// Another instance holds the lock but didn't take the message: don't open a second window.
    Handoff(String),
}

pub fn acquire(dir: &Path, message: &str, wait: Duration) -> Result<Role, AcquireError> {
    if message.len() > MAX_MESSAGE {
        return Err(AcquireError::Handoff(format!(
            "The page to open is longer than {MAX_MESSAGE} bytes."
        )));
    }
    ensure_private_dir(dir).map_err(AcquireError::Setup)?;
    let lock_path = dir.join("app.lock");
    let socket = dir.join("app.sock");
    if socket.as_os_str().as_bytes().len() > MAX_SOCKET_PATH {
        return Err(AcquireError::Setup(format!(
            "{} is too long for a socket (at most {MAX_SOCKET_PATH} bytes on macOS).",
            socket.display()
        )));
    }
    let lock = open_lock(&lock_path).map_err(AcquireError::Setup)?;
    let end = Instant::now() + wait;
    loop {
        if try_lock(&lock).map_err(AcquireError::Setup)? {
            return listen(lock, socket).map_err(AcquireError::Setup);
        }
        let attempt = hand_over(&socket, message);
        if attempt.is_ok() {
            return Ok(Role::Forwarded);
        }
        if Instant::now() >= end {
            let reason = attempt.unwrap_err();
            return Err(AcquireError::Handoff(format!(
                "Scorcio is running but didn't take the page: {reason}"
            )));
        }
        thread::sleep(Duration::from_millis(50));
    }
}

/// True once this process holds the lock (no other instance is alive).
fn try_lock(lock: &File) -> Result<bool, String> {
    // SAFETY: flock(2) on a file descriptor `lock` owns.
    if unsafe { libc::flock(lock.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } == 0 {
        return Ok(true);
    }
    let err = std::io::Error::last_os_error();
    if err.raw_os_error() == Some(libc::EWOULDBLOCK) {
        Ok(false)
    } else {
        Err(format!("Can't lock the app's lock file: {err}"))
    }
}

/// With the lock held: any old socket is stale (its instance is gone), so replace it.
fn listen(lock: File, socket: PathBuf) -> Result<Role, String> {
    match fs::remove_file(&socket) {
        Ok(()) => {}
        Err(e) if e.kind() == ErrorKind::NotFound => {}
        Err(e) => return Err(format!("Can't remove the old {}: {e}", socket.display())),
    }
    let listener = UnixListener::bind(&socket).map_err(|e| format!("Can't listen on {}: {e}", socket.display()))?;
    fs::set_permissions(&socket, fs::Permissions::from_mode(0o600))
        .map_err(|e| format!("Can't protect {}: {e}", socket.display()))?;
    Ok(Role::First { lock, listener, socket })
}

/// The lock file: never through a link, a regular file of this user that others can't write to.
fn open_lock(path: &Path) -> Result<File, String> {
    let file = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .mode(0o600)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)
        .map_err(|e| format!("Can't open {}: {e}", path.display()))?;
    let meta = file
        .metadata()
        .map_err(|e| format!("Can't check {}: {e}", path.display()))?;
    if !meta.is_file() || meta.uid() != my_uid() || meta.mode() & 0o022 != 0 {
        return Err(format!(
            "{} must be a regular file of yours that others can't write to.",
            path.display()
        ));
    }
    Ok(file)
}

/// One attempt: send the message to the first instance and wait for its "ok".
fn hand_over(socket: &Path, message: &str) -> Result<(), String> {
    let mut stream = UnixStream::connect(socket).map_err(|e| format!("no answer on {}: {e}", socket.display()))?;
    if peer_uid(&stream) != Some(my_uid()) {
        return Err(format!("{} belongs to another user", socket.display()));
    }
    let _ = stream.set_write_timeout(Some(IO_TIMEOUT));
    stream
        .write_all(message.as_bytes())
        .and_then(|()| stream.shutdown(Shutdown::Write))
        .map_err(|e| format!("couldn't send: {e}"))?;
    let _ = stream.set_read_timeout(Some(IO_TIMEOUT));
    let mut answer = Vec::new();
    let _ = (&stream).take(ACK.len() as u64).read_to_end(&mut answer);
    if answer == ACK {
        Ok(())
    } else {
        Err("it is quitting or busy".to_string())
    }
}

/// The first instance's side: call `close` when the app starts to quit.
pub struct Listening {
    closing: Arc<AtomicBool>,
    socket: PathBuf,
}

impl Listening {
    /// Stops taking messages: later launches can't connect any more, and one already waiting gets
    /// no "ok", so it tries again (and takes the lock once this process has gone).
    pub fn close(&self) {
        self.closing.store(true, Ordering::SeqCst);
        let _ = fs::remove_file(&self.socket);
    }
}

/// Reads each later launch's message (from this user only, bounded in size and time), hands it to
/// `on_message`, then answers "ok". Nothing is taken once `close` has been called.
pub fn serve(listener: UnixListener, socket: PathBuf, on_message: impl Fn(String) + Send + 'static) -> Listening {
    let closing = Arc::new(AtomicBool::new(false));
    let flag = closing.clone();
    thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            if flag.load(Ordering::SeqCst) {
                break;
            }
            let Some(message) = receive(&stream) else { continue };
            if flag.load(Ordering::SeqCst) {
                break;
            }
            on_message(message);
            let _ = stream.set_write_timeout(Some(IO_TIMEOUT));
            let _ = (&stream).write_all(ACK);
        }
    });
    Listening { closing, socket }
}

fn receive(stream: &UnixStream) -> Option<String> {
    if peer_uid(stream) != Some(my_uid()) {
        return None;
    }
    let deadline = Instant::now() + IO_TIMEOUT;
    let mut bytes = Vec::new();
    let mut chunk = [0u8; 1024];
    loop {
        let left = deadline
            .checked_duration_since(Instant::now())
            .filter(|d| !d.is_zero())?;
        let _ = stream.set_read_timeout(Some(left));
        match (&*stream).read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => bytes.extend_from_slice(&chunk[..n]),
            Err(_) => return None,
        }
        if bytes.len() > MAX_MESSAGE {
            return None;
        }
    }
    String::from_utf8(bytes).ok()
}

fn my_uid() -> libc::uid_t {
    // SAFETY: getuid(2) has no preconditions and can't fail.
    unsafe { libc::getuid() }
}

fn peer_uid(stream: &UnixStream) -> Option<libc::uid_t> {
    let mut uid: libc::uid_t = 0;
    let mut gid: libc::gid_t = 0;
    // SAFETY: getpeereid(3) on a connected socket this function borrows, writing into two locals.
    let ok = unsafe { libc::getpeereid(stream.as_raw_fd(), &mut uid, &mut gid) } == 0;
    ok.then_some(uid)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    const SHORT: Duration = Duration::from_millis(300);

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("scorcio-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    fn first(dir: &Path) -> (File, UnixListener, PathBuf) {
        match acquire(dir, "", SHORT) {
            Ok(Role::First { lock, listener, socket }) => (lock, listener, socket),
            _ => panic!("the first launch must be the first instance"),
        }
    }

    #[test]
    fn a_second_launch_hands_its_message_to_the_first() {
        let dir = temp_dir("instance");
        let (lock, listener, socket) = first(&dir);
        assert_eq!(fs::metadata(&socket).unwrap().mode() & 0o777, 0o600);
        let (tx, rx) = mpsc::channel();
        let _listening = serve(listener, socket, move |message| tx.send(message).unwrap());

        let page = "http://127.0.0.1:4310/projects/p?task=t";
        assert!(matches!(acquire(&dir, page, SHORT), Ok(Role::Forwarded)));
        assert_eq!(rx.recv_timeout(Duration::from_secs(2)).unwrap(), page);

        // Once the first instance ends (its lock closes), the next launch is first again and
        // replaces the stale socket.
        drop(lock);
        assert!(matches!(acquire(&dir, "", SHORT), Ok(Role::First { .. })));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_quitting_instance_takes_nothing_and_the_next_launch_waits_for_its_lock() {
        let dir = temp_dir("instance-quit");
        let (lock, listener, socket) = first(&dir);
        let (tx, rx) = mpsc::channel();
        let listening = serve(listener, socket, move |message| tx.send(message).unwrap());
        listening.close();

        // Still holding the lock, quitting: the launch can't hand over and doesn't take over.
        assert!(matches!(acquire(&dir, "x", SHORT), Err(AcquireError::Handoff(_))));
        assert!(rx.recv_timeout(Duration::from_millis(100)).is_err());

        // The old instance goes away while the launch waits: the launch becomes the first instance.
        let releaser = thread::spawn(move || {
            thread::sleep(Duration::from_millis(200));
            drop(lock);
        });
        assert!(matches!(
            acquire(&dir, "x", Duration::from_secs(2)),
            Ok(Role::First { .. })
        ));
        releaser.join().unwrap();
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn an_oversized_message_is_refused_before_sending() {
        let dir = temp_dir("instance-big");
        let (_lock, listener, socket) = first(&dir);
        let (tx, rx) = mpsc::channel();
        let _listening = serve(listener, socket, move |message| tx.send(message).unwrap());
        let big = "x".repeat(MAX_MESSAGE + 10);
        assert!(matches!(acquire(&dir, &big, SHORT), Err(AcquireError::Handoff(_))));
        assert!(rx.recv_timeout(Duration::from_millis(200)).is_err());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_folder_others_can_write_to_is_refused() {
        let dir = temp_dir("instance-open");
        fs::create_dir_all(&dir).unwrap();
        fs::set_permissions(&dir, fs::Permissions::from_mode(0o777)).unwrap();
        assert!(matches!(acquire(&dir, "", SHORT), Err(AcquireError::Setup(_))));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_socket_path_too_long_for_macos_is_refused() {
        let dir = temp_dir(&"d".repeat(120));
        assert!(matches!(acquire(&dir, "", SHORT), Err(AcquireError::Setup(_))));
        let _ = fs::remove_dir_all(&dir);
    }
}
