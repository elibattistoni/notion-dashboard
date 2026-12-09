// Loaded with `node --require` in front of `next start` by the Scorcio desktop app
// (src-tauri/src/server.rs). The app holds this process's stdin open as a pipe; when the app ends
// in any way (quit, crash, force quit), the pipe closes and the server stops itself, so a server
// the app started never outlives it. Next.js finishes open requests on SIGTERM; if that takes more
// than 5 s (e.g. a request still waiting for the server to start), the process exits anyway.
"use strict"

const GRACE_MS = 5000
let stopping = false

function stop() {
  if (stopping) return
  stopping = true
  setTimeout(() => process.exit(143), GRACE_MS).unref()
  process.kill(process.pid, "SIGTERM")
}

process.stdin.on("end", stop)
process.stdin.on("error", stop)
process.stdin.resume()
