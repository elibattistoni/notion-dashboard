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
 * Fallback for browsers without the Navigation API (Safari before 26.2, older Firefox): set when a
 * task link navigated this tab. onNavigate doesn't run for a Cmd-click that opens a new tab. It can't
 * see Back and Forward, so there a close after Forward replaces the URL (the one case it gets wrong).
 */
let openedByLinkInThisTab = false

/**
 * True when the history entry before this one is the same page without a task open, i.e. a link in
 * this tab opened the modal. Read from the browser's history (Navigation API), not remembered, so it
 * stays right after Back, Forward and reloads, and a Cmd-click that opened a new tab changes nothing.
 * False without the Navigation API (useCloseTask then uses the fallback above).
 */
export function previousEntryIsPageWithoutTask(): boolean {
  const nav = navigationApi()
  const current = nav?.currentEntry
  if (!nav || !current?.url || current.index < 1) return false
  const previous = nav.entries()[current.index - 1]
  if (!previous?.url || new URL(previous.url).searchParams.has(TASK_PARAM)) return false
  return pageOf(previous.url).href === pageOf(current.url).href
}

/** Closes the modal: back to the page that opened it, or the same page without ?task. */
export function useCloseTask(): () => void {
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  return useCallback(() => {
    const goBack = navigationApi() ? previousEntryIsPageWithoutTask() : openedByLinkInThisTab
    openedByLinkInThisTab = false
    if (goBack) router.back()
    else router.replace(withTask(pathname, params, null), { scroll: false })
  }, [router, pathname, params])
}

/**
 * A link that opens a task in the modal. `replace` (used inside the modal) swaps the open task without
 * a new history entry, so ×, Esc and the backdrop always return to the page that opened the modal.
 */
export function TaskLink({
  taskId,
  replace = false,
  className,
  children,
}: {
  taskId: string
  replace?: boolean
  className?: string
  children: React.ReactNode
}) {
  const href = useTaskHref()(taskId)
  return (
    <Link
      href={href}
      replace={replace}
      scroll={false}
      className={className}
      onNavigate={() => {
        if (!replace) openedByLinkInThisTab = true
      }}
    >
      {children}
    </Link>
  )
}
