"use client"

// Opening and closing the task modal. A task opens with ?task=<id> on the current page (no
// intercepted route, so it works in the static export too), and the URL can be reloaded or shared.

import Link from "next/link"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { useCallback } from "react"
import { TASK_PARAM, withTask } from "@/lib/routes"

export function useOpenTaskId(): string | null {
  return useSearchParams().get(TASK_PARAM)
}

export function useTaskHref(): (taskId: string) => string {
  const pathname = usePathname()
  const params = useSearchParams()
  return useCallback((taskId: string) => withTask(pathname, params, taskId), [pathname, params])
}

/** The URL without ?task and fragment, with sorted parameters, so two spellings of one page compare equal. */
function pageOf(href: string): URL {
  const url = new URL(href)
  url.searchParams.delete(TASK_PARAM)
  url.searchParams.sort()
  url.hash = ""
  return url
}

const navigationApi = () => (typeof window === "undefined" ? undefined : window.navigation)

/**
 * Fallback for browsers without the Navigation API (Safari before 26.2, older Firefox): how many task
 * links navigated this tab, each one entry on top of the last. onNavigate doesn't run for a Cmd-click
 * that opens a new tab. The browser's own Back and Forward move through history without telling it
 * where they landed, so they reset the count (see below): a close after them replaces the URL, which
 * never leaves the dashboard, at the cost of closing stacked tasks all at once there.
 */
let openedByLinkInThisTab = 0

/** Set while our own close goes back, so the popstate that follows doesn't reset the count. */
let closingBack = false

if (typeof window !== "undefined") {
  window.addEventListener("popstate", () => {
    if (closingBack) closingBack = false
    else openedByLinkInThisTab = 0
  })
}

/**
 * True when the history entry before this one is the same page, with or without a task open: a link
 * in this tab opened this task, from the page or from the task before it (a subtask, a dependency).
 * Closing then goes back to it, so tasks opened from inside the window close one at a time, like
 * windows stacked on each other. Read from the browser's history (Navigation API), not remembered, so
 * it stays right after Back, Forward and reloads, and a Cmd-click that opened a new tab changes
 * nothing. False without the Navigation API (useCloseTask then uses the fallback above).
 */
export function previousEntryIsSamePage(): boolean {
  const nav = navigationApi()
  const current = nav?.currentEntry
  if (!nav || !current?.url || current.index < 1) return false
  const previous = nav.entries()[current.index - 1]
  if (!previous?.url) return false
  return pageOf(previous.url).href === pageOf(current.url).href
}

/**
 * Closes the open task: back to the task or page that opened it, or the same page without ?task when
 * nothing in this tab did (a shared link, a reload).
 */
export function useCloseTask(): () => void {
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  return useCallback(() => {
    const goBack = navigationApi() ? previousEntryIsSamePage() : openedByLinkInThisTab > 0
    openedByLinkInThisTab = goBack ? Math.max(0, openedByLinkInThisTab - 1) : 0
    if (goBack) {
      closingBack = !navigationApi()
      router.back()
    } else router.replace(withTask(pathname, params, null), { scroll: false })
  }, [router, pathname, params])
}

/**
 * A link that opens a task in the modal, as a new history entry. From inside the window (a subtask, a
 * dependency, the parent) the new task goes on top: ×, Esc and the backdrop close it and show the task
 * that opened it again (see useCloseTask).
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
