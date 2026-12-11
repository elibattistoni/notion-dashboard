"use client"

// The app's frame: project sidebar, top bar with the open tabs and the "updated" indicator, the page,
// a load error, and the modal when the URL has ?task=<id> (task window) or ?doc=<id> (doc window).

import Link from "next/link"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { useEffect, useRef, useState } from "react"
import { relativeTime, timeOrDateTime } from "@/lib/data/format"
import { filterByStage } from "@/lib/data/stage-filter"
import { groupByArea, isOpen } from "@/lib/data/tasks"
import type { Project } from "@/lib/data/types"
import { WORDMARK } from "@/components/typography"
import { APP_FRAME_ID, SIDEBAR_ID } from "@/lib/dom"
import { HOME, PROJECT_LIST, projectHref } from "@/lib/routes"
import { ThemeToggle } from "../ThemeToggle"
import { ContextMenu, menuPosition, type MenuPosition } from "./ContextMenu"
import { copyableLink } from "./CopyLinkButton"
import { useData } from "./DataProvider"
import { Modal } from "./Modal"
import { SidebarResizer } from "./SidebarResizer"
import { SidebarToggle } from "./SidebarToggle"
import { StageFilter, useStageFilter } from "./StageFilter"
import { Skeleton, SkeletonRows } from "./Skeleton"
import { DocWindow } from "./DocWindow"
import { newTabHandlers, TabBar, TabsProvider, useTabs } from "./Tabs"
import { useOpenDocId, useOpenTaskId } from "./TaskLink"
import { TaskWindow } from "./TaskWindow"

/**
 * The sidebar's frame, the same in the app and its loading placeholder. On wide screens its width is
 * --sidebar-width and it can be hidden (lib/sidebar.ts): both are set before the first paint, so the
 * placeholder already has them. Sticky also makes it the positioning parent of the resize handle on its
 * right edge.
 */
const SIDEBAR_FRAME =
  "shrink-0 border-b border-line bg-sidebar md:sticky md:top-0 md:h-screen md:w-(--sidebar-width) md:border-r md:border-b-0 md:sidebar-collapsed:hidden"

/** The row above the page: sidebar toggle, open tabs (they take the free width), "updated" indicator. */
const TOP_BAR = "flex items-start gap-4 px-6 pt-4 md:px-10"

/**
 * The page under the top bar, the same in the app and its loading placeholder. The top padding puts a
 * project page's first line (its type, e.g. "Personal") level with the sidebar's Dashboard link.
 */
const PAGE_AREA = "px-6 pt-5 pb-24 md:px-10"

export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <TabsProvider>
      <div id={APP_FRAME_ID} className="flex min-h-screen flex-col md:flex-row">
        <aside id={SIDEBAR_ID} className={SIDEBAR_FRAME}>
          <Sidebar />
          <SidebarResizer />
        </aside>
        <div className="min-w-0 flex-1">
          <div className={TOP_BAR}>
            <SidebarToggle />
            <TabBar />
            <UpdatedIndicator />
          </div>
          <main className={PAGE_AREA}>
            <LoadError />
            {children}
          </main>
        </div>
      </div>
      <WindowModal />
    </TabsProvider>
  )
}

/**
 * What a page built ahead of time shows until JavaScript runs (the Suspense fallback in the
 * (dashboard) layout): the frame with placeholders. Static on purpose: no data, no query string.
 */
export function ShellPlaceholder() {
  return (
    <div className="flex min-h-screen flex-col md:flex-row" aria-busy="true">
      <aside className={SIDEBAR_FRAME}>
        <div className="flex flex-col gap-6 p-3">
          <p className={`px-2.5 pt-1 ${WORDMARK}`}>Scorcio</p>
          <div aria-hidden className="space-y-2 px-2.5">
            {[0, 1, 2].map(i => (
              <Skeleton key={i} className="h-4 w-3/4" />
            ))}
          </div>
        </div>
      </aside>
      <div className="min-w-0 flex-1">
        <div className={TOP_BAR}>
          {/* The tab bar's place, so the page doesn't move down when the app takes over. */}
          <div aria-hidden className="min-w-0 flex-1">
            <Skeleton className="h-7 w-36" />
          </div>
          <p className="flex items-center gap-2 text-xs text-muted" role="status">
            <span aria-hidden className="size-2 animate-pulse rounded-full bg-neutral-400" />
            Loading…
          </p>
        </div>
        <main className={PAGE_AREA}>
          <Skeleton className="mb-6 h-7 w-48" />
          <SkeletonRows />
        </main>
      </div>
    </div>
  )
}

/**
 * The task or doc window, one at a time (see withWindow). The key makes a switch between a task and a
 * doc (Linked docs, and closing the doc) a new modal: the old one hands focus back to the element that
 * opened the first window, and the new one moves it into the dialog. The link that was clicked is gone
 * by then, so without this focus would fall to the page body. Task to task (a subtask) keeps the same
 * modal and its open side panels.
 */
function WindowModal() {
  const taskId = useOpenTaskId()
  const docId = useOpenDocId()
  if (taskId) {
    return (
      <Modal key="task" labelledBy={`task-title-${taskId}`}>
        <TaskWindow taskId={taskId} />
      </Modal>
    )
  }
  if (!docId) return null
  return (
    <Modal key="doc" labelledBy={`doc-title-${docId}`}>
      <DocWindow docId={docId} />
    </Modal>
  )
}

function LoadError() {
  const { status, error, reload } = useData()
  if (status !== "error") return null
  return (
    <div
      role="alert"
      className="mb-6 flex items-start justify-between gap-4 rounded-lg bg-red-50 p-4 text-sm text-red-800 dark:bg-red-950 dark:text-red-200"
    >
      <p>{error}</p>
      <button
        type="button"
        onClick={reload}
        className="shrink-0 rounded px-2 py-0.5 font-medium outline-none hover:bg-red-100 focus-visible:ring-2 focus-visible:ring-red-500 dark:hover:bg-red-900"
      >
        Try again
      </button>
    </div>
  )
}

/** Small-caps label above a group of sidebar links (an Area, or "Projects" while loading). */
const SECTION_LABEL = "px-2.5 pb-1 text-xs font-medium tracking-wide text-muted uppercase"

export function Sidebar() {
  const pathname = usePathname()
  // The project's id counts only on the project pages: elsewhere an ?id= belongs to nothing.
  const projectParam = useSearchParams().get("id")
  const openProject = pathname.startsWith(PROJECT_LIST) ? projectParam : null
  const { workspace, status, source } = useData()
  const stageFilter = useStageFilter()
  const shown = filterByStage(workspace.projects, stageFilter)
  const linkClass = (active: boolean) =>
    `flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-sm outline-none select-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
      active
        ? "bg-selected font-medium text-neutral-900 dark:text-neutral-50"
        : "text-neutral-600 hover:bg-hover dark:text-neutral-400"
    }`
  const onHome = pathname === HOME
  const tabs = useTabs()
  const homeLink = newTabHandlers(HOME, tabs.open)
  // Back or Forward is newer than a project click still waiting (see ProjectLink).
  useEffect(() => {
    window.addEventListener("popstate", cancelPendingClick)
    return () => window.removeEventListener("popstate", cancelPendingClick)
  }, [])

  return (
    <nav aria-label="Projects" className="flex h-full flex-col gap-6 p-3">
      <div className="px-2.5 pt-1">
        <p className={WORDMARK}>Scorcio</p>
        {source === "demo" && (
          <>
            <p className="mt-2 inline-flex rounded bg-(--demo-bg) px-1.5 py-[3px] text-[11px] font-medium text-(--demo-fg)">
              Demo · made-up data
            </p>
            {/* The product page at the site root, outside the demo's basePath: a plain <a>, since
                next/link would turn "/" into "/demo/". The rule assumes "/" is a page of this app. */}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a
              href="/"
              className="mt-1.5 block rounded text-xs text-link underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              ← About Scorcio
            </a>
          </>
        )}
      </div>
      <Link
        href={HOME}
        className={linkClass(onHome)}
        aria-current={onHome ? "page" : undefined}
        {...homeLink}
        onClick={e => {
          // A newer move than a project click still waiting (see ProjectLink).
          cancelPendingClick()
          homeLink.onClick(e)
        }}
      >
        Dashboard
      </Link>
      <div className="space-y-3">
        <StageFilter />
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
            {/* A live region, so the empty result is read out while focus stays on the filter button. Only
                after a successful load: before it, and after a failed one, the list is empty for another reason. */}
            <div role="status">
              {status === "ready" && shown.length === 0 && (
                <p className="px-2.5 text-xs text-muted">
                  {stageFilter === "all" ? "No projects." : `No ${stageFilter} projects.`}
                </p>
              )}
            </div>
            {groupByArea(shown).map((group, i) => (
              <div key={group.area ?? "none"} role="group" aria-labelledby={`area-${i}`}>
                <p id={`area-${i}`} className={SECTION_LABEL}>
                  {group.label ?? "Projects"}
                </p>
                <ul className="space-y-0.5">
                  {group.projects.map(p => {
                    const active = openProject === p.id
                    const open = workspace.tasks.filter(t => t.projectId === p.id && isOpen(t)).length
                    return (
                      <li key={p.id}>
                        <ProjectLink
                          project={p}
                          className={linkClass(active)}
                          aria-current={active ? "page" : undefined}
                        >
                          <span className="truncate">{p.name}</span>
                          <span className="text-xs text-muted tabular-nums" aria-label={`${open} open tasks`}>
                            {open}
                          </span>
                        </ProjectLink>
                      </li>
                    )
                  })}
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="mt-auto px-2.5 pb-1">
        <ThemeToggle />
      </div>
    </nav>
  )
}

/** How long a click on a sidebar project waits for a second one (a double-click opens a new tab). */
const DOUBLE_CLICK_MS = 250

/**
 * The sidebar click waiting for a second one: one for the whole sidebar, so a newer click on any
 * project, on the Dashboard link, or Back or Forward replaces or cancels it. It applies (to go ahead,
 * or to turn into a double-click) only on the tab and page it was made on.
 */
let pendingClick: { href: string; tab: string; page: string; timer: ReturnType<typeof setTimeout> } | null = null

/** How the last press on a sidebar project was made: older Safari leaves pointerType off a tap's click. */
let lastPointerType: string | null = null

function cancelPendingClick() {
  if (pendingClick) clearTimeout(pendingClick.timer)
  pendingClick = null
}

/** A plain click with the mouse (or trackpad): not a tap, and with no modifier key. */
function isPlainMouseClick(e: React.MouseEvent): boolean {
  const pointer = lastPointerType ?? (e.nativeEvent as Partial<PointerEvent>).pointerType
  if (pointer === "touch" || pointer === "pen") return false
  return e.button === 0 && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey
}

/**
 * A project in the sidebar: a click shows it in this tab; a double-click, ⌘-click (Ctrl-click elsewhere),
 * Shift-click or a middle-click opens it in a new tab; a right-click (or the keyboard's menu key) opens a
 * menu with "Open in new tab" and "Copy link". A plain mouse click waits DOUBLE_CLICK_MS for a second
 * click, so a double-click doesn't also change this tab; Enter, a tap and other modified clicks go at once
 * (next/link). A second click after the wait does nothing: the first one has shown the project already.
 */
function ProjectLink({
  project,
  className,
  children,
  "aria-current": ariaCurrent,
}: {
  project: Project
  className: string
  children: React.ReactNode
  "aria-current"?: "page"
}) {
  const tabs = useTabs()
  const router = useRouter()
  const { source } = useData()
  const [menu, setMenu] = useState<{ position: MenuPosition; trigger: HTMLElement } | null>(null)
  const href = projectHref(project.id)
  // The active tab when the waiting click fires (the timer's closure would see the one it was made on).
  const activeId = useRef(tabs.state.activeId)
  useEffect(() => {
    activeId.current = tabs.state.activeId
  })
  useEffect(
    () => () => {
      if (pendingClick?.href === href) cancelPendingClick()
    },
    [href],
  )
  const applies = (p: { tab: string; page: string }) => activeId.current === p.tab && window.location.href === p.page

  const newTab = newTabHandlers(href, tabs.open)

  function onClick(e: React.MouseEvent) {
    newTab.onClick(e)
    if (e.defaultPrevented) return cancelPendingClick()
    // e.detail counts the clicks in a row: 0 for Enter, 1 for a click, 2 for a double-click.
    if (e.detail === 0 || !isPlainMouseClick(e)) return cancelPendingClick()
    e.preventDefault()
    const waiting = pendingClick?.href === href && applies(pendingClick)
    cancelPendingClick()
    if (e.detail === 1) {
      const click = { href, tab: activeId.current, page: window.location.href }
      pendingClick = {
        ...click,
        timer: setTimeout(() => {
          pendingClick = null
          // Another tab, a new tab or Back since the click: it no longer applies.
          if (applies(click)) router.push(href)
        }, DOUBLE_CLICK_MS),
      }
    } else if (e.detail === 2 && waiting) {
      tabs.open(href)
    }
  }

  async function copyLink(): Promise<string> {
    try {
      await navigator.clipboard.writeText(copyableLink(source, project.id, href))
      return "Link copied"
    } catch {
      return "Couldn't copy the link"
    }
  }

  return (
    <>
      <Link
        href={href}
        className={className}
        aria-current={ariaCurrent}
        onPointerDown={e => {
          lastPointerType = e.pointerType
        }}
        onClick={onClick}
        onAuxClick={e => {
          cancelPendingClick()
          newTab.onAuxClick(e)
        }}
        onContextMenu={e => {
          e.preventDefault()
          cancelPendingClick()
          setMenu({ position: menuPosition(e), trigger: e.currentTarget })
        }}
      >
        {children}
      </Link>
      {menu && (
        <ContextMenu
          label={project.name}
          position={menu.position}
          items={[
            { label: "Open in new tab", onSelect: () => tabs.open(href) },
            { label: "Copy link", onSelect: copyLink },
          ]}
          onClose={restoreFocus => {
            setMenu(null)
            if (restoreFocus) menu.trigger.focus()
          }}
        />
      )}
    </>
  )
}

/**
 * When the data was last checked. Green right after a check; amber with the reason and the time of
 * the data on screen when the latest check failed (the next focus or ⌘R tries again): "Updated just
 * now" next to a failure would read as if the data were fresh.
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
      <p className="flex items-center gap-2 text-xs text-muted" role="status">
        <span aria-hidden className="size-2 animate-pulse rounded-full bg-neutral-400" />
        {source === "notion" ? "Loading from Notion…" : "Loading demo data…"}
      </p>
    )
  }
  // A load newer than the last tick reads as "just now" right away.
  const label = relativeTime(lastSync, Math.max(now, lastSync))
  const dot = refreshError
    ? "bg-amber-500"
    : label === "just now"
      ? "bg-(--fresh)"
      : "bg-neutral-300 dark:bg-neutral-600"
  const announcement = refreshError ? `Couldn't update: ${refreshError}` : recovered ? "Updated again" : ""
  return (
    <div className="flex items-start gap-2 text-xs text-muted">
      <span aria-hidden className={`mt-1 size-2 shrink-0 rounded-full ${dot}`} />
      {refreshError ? (
        <p data-testid="updated-indicator">
          <span className="text-(--blocking-fg)">Couldn&apos;t update: {refreshError}</span> · Data from{" "}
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
