// Tabs inside the app: several pages open in one window, one of them shown. A tab is just a page of
// the app (its URL: project, view, open task or doc window); the address bar shows the active tab's.
// All tabs share the one data connection (DataProvider), so more tabs cost no Notion requests.
//
// This module holds the rules, without React: the store below is driven by components/dashboard/Tabs.tsx,
// which does the navigation. The open tabs are kept in localStorage (TABS_STORAGE_KEY) between launches.

import { DOC_PARAM, HOME, PROJECT_DOCS, PROJECT_GRAPH, PROJECT_LIST, TASK_PARAM } from "./routes"

export type Tab = { id: string; href: string }
export type TabsState = { tabs: readonly Tab[]; activeId: string }

export const TABS_STORAGE_KEY = "open-tabs"

/** More saved tabs than this are dropped on load (a hand-edited or broken value). */
export const MAX_SAVED_TABS = 50

const PAGES = new Set([HOME, PROJECT_LIST, PROJECT_GRAPH, PROJECT_DOCS])
/** The query parameters a page of the app reads, in the order a tab's href keeps them. */
const PARAMS = ["id", TASK_PARAM, DOC_PARAM] as const
const PARSE_BASE = "http://scorcio.invalid"

/**
 * A page of this app as a tab keeps it: path without a trailing slash (the demo export adds one) and
 * only the parameters the app reads, in a fixed order, so two spellings of one page compare equal.
 * Null for anything else (another site, a `javascript:` URL, an unknown path): saved hrefs come from
 * localStorage and go to the router, which must only ever get our own pages.
 */
export function appHref(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) return null
  let url: URL
  try {
    url = new URL(raw, PARSE_BASE)
  } catch {
    return null
  }
  if (url.origin !== PARSE_BASE) return null
  const path = url.pathname.length > 1 ? url.pathname.replace(/\/$/, "") : url.pathname
  if (!PAGES.has(path)) return null
  const params = new URLSearchParams()
  for (const name of PARAMS) {
    const value = url.searchParams.get(name)
    if (value) params.set(name, value)
  }
  const query = params.toString()
  return query ? `${path}?${query}` : path
}

/** The page under a tab's task or doc window: the same href without ?task and ?doc. */
function pageOf(href: string): string {
  const url = new URL(href, PARSE_BASE)
  url.searchParams.delete(TASK_PARAM)
  url.searchParams.delete(DOC_PARAM)
  return url.pathname + url.search
}

let lastId = 0
const newTab = (href: string): Tab => ({ id: `tab-${++lastId}`, href })

function single(href: string): TabsState {
  const tab = newTab(href)
  return { tabs: [tab], activeId: tab.id }
}

function activeIndex(state: TabsState): number {
  return Math.max(
    0,
    state.tabs.findIndex(t => t.id === state.activeId),
  )
}

export function activeTab(state: TabsState): Tab {
  return state.tabs[activeIndex(state)]
}

function withActiveHref(state: TabsState, href: string): TabsState {
  return { ...state, tabs: state.tabs.map(t => (t.id === state.activeId ? { ...t, href } : t)) }
}

/** What localStorage keeps: the tabs' hrefs and which one is active. */
type Saved = { tabs: string[]; active: number }

export function serialize(state: TabsState): string {
  const saved: Saved = { tabs: state.tabs.map(t => t.href), active: activeIndex(state) }
  return JSON.stringify(saved)
}

/** The saved tabs, each checked with appHref; null when nothing usable is saved. */
export function parseSaved(value: string | null): { hrefs: string[]; active: number } | null {
  if (value === null) return null
  let data: unknown
  try {
    data = JSON.parse(value)
  } catch {
    return null
  }
  if (typeof data !== "object" || data === null || !Array.isArray((data as Saved).tabs)) return null
  const raw = (data as Saved).tabs.slice(0, MAX_SAVED_TABS)
  const active = (data as Saved).active
  const hrefs: string[] = []
  let activeAt = 0
  raw.forEach((value, i) => {
    const href = appHref(value)
    if (href === null) return
    if (i === active) activeAt = hrefs.length
    hrefs.push(href)
  })
  if (hrefs.length === 0) return null
  return { hrefs, active: activeAt }
}

/**
 * The tabs at launch (or reload), from the saved ones and the page the window opened on:
 * - the plain Dashboard (how the desktop app starts): the tab that was active last time, so the app
 *   reopens where it was; `navigateTo` is that tab's page when it isn't the Dashboard;
 * - a page one of the saved tabs shows (a reload): that tab;
 * - any other page (a link from outside, `scorcio --url`): a new tab after the saved ones.
 */
export function restore(
  saved: { hrefs: string[]; active: number } | null,
  href: string,
): { state: TabsState; navigateTo: string | null } {
  if (!saved) return { state: single(href), navigateTo: null }
  const tabs = saved.hrefs.map(newTab)
  const lastActive = tabs[saved.active] ?? tabs[0]
  if (href === HOME) {
    return { state: { tabs, activeId: lastActive.id }, navigateTo: lastActive.href === HOME ? null : lastActive.href }
  }
  const showing = lastActive.href === href ? lastActive : tabs.find(t => t.href === href)
  if (showing) return { state: { tabs, activeId: showing.id }, navigateTo: null }
  const added = newTab(href)
  return { state: { tabs: [...tabs, added], activeId: added.id }, navigateTo: null }
}

/**
 * The window moved to `href`. A link, or a tab's own Back to its window's page, moves the active tab.
 * Back or Forward to a page another tab shows (the page before a tab switch) switches to that tab
 * instead, so Back after a switch goes back to the tab you came from.
 */
export function followLocation(state: TabsState, href: string, fromHistory: boolean): TabsState {
  const active = activeTab(state)
  if (active.href === href) return state
  if (fromHistory && pageOf(active.href) !== pageOf(href)) {
    const other = state.tabs.find(t => t.href === href)
    if (other) return { ...state, activeId: other.id }
  }
  return withActiveHref(state, href)
}

/** A new tab on `href`, after the others, and active. */
export function openTab(state: TabsState, href: string): TabsState {
  const tab = newTab(href)
  return { tabs: [...state.tabs, tab], activeId: tab.id }
}

export function activateTab(state: TabsState, id: string): TabsState {
  return state.tabs.some(t => t.id === id) && id !== state.activeId ? { ...state, activeId: id } : state
}

/** The tab `delta` places from the active one, wrapping around at the ends. */
export function stepTab(state: TabsState, delta: number): TabsState {
  const n = state.tabs.length
  return activateTab(state, state.tabs[(((activeIndex(state) + delta) % n) + n) % n].id)
}

/** Tab number `n` (1-based); the last tab for Infinity. Unchanged when there is no such tab. */
export function tabNumber(state: TabsState, n: number): TabsState {
  const tab = n === Infinity ? state.tabs.at(-1) : state.tabs[n - 1]
  return tab ? activateTab(state, tab.id) : state
}

/**
 * Closes a tab. The active one hands over to the tab on its right (on its left when it was the last);
 * the only tab stays, and goes back to the Dashboard.
 */
export function closeTab(state: TabsState, id: string): TabsState {
  const i = state.tabs.findIndex(t => t.id === id)
  if (i < 0) return state
  if (state.tabs.length === 1) return state.tabs[0].href === HOME ? state : withActiveHref(state, HOME)
  const tabs = state.tabs.filter(t => t.id !== id)
  const activeId = id === state.activeId ? tabs[Math.min(i, tabs.length - 1)].id : state.activeId
  return { tabs, activeId }
}

/**
 * The tabs of one window: state changes go through here and are saved, and components subscribe
 * with useSyncExternalStore. Before `sync` runs for the first time (after hydration) it holds a
 * single tab on the page the window opened on, the same in the server render and the first
 * browser render.
 */
export type TabsStore = ReturnType<typeof createTabsStore>

export function createTabsStore(initialHref: string, storage: () => Storage | null = browserStorage) {
  let state = single(initialHref)
  let restored = false
  const listeners = new Set<() => void>()

  function set(next: TabsState) {
    if (next === state) return
    state = next
    try {
      storage()?.setItem(TABS_STORAGE_KEY, serialize(state))
    } catch {
      // Private mode or blocked site data: the tabs still work, they just aren't kept.
    }
    listeners.forEach(l => l())
  }

  return {
    get: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    /**
     * The window is on `href`. The first call restores the saved tabs and returns the page to show
     * instead, if any; later calls follow the location (see followLocation).
     */
    sync(href: string, fromHistory: boolean): string | null {
      if (restored) {
        set(followLocation(state, href, fromHistory))
        return null
      }
      restored = true
      let saved = null
      try {
        saved = parseSaved(storage()?.getItem(TABS_STORAGE_KEY) ?? null)
      } catch {
        saved = null
      }
      const { state: next, navigateTo } = restore(saved, href)
      set(next)
      return navigateTo
    },
    /**
     * Applies a change and returns the page the window must show for it, or null when the
     * window already shows it (the active tab's page before the change).
     */
    apply(change: (s: TabsState) => TabsState): string | null {
      const before = activeTab(state).href
      set(change(state))
      const after = activeTab(state).href
      return after === before ? null : after
    },
  }
}

function browserStorage(): Storage | null {
  return typeof window === "undefined" ? null : window.localStorage
}
