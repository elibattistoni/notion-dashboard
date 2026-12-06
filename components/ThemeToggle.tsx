"use client"

// Theme switch: System (default), Light or Dark. The choice is kept in localStorage; THEME_SCRIPT
// (lib/theme.ts) applies it before the first paint, so there is no flash of the wrong theme.

import { useEffect, useSyncExternalStore } from "react"
import { THEME_STORAGE_KEY as KEY } from "@/lib/theme"

export type ThemeChoice = "system" | "light" | "dark"

const EVENT = "themechange"

// One source of truth for the choice: localStorage when it works, this in-memory copy when it doesn't
// (private mode, blocked site data). The button and the page's .dark class always read the same value.
let memoryChoice: ThemeChoice | null = null
let storageWorks = true

function parse(value: string | null): ThemeChoice {
  return value === "light" || value === "dark" ? value : "system"
}

function readChoice(): ThemeChoice {
  if (!storageWorks) return memoryChoice ?? "system"
  try {
    return parse(localStorage.getItem(KEY))
  } catch {
    return memoryChoice ?? "system"
  }
}

function applyTheme(choice: ThemeChoice) {
  const dark = choice === "dark" || (choice === "system" && matchMedia("(prefers-color-scheme: dark)").matches)
  document.documentElement.classList.toggle("dark", dark)
}

function subscribe(onChange: () => void) {
  // A choice made in another tab arrives as a "storage" event: apply it here too, not only the button.
  const onStorage = (e: StorageEvent) => {
    if (e.key !== null && e.key !== KEY) return
    applyTheme(readChoice())
    onChange()
  }
  window.addEventListener(EVENT, onChange)
  window.addEventListener("storage", onStorage)
  return () => {
    window.removeEventListener(EVENT, onChange)
    window.removeEventListener("storage", onStorage)
  }
}

function setChoice(choice: ThemeChoice) {
  memoryChoice = choice
  try {
    if (choice === "system") localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, choice)
    storageWorks = true
  } catch {
    // Blocked storage: keep the choice in memory for this page view.
    storageWorks = false
  }
  applyTheme(choice)
  window.dispatchEvent(new Event(EVENT))
}

const OPTIONS: { value: ThemeChoice; label: string; icon: React.ReactNode }[] = [
  {
    value: "system",
    label: "System",
    icon: (
      <>
        <rect x="2" y="3" width="12" height="8.5" rx="1.5" />
        <path d="M6 14h4M8 11.5V14" />
      </>
    ),
  },
  {
    value: "light",
    label: "Light",
    icon: (
      <>
        <circle cx="8" cy="8" r="3" />
        <path d="M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1 1M11.6 11.6l1 1M3.4 12.6l1-1M11.6 4.4l1-1" />
      </>
    ),
  },
  {
    value: "dark",
    label: "Dark",
    icon: <path d="M13 9.5A5.5 5.5 0 0 1 6.5 3a5.5 5.5 0 1 0 6.5 6.5Z" strokeLinejoin="round" />,
  },
]

/** Applies the stored choice to <html>, for pages without the toggle whose theme script didn't run (app/global-error.tsx). */
export function useStoredTheme() {
  useEffect(() => {
    applyTheme(readChoice())
  }, [])
}

export function ThemeToggle() {
  const choice = useSyncExternalStore(subscribe, readChoice, () => "system" as ThemeChoice)

  // Re-apply on mount: a choice made in another tab while no toggle was on screen hasn't reached
  // this page yet (e.g. after client-side navigation back to a page with the toggle).
  useEffect(() => {
    applyTheme(readChoice())
  }, [])

  // In "System" mode, follow the OS when it switches between light and dark.
  useEffect(() => {
    if (choice !== "system") return
    const media = matchMedia("(prefers-color-scheme: dark)")
    const onChange = () => applyTheme("system")
    media.addEventListener("change", onChange)
    return () => media.removeEventListener("change", onChange)
  }, [choice])

  return (
    <div
      role="group"
      aria-label="Theme"
      className="inline-flex rounded-lg border border-neutral-200 p-0.5 dark:border-neutral-700"
    >
      {OPTIONS.map(o => (
        <button
          key={o.value}
          type="button"
          aria-pressed={choice === o.value}
          title={o.label}
          onClick={() => setChoice(o.value)}
          className={`rounded-md p-1.5 outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
            choice === o.value
              ? "bg-neutral-200 text-neutral-900 dark:bg-neutral-700 dark:text-neutral-50"
              : "text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200"
          }`}
        >
          <svg aria-hidden viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.4">
            {o.icon}
          </svg>
          <span className="sr-only">{o.label}</span>
        </button>
      ))}
    </div>
  )
}
