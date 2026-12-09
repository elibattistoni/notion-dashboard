// The app's own page, shown while the server starts. The app puts an error message in the URL
// fragment (src-tauri/src/main.rs, show_status); it is shown as text, never as HTML.
"use strict"

function show() {
  const raw = location.hash.slice(1)
  let message = raw
  try {
    message = decodeURIComponent(raw)
  } catch {
    // not percent-encoded: show it as it is
  }
  document.getElementById("status").textContent = message || "Starting the dashboard…"
  document.getElementById("hint").hidden = !message
  document.body.classList.toggle("error", Boolean(message))
}

window.addEventListener("hashchange", show)
show()

// A start takes at most about 30 s (main.rs). Still here after that, the dashboard didn't load:
// put a message in the URL, which also lets ⌘R try again (main.rs, reload).
const GIVE_UP_MS = 40_000
setTimeout(() => {
  if (!location.hash) location.hash = encodeURIComponent("The dashboard didn't load.")
}, GIVE_UP_MS)
