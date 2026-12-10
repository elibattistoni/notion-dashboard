// Which app tab (lib/tabs.ts) each entry of the window's history belongs to. The window has one
// history for all its tabs, so every entry carries the id of the tab that was active on it: in
// history.state, next to Next.js's own fields (it starts each new entry with a fresh state and keeps
// ours when Back or Forward lands on one), and in the Navigation API's state, which is the only one
// readable for an entry other than the current one (closing a task window looks at the one before).
//
// Back or Forward then switches to the tab the entry belongs to, read from the entry itself, whenever
// the router shows it: there is no guessing from the timing of the popstate event.

import { BASE_PATH } from "./routes"
import { appHref } from "./tabs"

const KEY = "scorcioTab"

function tabIn(state: unknown): string | undefined {
  const value = typeof state === "object" && state !== null ? (state as Record<string, unknown>)[KEY] : undefined
  return typeof value === "string" ? value : undefined
}

/** The tab the current history entry belongs to; undefined for a new entry, not tagged yet. */
export function entryTab(): string | undefined {
  return typeof window === "undefined" ? undefined : tabIn(window.history.state)
}

/** The tab the history entry before the current one belongs to, where the Navigation API can tell. */
export function previousEntryTab(): string | undefined {
  const nav = typeof window === "undefined" ? undefined : window.navigation
  const current = nav?.currentEntry
  if (!nav || !current || current.index < 1) return undefined
  return tabIn(nav.entries()[current.index - 1]?.getState?.())
}

/** Marks the current history entry as tab `id`'s. */
export function tagEntry(id: string): void {
  if (typeof window === "undefined" || entryTab() === id) return
  // No URL: the entry keeps its own. history.state keeps Next.js's fields (__NA and its tree).
  window.history.replaceState({ ...window.history.state, [KEY]: id }, "")
  const nav = window.navigation
  try {
    const own = nav?.currentEntry?.getState?.()
    nav?.updateCurrentEntry?.({ state: { ...(typeof own === "object" ? own : {}), [KEY]: id } })
  } catch {
    // The Navigation API refuses while the document isn't fully active: history.state still has it.
  }
}

/** The page the window's address bar is on, as a tab keeps it (see appHref); null for anything else. */
export function locationHref(): string | null {
  if (typeof window === "undefined") return null
  const { pathname, search } = window.location
  const path = BASE_PATH && pathname.startsWith(BASE_PATH) ? pathname.slice(BASE_PATH.length) || "/" : pathname
  return appHref(path + search)
}
