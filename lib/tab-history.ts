// Which app tab (lib/tabs.ts) each entry of the window's history belongs to. The window has one
// history for all its tabs, so every entry is marked with the id of the tab that was active on it.
//
// Where the Navigation API exists (Chrome, Safari 26.2+, the desktop app), the mark is kept by the
// entry's key, in sessionStorage (ENTRY_TABS_KEY): the key stays the same when the entry's state is
// replaced, which Next.js does on every Back and Forward, on a link to the page already shown and on a
// refresh (each of those also clears the Navigation API's own entry state, so that can't hold it), and
// the map is readable for any entry, also the one before (closing a task window looks at it).
// Everywhere, the mark is also in history.state, next to Next.js's own fields: the only place left
// without the Navigation API, where a refresh or a link to the same page loses it.
//
// Back or Forward then switches to the tab the entry belongs to, read from the entry itself, whenever
// the router shows it: there is no guessing from the timing of the popstate event.

import { BASE_PATH } from "./routes"
import { appHref } from "./tabs"

/** history.state's field. */
const KEY = "scorcioTab"
/** sessionStorage: { [Navigation API entry key]: tab id }, for the entries of this window only. */
export const ENTRY_TABS_KEY = "tab-entries"

const navigationApi = () => (typeof window === "undefined" ? undefined : window.navigation)

function tabIn(state: unknown): string | undefined {
  const value = typeof state === "object" && state !== null ? (state as Record<string, unknown>)[KEY] : undefined
  return typeof value === "string" ? value : undefined
}

function readEntryTabs(): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(window.sessionStorage.getItem(ENTRY_TABS_KEY) ?? "{}")
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {}
  } catch {
    return {}
  }
}

function ownerOf(entry: NavigationHistoryEntry | null | undefined): string | undefined {
  const value = entry ? readEntryTabs()[entry.key] : undefined
  return typeof value === "string" ? value : undefined
}

/** The tab the current history entry belongs to; undefined for a new entry, not marked yet. */
export function entryTab(): string | undefined {
  if (typeof window === "undefined") return undefined
  return ownerOf(navigationApi()?.currentEntry) ?? tabIn(window.history.state)
}

/**
 * The tab the history entry before the current one belongs to; undefined when it isn't known (no
 * Navigation API, or an entry from before the tabs).
 */
export function previousEntryTab(): string | undefined {
  const nav = navigationApi()
  const current = nav?.currentEntry
  if (!nav || !current || current.index < 1) return undefined
  return ownerOf(nav.entries()[current.index - 1])
}

/** Marks the current history entry as tab `id`'s. */
export function tagEntry(id: string): void {
  if (typeof window === "undefined") return
  const nav = navigationApi()
  const current = nav?.currentEntry
  if (nav && current && ownerOf(current) !== id) {
    // Only the window's current entries: the map stays as small as its history.
    const live = new Set(nav.entries().map(e => e.key))
    const kept = Object.entries(readEntryTabs()).filter(([key]) => live.has(key))
    try {
      window.sessionStorage.setItem(ENTRY_TABS_KEY, JSON.stringify(Object.fromEntries([...kept, [current.key, id]])))
    } catch {
      // Blocked site data: history.state below still has it.
    }
  }
  // No URL: the entry keeps its own. history.state keeps Next.js's fields (__NA and its tree).
  if (tabIn(window.history.state) !== id) window.history.replaceState({ ...window.history.state, [KEY]: id }, "")
}

/**
 * A new history entry on the page shown, for tab `id`: a switch to another tab on the same page, so
 * Back returns to the tab before. Through the History API: Next.js's router skips a push to the URL
 * it is on. Its fields in the state make its own wrapper pass the call through unchanged.
 */
export function pushEntry(id: string): void {
  if (typeof window === "undefined") return
  window.history.pushState({ ...window.history.state, [KEY]: id }, "")
  tagEntry(id)
}

/** The page the window's address bar is on, as a tab keeps it (see appHref); null for anything else. */
export function locationHref(): string | null {
  if (typeof window === "undefined") return null
  const { pathname, search } = window.location
  const path = BASE_PATH && pathname.startsWith(BASE_PATH) ? pathname.slice(BASE_PATH.length) || "/" : pathname
  return appHref(path + search)
}
