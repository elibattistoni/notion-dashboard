"use client"

// Opening and closing the task and doc windows (the modal). A task opens with ?task=<id> on the
// current page, a doc with ?doc=<id> (no intercepted route, so it works in the static export too), and
// the URL can be reloaded or shared. One window at a time (see withWindow).

import Link from "next/link"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { useCallback } from "react"
import { DOC_PARAM, TASK_PARAM, withDoc, withTask, withWindow } from "@/lib/routes"
import { entryTab, previousEntryTab } from "@/lib/tab-history"

/** The task whose window is open. A task and a doc in one URL (typed by hand): the task's window. */
export function useOpenTaskId(): string | null {
  return useSearchParams().get(TASK_PARAM)
}

/** The doc whose window is open, unless a task's window is (see useOpenTaskId). */
export function useOpenDocId(): string | null {
  const params = useSearchParams()
  return params.has(TASK_PARAM) ? null : params.get(DOC_PARAM)
}

export function useTaskHref(): (taskId: string) => string {
  const pathname = usePathname()
  const params = useSearchParams()
  return useCallback((taskId: string) => withTask(pathname, params, taskId), [pathname, params])
}

export function useDocHref(): (docId: string) => string {
  const pathname = usePathname()
  const params = useSearchParams()
  return useCallback((docId: string) => withDoc(pathname, params, docId), [pathname, params])
}

/**
 * The URL without ?task, ?doc and fragment, with sorted parameters, so two spellings of one page
 * compare equal.
 */
function pageOf(href: string): URL {
  const url = new URL(href)
  url.searchParams.delete(TASK_PARAM)
  url.searchParams.delete(DOC_PARAM)
  url.searchParams.sort()
  url.hash = ""
  return url
}

const navigationApi = () => (typeof window === "undefined" ? undefined : window.navigation)

/**
 * Fallback for browsers without the Navigation API (Safari before 26.2, older Firefox): how many task
 * and doc links navigated this tab, each one entry on top of the last. onNavigate doesn't run for a Cmd-click
 * that opens a new tab. The browser's own Back and Forward move through history without telling it
 * where they landed, so they reset the count (see below): a close after them replaces the URL, which
 * never leaves the dashboard, at the cost of closing stacked tasks all at once there.
 */
let openedByLinkInThisTab = 0

/** Set while our own close goes back, so the popstate that follows doesn't reset the count. */
let closingBack = false

/** A switch to another app tab: the windows opened before belong to the tab left (see above). */
export function forgetOpenedWindows(): void {
  openedByLinkInThisTab = 0
}

if (typeof window !== "undefined") {
  window.addEventListener("popstate", () => {
    if (closingBack) closingBack = false
    else openedByLinkInThisTab = 0
  })
}

/**
 * True when the history entry before this one is the same page, with or without a window open, in the
 * same app tab (lib/tab-history.ts): a link in this tab opened this task or doc, from the page or from
 * the window before it (a subtask, a dependency, a linked doc). After a switch between two app tabs
 * on one project, the entry before is the other tab's, so closing doesn't go back to it; nor when it
 * isn't known whose the entry before is.
 * Closing then goes back to it, so tasks opened from inside the window close one at a time, like
 * windows stacked on each other. Read from the browser's history (Navigation API), not remembered, so
 * it stays right after Back, Forward and reloads, and a Cmd-click that opened a new tab changes
 * nothing. False without the Navigation API (useCloseWindow then uses the fallback above).
 */
export function previousEntryIsSamePage(): boolean {
  const nav = navigationApi()
  const current = nav?.currentEntry
  if (!nav || !current?.url || current.index < 1) return false
  const previous = nav.entries()[current.index - 1]
  if (!previous?.url) return false
  const tab = previousEntryTab()
  if (tab === undefined || tab !== entryTab()) return false
  return pageOf(previous.url).href === pageOf(current.url).href
}

/**
 * Closes the open window (task or doc): back to the window or page that opened it, or the same page
 * without ?task and ?doc when nothing in this tab did (a shared link, a reload).
 */
export function useCloseWindow(): () => void {
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  return useCallback(() => {
    const goBack = navigationApi() ? previousEntryIsSamePage() : openedByLinkInThisTab > 0
    openedByLinkInThisTab = goBack ? Math.max(0, openedByLinkInThisTab - 1) : 0
    if (goBack) {
      closingBack = !navigationApi()
      router.back()
    } else router.replace(withWindow(pathname, params, null), { scroll: false })
  }, [router, pathname, params])
}

/**
 * A link that opens a task in the modal, as a new history entry. From inside the window (a subtask, a
 * dependency, the parent) the new task goes on top: ×, Esc and the backdrop close it and show the task
 * that opened it again (see useCloseWindow).
 */
export function TaskLink({
  taskId,
  className,
  children,
}: {
  taskId: string
  className?: string
  children: React.ReactNode
}) {
  const href = useTaskHref()(taskId)
  return (
    <Link
      href={href}
      scroll={false}
      className={className}
      onNavigate={() => {
        openedByLinkInThisTab++
      }}
    >
      {children}
    </Link>
  )
}

/**
 * A link that opens a doc in the modal, as a new history entry, like TaskLink. From a task's Linked
 * docs the doc replaces the task in the window: ×, Esc and the backdrop show the task again.
 */
export function DocLink({
  docId,
  className,
  children,
}: {
  docId: string
  className?: string
  children: React.ReactNode
}) {
  const href = useDocHref()(docId)
  return (
    <Link
      href={href}
      scroll={false}
      className={className}
      onNavigate={() => {
        openedByLinkInThisTab++
      }}
    >
      {children}
    </Link>
  )
}
