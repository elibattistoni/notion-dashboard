"use client"

// The task window: properties, description and checklist, plus side panels toggled by the icons
// on its right edge (comments, linked docs, GitHub, status history, dependencies, time log).
// Shown in the modal while the URL has ?task=<id>. The properties come with the workspace; the body
// and comments load on their own when the window opens (useTaskContent), the time log entries when
// their panel opens (useTaskTimeLog).

import Link from "next/link"
import { useState } from "react"
import { formatDateTime, formatMinutes } from "@/lib/data/format"
import {
  checklistProgress,
  discussionComments,
  isOpen,
  linkify,
  openBlockers,
  projectDocsOf,
  statusHistory,
} from "@/lib/data/tasks"
import type { Doc, Task } from "@/lib/data/types"
import { projectHref } from "@/lib/routes"
import { useData, useTaskContent, useTaskTimeLog, type ContentResult, type TimeLogResult } from "./DataProvider"
import { PageBody, Rich } from "./PageBody"
import { Skeleton } from "./Skeleton"
import {
  ChecklistProgress,
  DocTypeChip,
  DueDate,
  PriorityFlag,
  ReleaseChip,
  StatusPill,
  TagChip,
  TypeIcon,
} from "./TaskBits"
import { CopyLinkButton } from "./CopyLinkButton"
import { DocLink, TaskLink, useCloseWindow, useTaskHref } from "./TaskLink"
import { CloseButton, OpenInNotion, WindowNotFound } from "./WindowBits"

export type PanelId = "comments" | "docs" | "github" | "history" | "dependencies" | "time"

const PANELS: { id: PanelId; label: string; icon: React.ReactNode }[] = [
  {
    id: "comments",
    label: "Comments",
    icon: <path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2Z" strokeLinejoin="round" />,
  },
  {
    id: "docs",
    label: "Linked docs",
    icon: <path d="M4 1.5h5.5L12.5 4.5v10H4ZM9 1.5v3.5h3.5M6 8.5h4.5M6 11h4.5" strokeLinejoin="round" />,
  },
  {
    id: "github",
    label: "GitHub",
    icon: (
      <>
        <circle cx="4.5" cy="3.5" r="1.75" />
        <circle cx="4.5" cy="12.5" r="1.75" />
        <circle cx="11.5" cy="6" r="1.75" />
        <path d="M4.5 5.25v5.5M11.5 7.75c0 2-2 2.5-4 3l-1.5.5" />
      </>
    ),
  },
  {
    id: "history",
    label: "Status history",
    icon: (
      <>
        <circle cx="8" cy="8" r="6" />
        <path d="M8 4.5V8l2.5 1.5" />
      </>
    ),
  },
  {
    id: "dependencies",
    label: "Dependencies",
    icon: (
      <path d="M6.5 9.5 9.5 6.5M7 4.5l1.25-1.25a2.5 2.5 0 0 1 3.5 3.5L10.5 8M9 11.5l-1.25 1.25a2.5 2.5 0 0 1-3.5-3.5L5.5 8" />
    ),
  },
  {
    id: "time",
    label: "Time log",
    // An hourglass: the status history already uses a clock.
    icon: <path d="M4.5 2h7M4.5 14h7M5.5 2v2.5L8 8l2.5-3.5V2M5.5 14v-2.5L8 8l2.5 3.5V14" strokeLinejoin="round" />,
  },
]

/** Below Tailwind's md breakpoint (48rem) the side panels stack under the description. */
const NARROW = "(width < 48rem)"

/** The ids of a side panel and of its toolbar button (one window is open at a time). */
const panelId = (id: PanelId) => `panel-${id}`
const panelButtonId = (id: PanelId) => `panel-button-${id}`

export function TaskWindow({ taskId }: { taskId: string }) {
  const { workspace, status, today, error, reload, source } = useData()
  const content = useTaskContent(taskId)
  const [openPanels, setOpenPanels] = useState<PanelId[]>(["comments"])
  // Loaded only while its panel is open (most windows never need it), and again each time it opens.
  const [timeLogOpenings, setTimeLogOpenings] = useState(0)
  const timeLog = useTaskTimeLog(taskId, openPanels.includes("time") ? timeLogOpenings : 0)
  const close = useCloseWindow()
  const taskHref = useTaskHref()
  const titleId = `task-title-${taskId}`

  const task = workspace.tasks.find(t => t.id === taskId)
  const project = workspace.projects.find(p => p.id === task?.projectId)
  const byId = new Map(workspace.tasks.map(t => [t.id, t]))

  /**
   * Opens or closes a side panel. The panels come before the toolbar in the DOM, so focus follows the
   * change: into the panel just opened (Tab then walks its content), and back to the panel's toolbar
   * button when it is closed from inside, where its own close button no longer exists.
   * React has drawn the change by the next frame (a click's update is flushed at once).
   */
  const toggle = (id: PanelId, from: "toolbar" | "panel") => {
    const opening = !openPanels.includes(id)
    setOpenPanels(open => (open.includes(id) ? open.filter(p => p !== id) : [...open, id]))
    if (opening && id === "time") setTimeLogOpenings(n => n + 1)
    requestAnimationFrame(() => {
      if (opening) {
        const panel = document.getElementById(panelId(id))
        // Below md the panels sit under the description, often out of view: scroll to the one just opened.
        if (window.matchMedia(NARROW).matches) panel?.scrollIntoView({ block: "start" })
        panel?.focus({ preventScroll: window.matchMedia(NARROW).matches })
      } else if (from === "panel") {
        document.getElementById(panelButtonId(id))?.focus()
      }
    })
  }

  const closeButton = <CloseButton onClick={close} />

  // The page's own error and retry are behind the modal (inert), so the dialog shows them itself.
  // Retrying keeps ?task=, so the task opens once the load works.
  if (status === "error") {
    return (
      <div className="flex w-full items-start justify-between gap-4 p-6">
        <div role="alert">
          <h2 id={titleId} className="font-display text-lg font-semibold tracking-[-0.02em]">
            Couldn&apos;t load the task
          </h2>
          <p className="mt-1 text-sm text-red-800 dark:text-red-200">{error}</p>
          <button
            type="button"
            onClick={reload}
            className="mt-4 rounded-md bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white outline-none hover:bg-neutral-700 focus-visible:ring-2 focus-visible:ring-blue-500 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-neutral-300"
          >
            Try again
          </button>
        </div>
        {closeButton}
      </div>
    )
  }

  if (status !== "ready" || today === null) {
    return (
      <div className="w-full p-6" aria-busy="true">
        <div className="flex items-start justify-between gap-4">
          <h2 id={titleId} className="sr-only">
            Loading task
          </h2>
          <Skeleton className="h-7 w-2/3" />
          {closeButton}
        </div>
        <Skeleton className="mt-4 h-4 w-1/3" />
        <Skeleton className="mt-8 h-24 w-full" />
      </div>
    )
  }

  if (!task) return <WindowNotFound titleId={titleId} title="Task not found" closeButton={closeButton} />

  const parent = task.parentId ? byId.get(task.parentId) : undefined
  const subtasks = workspace.tasks.filter(t => t.parentId === task.id)
  // Docs belong to projects (Documents › Project), not to tasks: the panel lists the project's docs.
  const projectDocs = projectDocsOf(workspace.docs, task.projectId)

  return (
    <div className="flex h-full min-h-0 w-full">
      {/* md and up: description and panels side by side, each scrolling on its own. Narrower (phones):
          the panels stack under the description and both scroll together. */}
      <div className="flex min-w-0 flex-1 flex-col overflow-y-auto md:flex-row md:overflow-hidden">
        <article className="min-w-0 shrink-0 p-4 sm:p-6 md:flex-1 md:shrink md:overflow-y-auto">
          <header className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="text-xs text-muted">
                {project && (
                  <Link href={projectHref(project.id)} className="hover:underline">
                    {project.name}
                  </Link>
                )}
                {parent && (
                  <>
                    {" / "}
                    <TaskLink taskId={parent.id} className="hover:underline">
                      {parent.name}
                    </TaskLink>
                  </>
                )}
              </p>
              <h2
                id={titleId}
                className="mt-1 flex items-center gap-2 font-display text-xl font-semibold tracking-[-0.025em]"
              >
                <TypeIcon type={task.type} />
                {task.name}
              </h2>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {/* key: opening another task (e.g. a subtask) starts with a fresh button, no old "Copied". */}
              <CopyLinkButton key={task.id} name={task.name} notionId={task.id} demoHref={taskHref(task.id)} />
              {/* The demo has no Notion pages to open. */}
              {source === "notion" && <OpenInNotion name={task.name} notionId={task.id} />}
              {closeButton}
            </div>
          </header>

          <dl className="mt-5 grid grid-cols-[7rem_1fr] gap-x-4 gap-y-2.5 text-sm sm:grid-cols-[7rem_1fr_7rem_1fr]">
            <dt className="text-muted">Status</dt>
            <dd>
              <StatusPill status={task.status} />
            </dd>
            <dt className="text-muted">Priority</dt>
            <dd>{task.priority ? <PriorityFlag priority={task.priority} showLabel /> : <Empty />}</dd>
            <dt className="text-muted">Due</dt>
            <dd>{task.due ? <DueDate task={task} today={today} /> : <Empty />}</dd>
            <dt className="text-muted">Release</dt>
            <dd>{task.release ? <ReleaseChip release={task.release} fixedWidth={false} /> : <Empty />}</dd>
            <dt className="text-muted">Start</dt>
            <dd>{task.start ? formatDateTime(task.start) : <Empty />}</dd>
            <dt className="text-muted">Completed</dt>
            <dd>{task.completed ? formatDateTime(task.completed) : <Empty />}</dd>
            <dt className="text-muted">Time spent</dt>
            <dd>
              {task.timeSpentMin ? (
                <>
                  {formatMinutes(task.timeSpentMin)}
                  {task.timeSpentPartial && <span className="text-muted"> (may be incomplete)</span>}
                </>
              ) : (
                <Empty />
              )}
            </dd>
            <dt className="text-muted">Tags</dt>
            <dd className="flex flex-wrap gap-1">
              {task.tags.length > 0 ? task.tags.map(t => <TagChip key={t} tag={t} />) : <Empty />}
            </dd>
            <dt className="text-muted">Last edited</dt>
            <dd>{formatDateTime(task.lastEdited)}</dd>
          </dl>

          <section className="mt-6 border-t border-line pt-5" aria-label="Description">
            <TaskBody content={content} />

            {subtasks.length > 0 && (
              <div className="mt-5">
                <h3 className="text-sm font-medium">Subtasks</h3>
                <ul className="mt-2 divide-y divide-line-soft rounded-lg border border-line">
                  {subtasks.map(s => (
                    <li key={s.id}>
                      <TaskRef task={s} today={today} />
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        </article>

        {openPanels.length > 0 && (
          <div className="shrink-0 space-y-3 border-t border-line bg-page p-3 md:w-96 md:overflow-y-auto md:border-t-0 md:border-l">
            {PANELS.filter(p => openPanels.includes(p.id)).map(p => (
              <section
                key={p.id}
                id={panelId(p.id)}
                aria-label={p.label}
                // Focusable from code only: opening the panel moves focus here (see toggle).
                tabIndex={-1}
                className="scroll-mt-3 rounded-lg border border-line bg-card outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              >
                <header className="flex items-center justify-between border-b border-line-soft px-3 py-2">
                  <h3 className="text-xs font-semibold tracking-wide text-muted uppercase">{p.label}</h3>
                  <button
                    type="button"
                    onClick={() => toggle(p.id, "panel")}
                    className="rounded p-0.5 text-muted outline-none hover:text-neutral-700 focus-visible:ring-2 focus-visible:ring-blue-500 dark:hover:text-neutral-200"
                    aria-label={`Close ${p.label}`}
                  >
                    <svg
                      aria-hidden
                      viewBox="0 0 16 16"
                      className="size-3.5"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.75"
                    >
                      <path d="m4 4 8 8M12 4l-8 8" />
                    </svg>
                  </button>
                </header>
                <div className="p-3 text-sm">
                  <PanelBody id={p.id} task={task} byId={byId} content={content} docs={projectDocs} timeLog={timeLog} />
                </div>
              </section>
            ))}
          </div>
        )}
      </div>

      <div
        role="toolbar"
        aria-label="Side panels"
        aria-orientation="vertical"
        className="flex shrink-0 flex-col gap-1 rounded-r-xl border-l border-line p-1.5"
      >
        {PANELS.map(p => {
          const active = openPanels.includes(p.id)
          return (
            <button
              key={p.id}
              id={panelButtonId(p.id)}
              type="button"
              onClick={() => toggle(p.id, "toolbar")}
              aria-pressed={active}
              aria-controls={active ? panelId(p.id) : undefined}
              title={p.label}
              className={`relative rounded-md p-2 outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                active ? "bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300" : "text-muted hover:bg-hover"
              }`}
            >
              <svg
                aria-hidden
                viewBox="0 0 16 16"
                className="size-[18px]"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.4"
              >
                {p.icon}
              </svg>
              <span className="sr-only">{p.label}</span>
              <PanelCount id={p.id} task={task} content={content} docCount={projectDocs.length} />
            </button>
          )
        })}
      </div>
    </div>
  )
}

function TaskBody({ content }: { content: ContentResult }) {
  if (content.status === "loading") {
    return (
      <div aria-busy="true" aria-label="Loading the description" className="max-w-[120ch] space-y-2 text-sm">
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-5/6" />
        <Skeleton className="h-4 w-2/3" />
      </div>
    )
  }
  if (content.status === "error") {
    return (
      <div role="alert" className="text-sm text-red-700 dark:text-red-400">
        <p>Couldn&apos;t load the description: {content.error}</p>
        <button
          type="button"
          onClick={content.retry}
          className="mt-2 rounded px-2 py-0.5 font-medium outline-none hover:bg-red-50 focus-visible:ring-2 focus-visible:ring-red-500 dark:hover:bg-red-950"
        >
          Try again
        </button>
      </div>
    )
  }
  const { body, checklist, bodyTruncated, bodyReadFailed } = content.content
  const progress = checklistProgress(checklist)
  return (
    <>
      {bodyTruncated && <Truncated what={bodyReadFailed ? "unread page" : "page"} />}
      {progress && (
        <p className="mb-3 flex items-center gap-2 text-xs text-muted">
          {/* The chip says "Checklist" to assistive technology itself. */}
          <span aria-hidden>Checklist</span> <ChecklistProgress progress={progress} />
        </p>
      )}
      {body.length > 0 ? (
        <div className="max-w-[120ch] text-sm leading-6">
          <PageBody blocks={body} />
        </div>
      ) : (
        <p className="text-sm text-muted italic">No description.</p>
      )}
    </>
  )
}

function PanelCount({
  id,
  task,
  content,
  docCount,
}: {
  id: PanelId
  task: Task
  content: ContentResult
  docCount: number
}) {
  const n =
    id === "comments"
      ? content.status === "ready"
        ? discussionComments(content.content).length
        : 0
      : id === "docs"
        ? docCount
        : id === "dependencies"
          ? task.blockedBy.length + task.blocking.length
          : 0
  if (n === 0) return null
  return (
    <span className="absolute -top-0.5 -right-0.5 min-w-4 rounded-full bg-selected px-1 text-[10px] leading-4 text-neutral-700 tabular-nums dark:text-neutral-200">
      {n}
    </span>
  )
}

function PanelBody({
  id,
  task,
  byId,
  content,
  docs,
  timeLog,
}: {
  id: PanelId
  task: Task
  byId: Map<string, Task>
  content: ContentResult
  docs: Doc[]
  timeLog: TimeLogResult
}) {
  const { today } = useData()

  // Comments and the status history come from the comments, which load with the body.
  if ((id === "comments" || id === "history") && content.status !== "ready") {
    return <Muted>{content.status === "loading" ? "Loading…" : `Couldn't load the comments: ${content.error}`}</Muted>
  }

  switch (id) {
    case "comments": {
      const comments = content.status === "ready" ? discussionComments(content.content) : []
      const truncated = content.status === "ready" && content.content.commentsTruncated
      if (comments.length === 0 && !truncated) return <Muted>No comments yet.</Muted>
      return (
        <ol className="space-y-3">
          {truncated && (
            <li>
              <Truncated what="comments" />
            </li>
          )}
          {comments.map(c => (
            <li key={c.id}>
              <p className="text-xs text-muted">
                <span className="font-medium text-neutral-700 dark:text-neutral-300">{c.author}</span> ·{" "}
                {formatDateTime(c.created)}
              </p>
              {/* Long URLs break anywhere instead of running out of the panel. */}
              <p className="mt-0.5 leading-5 whitespace-pre-line wrap-break-word">
                <Rich spans={linkify(c.rich)} />
              </p>
            </li>
          ))}
        </ol>
      )
    }
    case "docs": {
      if (!task.projectId) return <Muted>This task has no project, so no docs.</Muted>
      if (docs.length === 0) return <Muted>No docs for this project.</Muted>
      const linkClass =
        "min-w-0 truncate rounded text-link underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-blue-500"
      return (
        <ul className="space-y-2">
          {docs.map(d => (
            <li key={d.id} className="flex items-center justify-between gap-2">
              {/* Opens the doc's window in place of this one: closing it shows this task again. */}
              <DocLink docId={d.id} className={linkClass}>
                {d.name}
              </DocLink>
              <DocTypeChip type={d.type} />
            </li>
          ))}
        </ul>
      )
    }
    case "github":
      return (
        <dl className="space-y-2">
          <div>
            <dt className="text-xs text-muted">Branch</dt>
            <dd>{task.branch ? <code className="text-xs">{task.branch}</code> : <Muted>No branch yet.</Muted>}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">PR link</dt>
            <dd>
              {task.prLink ? (
                <a
                  href={task.prLink}
                  target="_blank"
                  rel="noreferrer"
                  className="break-all text-link underline-offset-2 hover:underline"
                >
                  {task.prLink.replace(/^https:\/\/github\.com\//, "")}
                </a>
              ) : (
                <Muted>No PR yet.</Muted>
              )}
            </dd>
          </div>
        </dl>
      )
    case "history": {
      const changes = content.status === "ready" ? statusHistory(content.content) : []
      const truncated = content.status === "ready" && content.content.commentsTruncated
      if (changes.length === 0 && !truncated) return <Muted>No status changes recorded.</Muted>
      return (
        <ol className="space-y-2.5">
          {truncated && (
            <li>
              <Truncated what="comments" />
            </li>
          )}
          {changes.map((c, i) => (
            <li key={i}>
              <p className="flex flex-wrap items-center gap-1 text-xs">
                <span className="text-muted">{c.from}</span> → <span className="font-medium">{c.to}</span>
              </p>
              <p className="text-xs text-muted">
                {c.when} · {c.author}
              </p>
            </li>
          ))}
        </ol>
      )
    }
    case "time":
      return <TimeLogBody task={task} timeLog={timeLog} />
    case "dependencies": {
      const blockers = task.blockedBy.map(d => byId.get(d)).filter(t => t !== undefined)
      const blocking = task.blocking.map(d => byId.get(d)).filter(t => t !== undefined)
      const partial = (task.blockedByTruncated || task.blockingTruncated) && (
        <p role="note" className="text-xs text-amber-700 dark:text-amber-400">
          Notion returned only part of this task&apos;s dependencies, so this list may be incomplete. Open the task in
          Notion for the full list.
        </p>
      )
      if (blockers.length + blocking.length === 0) return partial || <Muted>No dependencies.</Muted>
      const stillBlocked = openBlockers(task, byId).length > 0
      return (
        <div className="space-y-3">
          {partial}
          {blockers.length > 0 && (
            <div>
              <h4 className="text-xs text-muted">
                Blocked by{" "}
                {stillBlocked ? (
                  <span className="font-medium text-(--danger-fg)">(still blocked)</span>
                ) : task.blockedByTruncated ? (
                  // The known blockers are done, but one Notion didn't return may still be open.
                  <span>(status unknown)</span>
                ) : (
                  <span>(all done)</span>
                )}
              </h4>
              <ul className="mt-1 -mx-2">
                {blockers.map(t => (
                  <li key={t.id}>
                    <TaskRef task={t} today={today} compact />
                  </li>
                ))}
              </ul>
            </div>
          )}
          {blocking.length > 0 && (
            <div>
              <h4 className="text-xs text-muted">Blocking</h4>
              <ul className="mt-1 -mx-2">
                {blocking.map(t => (
                  <li key={t.id}>
                    <TaskRef task={t} today={today} compact />
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )
    }
  }
}

/**
 * Try again in a side panel: the button goes away while the panel loads, so focus moves to the panel
 * itself (focusable from code, see toggle) instead of falling back to the page.
 */
function retryInPanel(retry: () => void) {
  return (e: React.MouseEvent<HTMLButtonElement>) => {
    e.currentTarget.closest<HTMLElement>("section")?.focus()
    retry()
  }
}

const retryButtonClass =
  "mt-2 rounded px-2 py-0.5 font-medium outline-none hover:bg-red-50 focus-visible:ring-2 focus-visible:ring-red-500 dark:hover:bg-red-950"

/** The task's Time log entries, newest first: when, who logged it, how long. */
function TimeLogBody({ task, timeLog }: { task: Task; timeLog: TimeLogResult }) {
  // Always in the panel, so screen readers hear the load start and end (an empty result included).
  const status = (
    <p role="status" className="sr-only">
      {timeLog.status === "loading"
        ? "Loading the time log"
        : timeLog.status === "ready"
          ? `${timeLog.log.entries.length} time ${timeLog.log.entries.length === 1 ? "entry" : "entries"}`
          : ""}
    </p>
  )
  if (timeLog.status === "loading") {
    return (
      <>
        {status}
        <p aria-hidden className="text-sm text-muted">
          Loading…
        </p>
      </>
    )
  }
  if (timeLog.status === "error") {
    return (
      <>
        {status}
        <div role="alert" className="text-sm text-red-700 dark:text-red-400">
          <p>Couldn&apos;t load the time log: {timeLog.error}</p>
          <button type="button" onClick={retryInPanel(timeLog.retry)} className={retryButtonClass}>
            Try again
          </button>
        </div>
      </>
    )
  }
  const { entries, truncated } = timeLog.log
  const notes = (
    <>
      {timeLog.refreshError !== null && (
        <div role="alert" className="mb-3 text-xs text-red-700 dark:text-red-400">
          <p>Couldn&apos;t update the time log: {timeLog.refreshError}. These entries may be out of date.</p>
          <button type="button" onClick={retryInPanel(timeLog.retry)} className={retryButtonClass}>
            Try again
          </button>
        </div>
      )}
      {truncated && <Truncated what="time log" />}
      {!truncated && task.timeSpentPartial && <Truncated what="time total" />}
    </>
  )
  if (entries.length === 0) {
    return (
      <>
        {status}
        {notes}
        <Muted>No time logged yet.</Muted>
      </>
    )
  }
  return (
    <>
      {status}
      {notes}
      <ol className="space-y-2">
        {entries.map(e => (
          <li key={e.id} className="flex items-baseline justify-between gap-3">
            <p className="min-w-0">
              <span className="block text-xs">{formatDateTime(e.start)}</span>
              <span className="block text-xs text-muted">{e.source ?? "Unknown source"}</span>
            </p>
            <span className="shrink-0 tabular-nums">{e.minutes === null ? <Empty /> : formatMinutes(e.minutes)}</span>
          </li>
        ))}
      </ol>
    </>
  )
}

/** A task inside the window: opens on top of this one, which × and Esc show again (see TaskLink). */
function TaskRef({ task, today, compact = false }: { task: Task; today?: string | null; compact?: boolean }) {
  return (
    <TaskLink
      taskId={task.id}
      className={`flex items-center gap-2 rounded-md px-2 py-1.5 text-sm outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-blue-500 ${compact ? "" : "px-3 py-2"}`}
    >
      <StatusPill status={task.status} />
      <span className={`min-w-0 flex-1 truncate ${isOpen(task) ? "" : "text-muted"}`}>{task.name}</span>
      {today && task.due && !compact && <DueDate task={task} today={today} />}
    </TaskLink>
  )
}

const TRUNCATED: Record<"page" | "unread page" | "comments" | "time log" | "time total", string> = {
  page: "This page is longer than the dashboard reads: the description and checklist are incomplete. Open the task in Notion for the rest.",
  "unread page":
    "Part of this page couldn't be read from Notion: the description and checklist are incomplete. Open the task in Notion for the rest.",
  comments:
    "This task has more comments than the dashboard reads: some comments and status changes are missing. Open the task in Notion for the rest.",
  "time log":
    "This task has more time entries than the dashboard reads: some are missing. Open the Time log in Notion for the rest.",
  "time total":
    "This task has more than 25 time entries: Notion's total may leave some out. The entries below are complete.",
}

/**
 * Said when Notion had more than a source reads (see bodyTruncated / commentsTruncated), or when a
 * read failed or ran out of time partway ("unread page", see bodyReadFailed).
 */
function Truncated({ what }: { what: keyof typeof TRUNCATED }) {
  return (
    <p className="mb-3 rounded-md bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200">
      {TRUNCATED[what]}
    </p>
  )
}

function Empty() {
  return <span className="text-muted">—</span>
}

function Muted({ children }: { children: React.ReactNode }) {
  return <p className="text-sm text-muted">{children}</p>
}
