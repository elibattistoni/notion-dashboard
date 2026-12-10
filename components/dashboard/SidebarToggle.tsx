"use client"

// Hide or show the sidebar on wide screens: this button in the top bar, or ⌘\ (Ctrl+\ elsewhere) while
// Scorcio is in front. The choice is kept in localStorage; SIDEBAR_SCRIPT (lib/sidebar.ts) applies it
// before the first paint, so a reload doesn't flash the sidebar. On small screens the sidebar sits above
// the page and this button isn't shown.

import { useEffect, useSyncExternalStore } from "react"
import { SIDEBAR_ID } from "@/lib/dom"
import { SIDEBAR_COLLAPSED_ATTR as ATTR, SIDEBAR_COLLAPSED_KEY as KEY } from "@/lib/sidebar"

const EVENT = "sidebarcollapsedchange"
const TOGGLE_ID = "sidebar-toggle"

// localStorage when it works, this in-memory copy when it doesn't (private mode, blocked site data),
// as in ThemeToggle and SidebarResizer.
let memoryCollapsed = false
let storageWorks = true

function readCollapsed(): boolean {
  if (!storageWorks) return memoryCollapsed
  try {
    return localStorage.getItem(KEY) === "1"
  } catch {
    return memoryCollapsed
  }
}

/**
 * Every hide goes through here, whatever asked for it (button, shortcut, another tab): focus inside the
 * sidebar would be lost when it hides, so it moves to the toggle first.
 */
function applyCollapsed(collapsed: boolean) {
  if (collapsed && document.getElementById(SIDEBAR_ID)?.contains(document.activeElement)) {
    document.getElementById(TOGGLE_ID)?.focus()
  }
  document.documentElement.toggleAttribute(ATTR, collapsed)
}

function subscribe(onChange: () => void) {
  // The stored choice may have changed between the head script and now (another tab): apply it again.
  applyCollapsed(readCollapsed())
  // A choice made in another browser tab arrives as a "storage" event: apply it here too.
  const onStorage = (e: StorageEvent) => {
    if (e.key !== null && e.key !== KEY) return
    applyCollapsed(readCollapsed())
    onChange()
  }
  window.addEventListener(EVENT, onChange)
  window.addEventListener("storage", onStorage)
  return () => {
    window.removeEventListener(EVENT, onChange)
    window.removeEventListener("storage", onStorage)
  }
}

function setCollapsed(collapsed: boolean) {
  memoryCollapsed = collapsed
  try {
    // Shown is the default and isn't stored.
    if (collapsed) localStorage.setItem(KEY, "1")
    else localStorage.removeItem(KEY)
    storageWorks = true
  } catch {
    storageWorks = false
  }
  applyCollapsed(collapsed)
  window.dispatchEvent(new Event(EVENT))
}

const isMac = () => /Mac|iPhone|iPad/.test(navigator.platform)
const noSubscription = () => () => {}

/** ⌘\ on a Mac, Ctrl+\ elsewhere; no other modifier, so ⌘⌥\ and the like stay free. */
export function isToggleShortcut(e: KeyboardEvent): boolean {
  const mod = isMac() ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey
  return mod && !e.altKey && !e.shiftKey && e.key === "\\"
}

/**
 * The shortcut does only what the button could do: nothing on small screens, where the button is hidden
 * (a hidden choice would show up later, when the window is widened), nor while a task or doc window
 * makes the page behind it inert.
 */
function toggleUsable(): boolean {
  const button = document.getElementById(TOGGLE_ID)
  return button !== null && getComputedStyle(button).display !== "none" && button.closest("[inert]") === null
}

export function SidebarToggle() {
  const collapsed = useSyncExternalStore(subscribe, readCollapsed, () => false)

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.defaultPrevented || e.repeat || !isToggleShortcut(e) || !toggleUsable()) return
      e.preventDefault()
      setCollapsed(!readCollapsed())
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [])

  const label = collapsed ? "Show sidebar" : "Hide sidebar"
  // The platform is known only in the browser: the page built ahead of time says Ctrl until hydration.
  const mac = useSyncExternalStore(noSubscription, isMac, () => false)
  return (
    <button
      id={TOGGLE_ID}
      type="button"
      onClick={() => setCollapsed(!collapsed)}
      aria-label={label}
      aria-expanded={!collapsed}
      aria-controls={SIDEBAR_ID}
      aria-keyshortcuts={mac ? "Meta+\\" : "Control+\\"}
      title={`${label} (${mac ? "⌘\\" : "Ctrl+\\"})`}
      className="-ml-1.5 hidden rounded-md p-1.5 text-muted outline-none hover:bg-hover hover:text-neutral-900 focus-visible:ring-2 focus-visible:ring-blue-500 md:block dark:hover:text-neutral-50"
    >
      <svg aria-hidden viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.3">
        <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="1.5" />
        <path d="M6 2.75v10.5" />
        {!collapsed && <path d="M3.5 5.5h1M3.5 7.5h1M3.5 9.5h1" strokeLinecap="round" />}
      </svg>
    </button>
  )
}
