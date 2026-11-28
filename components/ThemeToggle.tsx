"use client"

// Theme switch: System (default), Light or Dark. The choice is kept in localStorage; THEME_SCRIPT
// applies it before the first paint (see app/layout.tsx), so there is no flash of the wrong theme.

import { useEffect, useSyncExternalStore } from "react"

export type ThemeChoice = "system" | "light" | "dark"

const KEY = "theme"
const EVENT = "themechange"

/** Runs inline in <head> before paint. Keep it in sync with applyTheme(). */
export const THEME_SCRIPT = `(function(){try{var t=localStorage.getItem("${KEY}");var d=t==="dark"||(t!=="light"&&matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.classList.toggle("dark",d)}catch(e){}})()`

function readChoice(): ThemeChoice {
  try {
    const t = localStorage.getItem(KEY)
    return t === "light" || t === "dark" ? t : "system"
  } catch {
    return "system"
  }
}

function applyTheme(choice: ThemeChoice) {
  const dark = choice === "dark" || (choice === "system" && matchMedia("(prefers-color-scheme: dark)").matches)
  document.documentElement.classList.toggle("dark", dark)
}

function subscribe(onChange: () => void) {
  window.addEventListener(EVENT, onChange)
  window.addEventListener("storage", onChange)
  return () => {
    window.removeEventListener(EVENT, onChange)
    window.removeEventListener("storage", onChange)
  }
}

function setChoice(choice: ThemeChoice) {
  try {
    if (choice === "system") localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, choice)
  } catch {
    // Private mode or blocked storage: the theme still applies for this page view.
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

export function ThemeToggle() {
  const choice = useSyncExternalStore(subscribe, readChoice, () => "system" as ThemeChoice)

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
