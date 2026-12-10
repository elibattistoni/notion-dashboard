"use client"

// Tabs inside the app (rules in lib/tabs.ts): TabsProvider keeps the open tabs in step with the
// window's location and handles the tab shortcuts (lib/shortcuts.ts); TabBar shows them above the page.
// Several projects stay open in one window and one data connection, so tabs cost no Notion requests.

import Link from "next/link"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"
import { HOME, PROJECT_DOCS, PROJECT_GRAPH } from "@/lib/routes"
import { formatBinding, isMac, pageShortcutFor, shortcut, type ShortcutId } from "@/lib/shortcuts"
import { entryTab, locationHref, pushEntry, tagEntry } from "@/lib/tab-history"
import {
  activateTab,
  activeTab,
  appHref,
  closeTab,
  createTabsStore,
  openTab,
  stepTab,
  tabNumber,
  type Tab,
  type TabsState,
  type TabsStore,
} from "@/lib/tabs"
import { useData } from "./DataProvider"
import { forgetOpenedWindows } from "./TaskLink"

type TabsApi = {
  state: TabsState
  /** Opens `href` (a page of the app) in a new tab and shows it. */
  open(href: string): void
  activate(id: string): void
  close(id: string): void
}

const TabsContext = createContext<TabsApi | null>(null)

export function useTabs(): TabsApi {
  const api = useContext(TabsContext)
  if (!api) throw new Error("useTabs needs a TabsProvider")
  return api
}

const TAB_SHORTCUTS: Partial<Record<ShortcutId, (s: TabsState) => TabsState>> = {
  "next-tab": s => stepTab(s, 1),
  "previous-tab": s => stepTab(s, -1),
  "last-tab": s => tabNumber(s, Infinity),
  "close-tab": s => closeTab(s, s.activeId),
  ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8].map(n => [`tab-${n}`, (s: TabsState) => tabNumber(s, n)] as const)),
}

/** Held down, these repeat (like in a browser); closing doesn't, so a held ⌘W can't close every tab. */
const REPEATABLE = new Set<ShortcutId>(["next-tab", "previous-tab"])

export function TabsProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter()
  const pathname = usePathname()
  const search = useSearchParams().toString()
  // The dashboard layout holds only the app's pages, so this is null only for unknown paths.
  const href = appHref(search ? `${pathname}?${search}` : pathname) ?? HOME
  const [store] = useState<TabsStore>(() => createTabsStore(href))
  const state = useSyncExternalStore(store.subscribe, store.get, store.get)
  // The page the router shows and the tabs have followed. The active tab can be ahead of it while
  // the router loads the tab's page: tab actions and Back compare with this one.
  const shown = useRef(href)

  // After hydration: restore the saved tabs once, then follow every page the router shows, on the
  // history entry the window is on (lib/tab-history.ts), and mark that entry as the active tab's.
  // The router has written its entry by now: it does so before effects run. When the address bar is
  // on another page already (Back or Forward came between the render and this effect), that entry
  // isn't this page's: the router renders its page next, and this runs again then.
  useEffect(() => {
    const at = locationHref()
    if (at !== null && at !== href) return
    shown.current = href
    const target = store.sync(href, entryTab())
    if (target) router.replace(target)
    else tagEntry(store.get().activeId)
  }, [store, href, router])

  // Back or Forward to an entry of the page shown (two tabs on it, or a load that Back cancelled)
  // doesn't change the page, so the effect above doesn't run: the entry still says which tab to show.
  useEffect(() => {
    function onPopState() {
      const at = locationHref()
      const tab = entryTab()
      if (at && tab && at === shown.current) store.sync(at, tab)
    }
    window.addEventListener("popstate", onPopState)
    return () => window.removeEventListener("popstate", onPopState)
  }, [store])

  const change = useCallback(
    (fn: (s: TabsState) => TabsState) => {
      const old = activeTab(store.get())
      store.apply(fn)
      const now = activeTab(store.get())
      // Nothing to show (the active tab clicked again, another tab closed): the history entry stays
      // the one shown, until the router writes the next (see the effect above).
      if (now.id === old.id && now.href === old.href) return
      // Another page, or the page shown while another one was loading for the tab before: the
      // router moves there, which also cancels that load.
      if (now.href !== shown.current || old.href !== shown.current) router.push(now.href)
      if (now.id === old.id) return
      // Windows opened by links in the tab before don't stack on this tab's (see useCloseWindow).
      forgetOpenedWindows()
      // Another tab on the page shown: an entry of its own, so Back returns to the tab before. (The
      // router's own move above, to the URL it is on, replaces that entry's state; its key stays.)
      if (now.href === shown.current) pushEntry(now.id)
    },
    [store, router],
  )

  const api = useMemo<TabsApi>(
    () => ({
      state,
      open: to => {
        const target = appHref(to)
        if (target) change(s => openTab(s, target))
      },
      activate: id => change(s => activateTab(s, id)),
      close: id => change(s => closeTab(s, id)),
    }),
    [change, state],
  )

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.defaultPrevented) return
      const id = pageShortcutFor(e)
      const run = id && TAB_SHORTCUTS[id]
      if (!id || !run) return
      e.preventDefault()
      if (e.repeat && !REPEATABLE.has(id)) return
      change(run)
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [change])

  return <TabsContext.Provider value={api}>{children}</TabsContext.Provider>
}

/**
 * Props for a link that opens `href` in a new tab on ⌘-click (Ctrl-click elsewhere), Shift-click or a
 * middle-click: never in a browser tab or window, which in the desktop app would be the default browser.
 */
export function newTabHandlers(href: string, open: (href: string) => void) {
  return {
    onClick(e: React.MouseEvent) {
      if (!e.shiftKey && !(isMac() ? e.metaKey : e.ctrlKey)) return
      e.preventDefault()
      open(href)
    },
    onAuxClick(e: React.MouseEvent) {
      if (e.button !== 1) return
      e.preventDefault()
      open(href)
    },
  }
}

const VIEW_NAMES: Record<string, string> = { [PROJECT_GRAPH]: "Graph", [PROJECT_DOCS]: "Docs" }

/** A tab's name: the project's (with the view when it isn't List), or "Dashboard". */
function useTabName(): (tab: Tab) => { name: string; detail: string | null } {
  const { workspace, status } = useData()
  return (tab: Tab) => {
    const url = new URL(tab.href, "http://scorcio.invalid")
    if (url.pathname === HOME) return { name: "Dashboard", detail: null }
    const id = url.searchParams.get("id")
    const project = workspace.projects.find(p => p.id === id)
    const name = project?.name ?? (status === "loading" ? "Project" : "Unknown project")
    return { name, detail: VIEW_NAMES[url.pathname] ?? null }
  }
}

const noSubscription = () => () => {}

/** The tooltip's shortcut for tab number `n` (1-based) of `count`: ⌘1…⌘8, and ⌘9 for the last. */
function tabShortcut(n: number, count: number, mac: boolean): string | null {
  const id: ShortcutId | null = n === count ? "last-tab" : n <= 8 ? (`tab-${n}` as ShortcutId) : null
  return id && formatBinding(shortcut(id).keys[0], mac)
}

/** Whether the tabs have a close button: not the only tab, on the Dashboard already. */
const closable = (s: TabsState) => !(s.tabs.length === 1 && s.tabs[0].href === HOME)

export function TabBar() {
  const { state, activate, close } = useTabs()
  const nameOf = useTabName()
  const mac = useSyncExternalStore(noSubscription, isMac, () => false)
  const closeKeys = formatBinding(shortcut("close-tab").keys[0], mac)

  // Closing the tab (or the button) that has focus removes it, and focus would fall back to the start
  // of the page: it goes to the tab shown instead. Only when focus was in the bar when it went (not
  // when the click or ⌘W came from elsewhere): a blur to another element, or to the page with the
  // element still there, leaves the bar; an element removed while focused doesn't.
  const navRef = useRef<HTMLElement>(null)
  const focusInBar = useRef(false)
  const shown = useRef({ count: state.tabs.length, closable: closable(state) })
  useLayoutEffect(() => {
    const before = shown.current
    shown.current = { count: state.tabs.length, closable: closable(state) }
    const removed = state.tabs.length < before.count || (before.closable && !shown.current.closable)
    const lost = !document.activeElement || document.activeElement === document.body
    if (removed && lost && focusInBar.current) {
      navRef.current?.querySelector<HTMLElement>('a[aria-current="page"]')?.focus()
    }
  }, [state])

  return (
    <nav
      ref={navRef}
      aria-label="Open tabs"
      className="min-w-0 flex-1"
      onFocus={() => {
        focusInBar.current = true
      }}
      onBlur={e => {
        if (e.relatedTarget) {
          focusInBar.current = navRef.current?.contains(e.relatedTarget) ?? false
          return
        }
        const left = e.target
        queueMicrotask(() => {
          if (left.isConnected) focusInBar.current = false
        })
      }}
    >
      <ul className="flex gap-1 overflow-x-auto pb-1">
        {state.tabs.map((tab, i) => {
          const active = tab.id === state.activeId
          const { name, detail } = nameOf(tab)
          const keys = tabShortcut(i + 1, state.tabs.length, mac)
          const full = detail ? `${name} · ${detail}` : name
          return (
            <li
              key={tab.id}
              className={`group flex max-w-56 min-w-0 shrink-0 items-center rounded-md text-sm ${
                active
                  ? "bg-selected font-medium text-neutral-900 dark:text-neutral-50"
                  : "text-neutral-600 hover:bg-hover dark:text-neutral-400"
              }`}
            >
              <Link
                href={tab.href}
                onClick={e => {
                  // A tab is switched to, not navigated: the store decides which page to show. Also
                  // with ⌘ or Shift, which would open the page in a browser tab or window.
                  e.preventDefault()
                  activate(tab.id)
                }}
                onAuxClick={e => {
                  // Middle-click closes, as in a browser (and never opens a browser tab of the app).
                  if (e.button !== 1) return
                  e.preventDefault()
                  close(tab.id)
                }}
                aria-current={active ? "page" : undefined}
                title={keys ? `${full} (${keys})` : full}
                // Without a close button the right side gets the same padding as the left.
                className={`min-w-0 truncate rounded-md py-1 pl-2.5 outline-none select-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                  closable(state) ? "pr-1" : "pr-2.5"
                }`}
              >
                {name}
                {detail && <span className="font-normal text-muted"> · {detail}</span>}
              </Link>
              {/* The only tab, on the Dashboard already: closing it would change nothing. */}
              {closable(state) && (
                <button
                  type="button"
                  onClick={() => close(tab.id)}
                  aria-label={`Close ${full}`}
                  title={active ? `Close tab (${closeKeys})` : "Close tab"}
                  className={`mr-1 shrink-0 rounded p-0.5 text-muted outline-none hover:bg-hover hover:text-neutral-900 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-blue-500 dark:hover:text-neutral-50 ${
                    active ? "" : "opacity-0 group-hover:opacity-100"
                  }`}
                >
                  <svg
                    aria-hidden
                    viewBox="0 0 16 16"
                    className="size-3.5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                  >
                    <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" strokeLinecap="round" />
                  </svg>
                </button>
              )}
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
