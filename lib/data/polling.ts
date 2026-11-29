// Live updates, browser side: when to check the data source again. The server keeps the Notion side
// cheap (lib/notion/live-workspace.ts); this decides how often a tab asks.

/** Time between two checks while the window is visible: a change in Notion shows within about 20 s. */
export const POLL_MS = 20_000

/** After failed checks the wait doubles (40 s, 80 s…) up to this, so a Notion outage or rate limit isn't hammered. */
export const MAX_BACKOFF_MS = 120_000

/** Focus or a tab coming back checks at once, unless the last check started less than this ago. */
export const WAKE_GAP_MS = 5_000

export interface PollingOptions {
  intervalMs?: number
  maxBackoffMs?: number
  wakeGapMs?: number
  now?: () => number
}

/**
 * Runs `check` now, then every `intervalMs` while the page is visible, one check at a time. A check
 * that throws counts as failed and doubles the wait (up to `maxBackoffMs`); one that resolves resets
 * it. While the page is hidden nothing runs; when it gets focus or becomes visible again, it checks
 * at once (timers don't run while a laptop sleeps). Returns a stop function, which also aborts the
 * check in flight.
 */
export function startPolling(
  check: (signal: AbortSignal) => Promise<unknown>,
  { intervalMs = POLL_MS, maxBackoffMs = MAX_BACKOFF_MS, wakeGapMs = WAKE_GAP_MS, now = Date.now }: PollingOptions = {},
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let controller: AbortController | undefined
  let failures = 0
  let lastStart = -Infinity
  let running = false
  let stopped = false
  const hidden = () => document.visibilityState === "hidden"

  const schedule = () => {
    clearTimeout(timer)
    timer = undefined
    if (stopped || hidden()) return // a wake resumes it
    timer = setTimeout(() => void run(false), Math.min(intervalMs * 2 ** failures, maxBackoffMs))
  }

  async function run(evenIfHidden: boolean) {
    timer = undefined
    if (stopped || running || (hidden() && !evenIfHidden)) return
    running = true
    lastStart = now()
    controller = new AbortController()
    try {
      await check(controller.signal)
      failures = 0
    } catch {
      failures++
    } finally {
      running = false
    }
    schedule()
  }

  const wake = () => {
    if (stopped || running || hidden()) return
    if (now() - lastStart >= wakeGapMs) {
      clearTimeout(timer)
      void run(false)
    } else if (timer === undefined) {
      schedule()
    }
  }

  // The first load runs even in a background tab: the page needs its data.
  void run(true)
  window.addEventListener("focus", wake)
  document.addEventListener("visibilitychange", wake)
  return () => {
    stopped = true
    clearTimeout(timer)
    controller?.abort()
    window.removeEventListener("focus", wake)
    document.removeEventListener("visibilitychange", wake)
  }
}
