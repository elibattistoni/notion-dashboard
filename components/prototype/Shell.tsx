"use client"

// The prototype's frame: project sidebar, top bar with the "updated" indicator, and the
// prototype controls that fake loading, empty data, a poll and an agent's edit.

import Link from "next/link"
import { usePathname } from "next/navigation"
import { useEffect, useState } from "react"
import { relativeTime } from "@/lib/prototype/format"
import { isOpen } from "@/lib/prototype/tasks"
import { ThemeToggle } from "../ThemeToggle"
import { nextSimulatedStatus, usePrototype, type DataMode } from "./PrototypeProvider"

export const BASE = "/prototype"

export function Sidebar() {
  const pathname = usePathname()
  const { workspace, mode } = usePrototype()
  const linkClass = (active: boolean) =>
    `flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
      active
        ? "bg-neutral-200/70 font-medium text-neutral-900 dark:bg-neutral-800 dark:text-neutral-50"
        : "text-neutral-600 hover:bg-neutral-100 dark:text-neutral-400 dark:hover:bg-neutral-800/60"
    }`

  return (
    <nav aria-label="Projects" className="flex h-full flex-col gap-6 p-3">
      <div className="px-2.5 pt-1">
        <p className="text-sm font-semibold">Notion Dashboard</p>
        <p className="mt-0.5 inline-flex rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-800 dark:bg-amber-950 dark:text-amber-300">
          Prototype · fake data
        </p>
      </div>
      <Link href={BASE} className={linkClass(pathname === BASE)} aria-current={pathname === BASE ? "page" : undefined}>
        Dashboard
      </Link>
      <div>
        <p className="px-2.5 pb-1 text-xs font-medium tracking-wide text-neutral-500 uppercase">Projects</p>
        <ul className="space-y-0.5">
          {workspace.projects.map(p => {
            const href = `${BASE}/projects/${p.id}`
            const active = pathname === href || pathname.startsWith(`${href}/`)
            const open = workspace.tasks.filter(t => t.projectId === p.id && isOpen(t)).length
            return (
              <li key={p.id}>
                <Link href={href} className={linkClass(active)} aria-current={active ? "page" : undefined}>
                  <span className="truncate">{p.name}</span>
                  {mode === "ready" && (
                    <span className="text-xs text-neutral-400 tabular-nums" aria-label={`${open} open tasks`}>
                      {open}
                    </span>
                  )}
                </Link>
              </li>
            )
          })}
        </ul>
      </div>
      <div className="mt-auto px-2.5 pb-1">
        <ThemeToggle />
      </div>
    </nav>
  )
}

export function UpdatedIndicator() {
  const { lastSync, mode } = usePrototype()
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 15_000)
    return () => clearInterval(id)
  }, [])

  if (mode === "loading" || lastSync === null) {
    return (
      <p className="flex items-center gap-2 text-xs text-neutral-500" role="status">
        <span aria-hidden className="size-2 animate-pulse rounded-full bg-neutral-400" />
        Loading from Notion…
      </p>
    )
  }
  // A poll newer than the last tick reads as "just now" right away.
  const label = relativeTime(lastSync, Math.max(now, lastSync))
  return (
    <p className="flex items-center gap-2 text-xs text-neutral-500" role="status" aria-live="polite">
      <span aria-hidden className={`size-2 rounded-full ${label === "just now" ? "bg-green-500" : "bg-neutral-300"}`} />
      Updated {label}
    </p>
  )
}

/** Floating panel to switch between the states the prototype has to show. Not part of the real app. */
/**
 * While a task modal is open, the copy on the page hides (its <body> gets data-modal-open) and the modal
 * renders its own copy inside the dialog (`inDialog`), so the controls stay in the dialog's focus scope.
 */
export function PrototypeControls({ inDialog = false }: { inDialog?: boolean }) {
  const { mode, setMode, simulatePoll, simulateAgentEdit, workspace } = usePrototype()
  const pathname = usePathname()
  const openTaskId = /\/tasks\/([^/]+)/.exec(pathname)?.[1]
  const target = workspace.tasks.find(t => t.id === openTaskId) ?? workspace.tasks.find(t => t.id === "g1b")
  const next = target ? nextSimulatedStatus(target.status) : null
  const modes: { value: DataMode; label: string }[] = [
    { value: "ready", label: "Data" },
    { value: "loading", label: "Loading" },
    { value: "empty", label: "Empty" },
  ]

  return (
    <details
      className={`${inDialog ? "" : "[[data-modal-open]_&]:hidden"} fixed right-4 bottom-4 z-40 w-64 rounded-lg border border-amber-300 bg-amber-50 text-sm shadow-lg dark:border-amber-800 dark:bg-amber-950`}
    >
      <summary className="cursor-pointer rounded-lg px-3 py-2 font-medium text-amber-900 outline-none focus-visible:ring-2 focus-visible:ring-amber-500 dark:text-amber-200">
        Prototype controls
      </summary>
      <div className="space-y-3 border-t border-amber-200 px-3 py-3 dark:border-amber-800">
        <fieldset>
          <legend className="mb-1 text-xs text-amber-900/70 dark:text-amber-200/70">State</legend>
          <div className="flex gap-1">
            {modes.map(m => (
              <button
                key={m.value}
                type="button"
                aria-pressed={mode === m.value}
                onClick={() => setMode(m.value)}
                className={`flex-1 rounded px-2 py-1 text-xs ${
                  mode === m.value
                    ? "bg-amber-600 text-white"
                    : "bg-white text-amber-900 hover:bg-amber-100 dark:bg-amber-900 dark:text-amber-100"
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
        </fieldset>
        <button
          type="button"
          onClick={simulatePoll}
          className="w-full rounded bg-white px-2 py-1 text-left text-xs text-amber-900 hover:bg-amber-100 dark:bg-amber-900 dark:text-amber-100"
        >
          Run a poll now (“Updated just now”)
        </button>
        <button
          type="button"
          disabled={!target || !next || mode !== "ready"}
          onClick={() => target && simulateAgentEdit(target.id)}
          className="w-full rounded bg-white px-2 py-1 text-left text-xs text-amber-900 hover:bg-amber-100 disabled:opacity-50 dark:bg-amber-900 dark:text-amber-100"
        >
          An agent changes “{target?.name ?? "a task"}”{next ? ` to ${next}` : ""}
        </button>
        <p className="text-[11px] text-amber-900/70 dark:text-amber-200/70">
          The agent edit targets the open task, or “Frost date markers” when none is open. It stops at merged.
        </p>
      </div>
    </details>
  )
}
