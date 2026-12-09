// Loaded with `node --require` in front of `next start` by the Scorcio desktop app
// (src-tauri/src/server.rs). The app holds this process's stdin open as a pipe; when the app ends
// in any way (quit, crash, force quit), the pipe closes and the server stops itself, so a server
// the app started never outlives it.
"use strict"

const stop = () => process.kill(process.pid, "SIGTERM")
process.stdin.on("end", stop)
process.stdin.on("error", stop)
process.stdin.resume()
