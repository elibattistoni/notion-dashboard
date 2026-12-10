// Live updates, browser side: when to check the data source again. The server keeps the Notion side
// cheap (lib/notion/live-workspace.ts); this decides when a tab asks. There is no timer: a tab checks
// when it loads, when its window gets focus or the tab comes back, and on ⌘R (which reloads the page),
// so a window left in the background or idle sends nothing (decided on 9 Dec 2026, README "Live updates").

/**
 * Focus or a tab coming back checks at once, unless the last check started less than this ago:
 * switching windows back and forth costs one check.
 */
export const CHECK_GAP_MS = 30_000

/**
 * Last edited is rounded down to the minute, and this machine's clock can differ from Notion's by up to
 * about a minute (as SINCE_OVERLAP_MS in lib/notion/live-workspace.ts): a body read that started less
 * than this after its Last edited may have missed a later edit in the same minute, so it is read once
 * more at the first check after that.
 */
export const LAST_EDITED_SLACK_MS = 2 * 60_000

export interface CheckOptions {
  gapMs?: number
  now?: () => number
  /**
   * false: no check at the start, for data that was just loaded another way (e.g. a task's comments,
   * which come with its first load). The start then counts as a check for the gap.
   */
  immediate?: boolean
}

/**
 * Runs `check` now, then each time the window gets focus or the page becomes visible again, at most
 * once every `gapMs` and one check at a time. A wake within the gap is dropped, not delayed: nothing is
 * ever scheduled. A check that throws is tried again only at a later wake (or a reload), so a Notion
 * outage costs one check per return to the window. Returns a stop function, which also aborts the
 * check in flight.
 */
export function checkOnWake(
  check: (signal: AbortSignal) => Promise<unknown>,
  { gapMs = CHECK_GAP_MS, now = Date.now, immediate = true }: CheckOptions = {},
): () => void {
  let controller: AbortController | undefined
  let lastStart = immediate ? -Infinity : now()
  let running = false
  let stopped = false

  async function run() {
    running = true
    lastStart = now()
    controller = new AbortController()
    try {
      await check(controller.signal)
    } catch {
      // The caller shows the error; the next wake tries again.
    } finally {
      running = false
    }
  }

  const wake = () => {
    if (stopped || running || document.visibilityState === "hidden") return
    const elapsed = now() - lastStart
    // A clock set back (elapsed < 0) counts as long enough: otherwise no wake would check until the
    // clock caught up again. Date.now() keeps counting while the Mac sleeps, unlike performance.now().
    if (elapsed >= gapMs || elapsed < 0) void run()
  }

  // The first load runs even in a background tab: the page needs its data.
  if (immediate) void run()
  window.addEventListener("focus", wake)
  document.addEventListener("visibilitychange", wake)
  return () => {
    stopped = true
    controller?.abort()
    window.removeEventListener("focus", wake)
    document.removeEventListener("visibilitychange", wake)
  }
}
