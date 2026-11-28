// "Today" for the due and overdue labels. It has to move to the new day while a page stays open,
// not stay on the day the page was loaded (useToday in components/dashboard/DataProvider.tsx).

import { toISODate } from "./tasks"

/** Milliseconds until one second after the next local midnight (the second absorbs timer jitter). */
export function msUntilNextDay(now: Date): number {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
  return next.getTime() - now.getTime() + 1000
}

/**
 * Calls onChange at every local midnight and whenever the window gets focus or becomes visible again
 * (timers don't run while a laptop sleeps). The caller compares the day itself.
 */
export function subscribeToDayChanges(onChange: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  const schedule = () => {
    timer = setTimeout(() => {
      onChange()
      schedule()
    }, msUntilNextDay(new Date()))
  }
  schedule()
  window.addEventListener("focus", onChange)
  document.addEventListener("visibilitychange", onChange)
  return () => {
    clearTimeout(timer)
    window.removeEventListener("focus", onChange)
    document.removeEventListener("visibilitychange", onChange)
  }
}

export const currentDay = () => toISODate(new Date())
