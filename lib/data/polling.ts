// Live updates, browser side: when to check the data source again. The server keeps the Notion side
// cheap (lib/notion/live-workspace.ts); this decides how often a tab asks.

/** Time between two checks while the window is visible: a change in Notion shows within about 20 s. */
export const POLL_MS = 20_000

/** After failed checks the wait doubles (40 s, 80 s…) up to this, so a Notion outage or rate limit isn't hammered. */
export const MAX_BACKOFF_MS = 120_000

/** Focus or a tab coming back checks at once, unless the last check started less than this ago. */
export const WAKE_GAP_MS = 5_000

/**
 * Time between two polls of an open task's comments. Comments don't change Last edited, so the
 * workspace checks can't see them; one request per open window.
 */
export const COMMENTS_POLL_MS = 30_000

/**
 * Last edited is rounded down to the minute, and this machine's clock can differ from Notion's by up to
 * about a minute (as SINCE_OVERLAP_MS in lib/notion/live-workspace.ts): a body read that started less
 * than this after its Last edited may have missed a later edit in the same minute, so it is read once
 * more after that.
 */
export const LAST_EDITED_SLACK_MS = 2 * 60_000

/** The wait before trying again after `failures` failed checks in a row: 40 s, 80 s, then 2 min. */
export const backoffMs = (failures: number, intervalMs = POLL_MS, maxBackoffMs = MAX_BACKOFF_MS) =>
  Math.min(intervalMs * 2 ** failures, maxBackoffMs)

export interface PollingOptions {
  intervalMs?: number
  maxBackoffMs?: number
  wakeGapMs?: number
  now?: () => number
  /**
   * false: the first check waits for the interval (or a wake) instead of running at once, for data
   * that was just loaded another way (e.g. a task's comments, which come with its first load).
   */
  immediate?: boolean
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
  {
    intervalMs = POLL_MS,
    maxBackoffMs = MAX_BACKOFF_MS,
    wakeGapMs = WAKE_GAP_MS,
    now = Date.now,
    immediate = true,
  }: PollingOptions = {},
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let controller: AbortController | undefined
  let failures = 0
  // Not immediate: counts as a check that just ran, so a wake within wakeGapMs doesn't check again.
  let lastStart = immediate ? -Infinity : now()
  let running = false
  let stopped = false
  const hidden = () => document.visibilityState === "hidden"

  const schedule = () => {
    clearTimeout(timer)
    timer = undefined
    if (stopped || hidden()) return // a wake resumes it
    timer = setTimeout(() => void run(false), backoffMs(failures, intervalMs, maxBackoffMs))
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
  if (immediate) void run(true)
  else schedule()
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
