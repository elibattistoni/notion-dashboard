//! One instance of the app per user. The first launch holds a lock file for its whole life and
//! listens on a socket next to it; a later launch finds the lock taken, hands its requested page to
//! the first one through the socket, and exits.
//!
//! Both files live in a folder only this user can write to (~/Library/Application Support/scorcio,
//! checked like the log folder), and both ends check the other side's user ID, so no other account
//! can receive a launch's page or send one. The lock (flock) is released by the OS when the process
//! ends in any way, so a crash leaves no stale owner.

use std::fs::{self, File, OpenOptions};
use std::io::{ErrorKind, Read, Write};
use std::os::fd::AsRawFd;
use std::os::unix::fs::{MetadataExt, OpenOptionsExt, PermissionsExt};
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};
use std::thread;
use std::time::{Duration, Instant};

use crate::server::ensure_private_dir;

/// A message is one dashboard URL (or nothing): far below this.
const MAX_MESSAGE: u64 = 4 * 1024;
const IO_TIMEOUT: Duration = Duration::from_secs(1);
/// How long a later launch waits for the first one to start listening.
const CONNECT_WAIT: Duration = Duration::from_secs(3);

pub enum Role {
    /// This is the first instance: keep `lock` alive and serve `listener`.
    First {
        lock: File,
        listener: UnixListener,
        socket: PathBuf,
    },
    /// Another instance got the message: exit.
    Forwarded,
}

pub fn acquire(dir: &Path, message: &str) -> Result<Role, String> {
    ensure_private_dir(dir)?;
    let lock_path = dir.join("app.lock");
    let socket = dir.join("app.sock");
    let lock = open_lock(&lock_path)?;
    // SAFETY: flock(2) on a file descriptor this function owns.
    let locked = unsafe { libc::flock(lock.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } == 0;
    if locked {
        // No other instance is alive (it would hold the lock): an old socket is stale.
        match fs::remove_file(&socket) {
            Ok(()) => {}
            Err(e) if e.kind() == ErrorKind::NotFound => {}
            Err(e) => return Err(format!("Can't remove the old {}: {e}", socket.display())),
        }
        let listener = UnixListener::bind(&socket).map_err(|e| format!("Can't listen on {}: {e}", socket.display()))?;
        fs::set_permissions(&socket, fs::Permissions::from_mode(0o600))
            .map_err(|e| format!("Can't protect {}: {e}", socket.display()))?;
        return Ok(Role::First { lock, listener, socket });
    }
    let err = std::io::Error::last_os_error();
    if err.raw_os_error() != Some(libc::EWOULDBLOCK) {
        return Err(format!("Can't lock {}: {err}", lock_path.display()));
    }
    send(&socket, message)?;
    Ok(Role::Forwarded)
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

/// A later launch: waits for the first instance to listen (it may be starting at this moment),
/// checks that it belongs to this user, then sends the message.
fn send(socket: &Path, message: &str) -> Result<(), String> {
    let end = Instant::now() + CONNECT_WAIT;
    let mut stream = loop {
        match UnixStream::connect(socket) {
            Ok(stream) => break stream,
            Err(_) if Instant::now() < end => thread::sleep(Duration::from_millis(50)),
            Err(e) => {
                return Err(format!(
                    "Scorcio is running but doesn't answer on {}: {e}",
                    socket.display()
                ))
            }
        }
    };
    if peer_uid(&stream) != Some(my_uid()) {
        return Err(format!("{} belongs to another user.", socket.display()));
    }
    let _ = stream.set_write_timeout(Some(IO_TIMEOUT));
    stream
        .write_all(message.as_bytes())
        .map_err(|e| format!("Couldn't reach the open Scorcio window: {e}"))
}

/// The first instance: reads each later launch's message (bounded in size and time, from this
/// user only) and hands it to `on_message`.
pub fn serve(listener: UnixListener, on_message: impl Fn(String) + Send + 'static) {
    thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            if let Some(message) = receive(stream) {
                on_message(message);
            }
        }
    });
}

fn receive(stream: UnixStream) -> Option<String> {
    if peer_uid(&stream) != Some(my_uid()) {
        return None;
    }
    let _ = stream.set_read_timeout(Some(IO_TIMEOUT));
    let mut bytes = Vec::new();
    let deadline = Instant::now() + IO_TIMEOUT;
    let mut limited = stream.take(MAX_MESSAGE + 1);
    let mut chunk = [0u8; 1024];
    loop {
        if Instant::now() >= deadline {
            return None;
        }
        match limited.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => bytes.extend_from_slice(&chunk[..n]),
            Err(_) => return None,
        }
    }
    if bytes.len() as u64 > MAX_MESSAGE {
        return None;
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

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("scorcio-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn a_second_launch_hands_its_message_to_the_first() {
        let dir = temp_dir("instance");
        let Role::First { lock, listener, socket } = acquire(&dir, "").unwrap() else {
            panic!("the first launch must be the first instance")
        };
        assert_eq!(fs::metadata(&socket).unwrap().mode() & 0o777, 0o600);
        let (tx, rx) = mpsc::channel();
        serve(listener, move |message| tx.send(message).unwrap());

        let page = "http://127.0.0.1:4310/projects/p?task=t";
        assert!(matches!(acquire(&dir, page).unwrap(), Role::Forwarded));
        assert_eq!(rx.recv_timeout(Duration::from_secs(2)).unwrap(), page);

        // Once the first instance ends (its lock closes), the next launch is first again and
        // replaces the stale socket.
        drop(lock);
        assert!(matches!(acquire(&dir, "").unwrap(), Role::First { .. }));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn an_oversized_message_is_dropped() {
        let dir = temp_dir("instance-big");
        let Role::First {
            lock: _lock, listener, ..
        } = acquire(&dir, "").unwrap()
        else {
            panic!("first instance expected")
        };
        let (tx, rx) = mpsc::channel();
        serve(listener, move |message| tx.send(message).unwrap());
        let big = "x".repeat(MAX_MESSAGE as usize + 10);
        assert!(matches!(acquire(&dir, &big).unwrap(), Role::Forwarded));
        assert!(rx.recv_timeout(Duration::from_millis(500)).is_err());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_folder_others_can_write_to_is_refused() {
        let dir = temp_dir("instance-open");
        fs::create_dir_all(&dir).unwrap();
        fs::set_permissions(&dir, fs::Permissions::from_mode(0o777)).unwrap();
        assert!(acquire(&dir, "").is_err());
        fs::remove_dir_all(&dir).unwrap();
    }
}
