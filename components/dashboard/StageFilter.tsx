"use client"

// The sidebar's stage filter (Active / Backlog / Paused / All). The choice is kept in localStorage,
// or in memory when storage is blocked (private mode), like ThemeToggle and SidebarResizer. The
// server and the first browser render use the default; the saved choice applies right after.

import { useSyncExternalStore } from "react"
import {
  DEFAULT_STAGE_FILTER,
  parseStageFilter,
  STAGE_FILTER_CHOICES,
  STAGE_FILTER_STORAGE_KEY as KEY,
  type StageFilterChoice,
} from "@/lib/data/stage-filter"

const EVENT = "stagefilterchange"

let memoryChoice: StageFilterChoice | null = null
let storageWorks = true

function readChoice(): StageFilterChoice {
  if (!storageWorks) return memoryChoice ?? DEFAULT_STAGE_FILTER
  try {
    return parseStageFilter(localStorage.getItem(KEY)) ?? DEFAULT_STAGE_FILTER
  } catch {
    return memoryChoice ?? DEFAULT_STAGE_FILTER
  }
}

function subscribe(onChange: () => void) {
  // A choice made in another tab arrives as a "storage" event.
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === KEY) onChange()
  }
  window.addEventListener(EVENT, onChange)
  window.addEventListener("storage", onStorage)
  return () => {
    window.removeEventListener(EVENT, onChange)
    window.removeEventListener("storage", onStorage)
  }
}

function setChoice(choice: StageFilterChoice) {
  memoryChoice = choice
  try {
    // The default isn't stored: a later change of the default then reaches this browser too.
    if (choice === DEFAULT_STAGE_FILTER) localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, choice)
    storageWorks = true
  } catch {
    storageWorks = false
  }
  window.dispatchEvent(new Event(EVENT))
}

export function useStageFilter(): StageFilterChoice {
  return useSyncExternalStore(subscribe, readChoice, () => DEFAULT_STAGE_FILTER)
}

const LABEL = (c: StageFilterChoice) => c.charAt(0).toUpperCase() + c.slice(1)

export function StageFilter() {
  const choice = useStageFilter()
  return (
    <div role="group" aria-label="Show projects by stage" className="flex flex-wrap gap-0.5 px-1.5">
      {STAGE_FILTER_CHOICES.map(c => {
        const on = c === choice
        return (
          <button
            key={c}
            type="button"
            aria-pressed={on}
            onClick={() => setChoice(c)}
            className={`rounded-md px-1.5 py-0.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
              on ? "bg-selected font-medium text-neutral-900 dark:text-neutral-50" : "text-muted hover:bg-hover"
            }`}
          >
            {LABEL(c)}
          </button>
        )
      })}
    </div>
  )
}
