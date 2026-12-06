"use client"

// The app's frame: project sidebar, top bar with the "updated" indicator, the page, a load error,
// and the task modal when the URL has ?task=<id>.

import Link from "next/link"
import { usePathname, useSearchParams } from "next/navigation"
import { useEffect, useState } from "react"
import { relativeTime, timeOrDateTime } from "@/lib/data/format"
import { groupByArea, isOpen } from "@/lib/data/tasks"
import { APP_FRAME_ID } from "@/lib/dom"
import { HOME, PROJECT_LIST, projectHref } from "@/lib/routes"
import { useData } from "./DataProvider"
import { Modal } from "./Modal"
import { Skeleton, SkeletonRows } from "./Skeleton"
import { useOpenTaskId } from "./TaskLink"
import { TaskWindow } from "./TaskWindow"

export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <>
      <div id={APP_FRAME_ID} className="flex min-h-screen flex-col md:flex-row">
        <aside className="shrink-0 border-b border-line bg-panel md:sticky md:top-0 md:h-screen md:w-60 md:border-r md:border-b-0">
          <Sidebar />
        </aside>
        <div className="min-w-0 flex-1">
          <div className="flex justify-end px-6 pt-4 md:px-10">
            <UpdatedIndicator />
          </div>
          <main className="px-6 pt-2 pb-24 md:px-10">
            <LoadError />
            {children}
          </main>
        </div>
      </div>
      <TaskModal />
    </>
  )
}

/**
 * What a page built ahead of time shows until JavaScript runs (the Suspense fallback in the
 * (dashboard) layout): the frame with placeholders. Static on purpose: no data, no query string.
 */
export function ShellPlaceholder() {
  return (
    <div className="flex min-h-screen flex-col md:flex-row" aria-busy="true">
      <aside className="shrink-0 border-b border-line bg-panel md:sticky md:top-0 md:h-screen md:w-60 md:border-r md:border-b-0">
        <div className="flex flex-col gap-6 p-3">
          <div className="px-2.5 pt-2">
            <Wordmark />
          </div>
          <div aria-hidden className="space-y-2 px-2.5">
            {[0, 1, 2].map(i => (
              <Skeleton key={i} className="h-4 w-3/4" />
            ))}
          </div>
        </div>
      </aside>
      <div className="min-w-0 flex-1">
        <div className="flex justify-end px-6 pt-4 md:px-10">
          <p className="flex items-center gap-2 text-[13px] text-ink-2" role="status">
            <span aria-hidden className="size-2 animate-pulse rounded-full bg-faint" />
            Loading…
          </p>
        </div>
        <main className="px-6 pt-2 pb-24 md:px-10">
          <Skeleton className="mb-6 h-7 w-48" />
          <SkeletonRows />
        </main>
      </div>
    </div>
  )
}

function TaskModal() {
  const taskId = useOpenTaskId()
  if (!taskId) return null
  return (
    <Modal labelledBy={`task-title-${taskId}`}>
      <TaskWindow taskId={taskId} />
    </Modal>
  )
}

function LoadError() {
  const { status, error, reload } = useData()
  if (status !== "error") return null
  return (
    <div
      role="alert"
      className="mb-6 flex items-start justify-between gap-4 rounded-lg border border-danger/30 bg-danger-bg p-4 text-sm text-danger-fg"
    >
      <p>{error}</p>
      <button
        type="button"
        onClick={reload}
        className="shrink-0 rounded px-2 py-0.5 font-medium outline-none hover:bg-ground/40 focus-visible:ring-2 focus-visible:ring-danger"
      >
        Try again
      </button>
    </div>
  )
}

/** The Scorcio wordmark: the 2×2 squares mark (accent on one diagonal) and the name, as on the product page. */
function Wordmark() {
  return (
    <p className="flex items-center gap-2.5 font-display text-[23px] leading-none font-extrabold tracking-[0.04em] uppercase">
      <span aria-hidden className="grid grid-cols-[7px_7px] gap-0.5">
        <span className="size-[7px] bg-accent" />
        <span className="size-[7px] bg-mark" />
        <span className="size-[7px] bg-mark" />
        <span className="size-[7px] bg-accent" />
      </span>
      Scorcio
    </p>
  )
}

/** Small mono label above a group of sidebar links (an Area, or "Projects" while loading). */
const SECTION_LABEL = "px-2.5 pb-1.5 font-mono text-[11px] tracking-[0.08em] text-faint uppercase"

export function Sidebar() {
  const pathname = usePathname()
  const openProject = useSearchParams().get("id")
  const { workspace, status, source } = useData()
  const linkClass = (active: boolean) =>
    `flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-accent ${
      active ? "bg-hover font-medium text-ink" : "text-ink-2 hover:bg-hover hover:text-ink"
    }`
  const onHome = pathname === HOME

  return (
    <nav aria-label="Projects" className="flex h-full flex-col gap-6 p-3">
      <div className="px-2.5 pt-2">
        <Wordmark />
        {source === "demo" && (
          <>
            <p className="mt-2.5 inline-flex rounded-md border border-line-strong px-2 py-0.5 text-[11px] text-ink-2">
              Demo · made-up data
            </p>
            {/* The product page at the site root, outside the demo's basePath: a plain <a>, since
                next/link would turn "/" into "/demo/". The rule assumes "/" is a page of this app. */}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a
              href="/"
              className="mt-2 block rounded text-xs text-muted underline-offset-2 outline-none hover:text-ink hover:underline focus-visible:ring-2 focus-visible:ring-accent"
            >
              ← About Scorcio
            </a>
          </>
        )}
      </div>
      <Link href={HOME} className={linkClass(onHome)} aria-current={onHome ? "page" : undefined}>
        Dashboard
      </Link>
      <div>
        {status === "loading" ? (
          <>
            <p className={SECTION_LABEL}>Projects</p>
            <div aria-hidden className="space-y-2 px-2.5 pt-1">
              {[0, 1, 2].map(i => (
                <Skeleton key={i} className="h-4 w-3/4" />
              ))}
            </div>
          </>
        ) : (
          // One section per Area; the area names replace the "Projects" label (no area at all: "Projects").
          <div className="space-y-5">
            {groupByArea(workspace.projects).map((group, i) => (
              <div key={group.area ?? "none"} role="group" aria-labelledby={`area-${i}`}>
                <p id={`area-${i}`} className={SECTION_LABEL}>
                  {group.label ?? "Projects"}
                </p>
                <ul className="space-y-0.5">
                  {group.projects.map(p => {
                    const active = pathname.startsWith(PROJECT_LIST) && openProject === p.id
                    const open = workspace.tasks.filter(t => t.projectId === p.id && isOpen(t)).length
                    return (
                      <li key={p.id}>
                        <Link
                          href={projectHref(p.id)}
                          className={linkClass(active)}
                          aria-current={active ? "page" : undefined}
                        >
                          <span className="truncate">{p.name}</span>
                          <span className="text-xs text-faint tabular-nums" aria-label={`${open} open tasks`}>
                            {open}
                          </span>
                        </Link>
                      </li>
                    )
                  })}
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>
    </nav>
  )
}

/**
 * When the data was last checked. Green right after a check; orange with the reason and the time of
 * the data on screen when the latest check failed (the next check is already scheduled): "Updated
 * just now" next to a failure would read as if the data were fresh.
 *
 * Screen readers hear only what changes the meaning, from a separate status region: a failure, and
 * the recovery after one. The visible "1 min ago", "2 min ago"… stays out of it, so it isn't read out
 * every minute.
 */
export function UpdatedIndicator() {
  const { lastSync, status, source, refreshError } = useData()
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 15_000)
    return () => clearInterval(id)
  }, [])
  // "Updated again" after a failure clears, until the next failure (state adjusted while rendering).
  const [prevError, setPrevError] = useState(refreshError)
  const [recovered, setRecovered] = useState(false)
  if (refreshError !== prevError) {
    setPrevError(refreshError)
    setRecovered(prevError !== null && refreshError === null)
  }

  if (status === "error") return null
  if (status === "loading" || lastSync === null) {
    return (
      <p className="flex items-center gap-2 text-[13px] text-ink-2" role="status">
        <span aria-hidden className="size-2 animate-pulse rounded-full bg-faint" />
        {source === "notion" ? "Loading from Notion…" : "Loading demo data…"}
      </p>
    )
  }
  // A load newer than the last tick reads as "just now" right away.
  const label = relativeTime(lastSync, Math.max(now, lastSync))
  // Green, not the accent: yellow next to the orange error state would read as a warning.
  const dot = refreshError ? "bg-warn" : label === "just now" ? "bg-done" : "bg-faint"
  const announcement = refreshError ? `Couldn't update: ${refreshError}` : recovered ? "Updated again" : ""
  return (
    <div className="flex items-start gap-2 text-[13px] text-ink-2">
      <span aria-hidden className={`mt-1.5 size-2 shrink-0 rounded-full ${dot}`} />
      {refreshError ? (
        <p data-testid="updated-indicator">
          <span className="text-warn-fg">Couldn&apos;t update: {refreshError}</span> · Data from{" "}
          {timeOrDateTime(lastSync, Math.max(now, lastSync))}
        </p>
      ) : (
        <p data-testid="updated-indicator">Updated {label}</p>
      )}
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </div>
  )
}
