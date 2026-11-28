"use client"

// Opening and closing the task modal. A task opens with ?task=<id> on the current page (no
// intercepted route, so it works in the static export too), and the URL can be reloaded or shared.

import Link from "next/link"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { useCallback } from "react"
import { TASK_PARAM, withTask } from "@/lib/routes"

/**
 * True while the open modal was opened by a link in this tab: closing it then goes back in history,
 * so Back after closing doesn't reopen it. False after a reload or a shared link: closing replaces
 * the URL instead, so it never leaves the app.
 */
let openedInApp = false

export function useOpenTaskId(): string | null {
  return useSearchParams().get(TASK_PARAM)
}

export function useTaskHref(): (taskId: string) => string {
  const pathname = usePathname()
  const params = useSearchParams()
  return useCallback((taskId: string) => withTask(pathname, params, taskId), [pathname, params])
}

/** Closes the modal: back to the page that opened it, or the same page without ?task. */
export function useCloseTask(): () => void {
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  return useCallback(() => {
    if (openedInApp) router.back()
    else router.replace(withTask(pathname, params, null), { scroll: false })
    openedInApp = false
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
      onClick={() => {
        if (!replace) openedInApp = true
      }}
    >
      {children}
    </Link>
  )
}
