"use client"

// The task window: description, checklist and properties, plus side panels toggled by the icons
// on its right edge (comments, linked docs, GitHub, status history, dependencies).
// Rendered inside the modal (soft navigation) or as a full page (reload or direct link).

import Link from "next/link"
import { createContext, useContext, useState } from "react"
import { formatDateTime, toLocalISO } from "@/lib/prototype/format"
import { discussionComments, isOpen, openBlockers, statusHistory } from "@/lib/prototype/tasks"
import type { Task } from "@/lib/prototype/types"
import { useCloseModal } from "./Modal"
import { usePrototype } from "./PrototypeProvider"
import { BASE } from "./Shell"
import { Skeleton } from "./Skeleton"
import { ChecklistProgress, DocTypeChip, DueDate, PriorityFlag, StatusPill, TagChip, TypeIcon } from "./TaskBits"

/**
 * True inside the modal. Task links there replace the history entry instead of adding one, so ×, Esc
 * and the backdrop always go back to the page that opened the modal, not through every task followed.
 */
const InModal = createContext(false)

export type PanelId = "comments" | "docs" | "github" | "history" | "dependencies"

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
]

export function TaskWindow({ taskId, variant }: { taskId: string; variant: "modal" | "page" }) {
  const { workspace, mode, today, externalChanges, dismissChange } = usePrototype()
  const [openPanels, setOpenPanels] = useState<PanelId[]>(["comments"])
  const close = useCloseModal()
  const titleId = `task-title-${taskId}`

  const task = workspace.tasks.find(t => t.id === taskId)
  const project = workspace.projects.find(p => p.id === task?.projectId)
  const byId = new Map(workspace.tasks.map(t => [t.id, t]))

  const toggle = (id: PanelId) =>
    setOpenPanels(open => (open.includes(id) ? open.filter(p => p !== id) : [...open, id]))

  const closeButton =
    variant === "modal" ? (
      <button
        type="button"
        onClick={close}
        className="rounded-md p-1.5 text-neutral-500 outline-none hover:bg-neutral-100 focus-visible:ring-2 focus-visible:ring-blue-500 dark:hover:bg-neutral-800"
        aria-label="Close (Esc)"
        title="Close (Esc)"
      >
        <svg aria-hidden viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.75">
          <path d="m4 4 8 8M12 4l-8 8" />
        </svg>
      </button>
    ) : null

  if (mode === "loading") {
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

  if (!task) {
    return (
      <div className="flex items-start justify-between gap-4 p-6">
        <div>
          <h2 id={titleId} className="text-lg font-semibold">
            Task not found
          </h2>
          <p className="mt-1 text-sm text-neutral-500">It may have been deleted or moved in Notion.</p>
        </div>
        {closeButton}
      </div>
    )
  }

  const change = externalChanges[task.id]
  const parent = task.parentId ? byId.get(task.parentId) : undefined
  const subtasks = workspace.tasks.filter(t => t.parentId === task.id)

  return (
    <InModal value={variant === "modal"}>
      <div className="flex h-full min-h-0 w-full">
        <article className="min-w-0 flex-1 overflow-y-auto p-6">
          <header className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="text-xs text-neutral-500">
                {project && (
                  <Link href={`${BASE}/projects/${project.id}`} className="hover:underline">
                    {project.name}
                  </Link>
                )}
                {parent && (
                  <>
                    {" / "}
                    <Link href={`${BASE}/tasks/${parent.id}`} replace={variant === "modal"} className="hover:underline">
                      {parent.name}
                    </Link>
                  </>
                )}
              </p>
              <h2 id={titleId} className="mt-1 flex items-center gap-2 text-xl font-semibold">
                <TypeIcon type={task.type} />
                {task.name}
              </h2>
            </div>
            {closeButton}
          </header>

          {change && (
            <div
              role="status"
              className="mt-4 flex items-start justify-between gap-3 rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900 dark:border-blue-900 dark:bg-blue-950 dark:text-blue-100"
            >
              <p>
                <span className="font-medium">
                  Changed in Notion at {toLocalISO(new Date(change.at)).slice(11, 16)}
                </span>{" "}
                by {change.author}:{" "}
                {change.changes.map((c, i) => (
                  <span key={c.field}>
                    {i > 0 && ", "}
                    {c.field} <span className="line-through opacity-70">{c.from}</span> → <strong>{c.to}</strong>
                  </span>
                ))}
                . The window already shows the new version.
              </p>
              <button
                type="button"
                onClick={() => dismissChange(task.id)}
                className="shrink-0 rounded px-2 py-0.5 text-xs font-medium hover:bg-blue-100 dark:hover:bg-blue-900"
              >
                Got it
              </button>
            </div>
          )}

          <dl className="mt-5 grid grid-cols-[7rem_1fr] gap-x-4 gap-y-2.5 text-sm sm:grid-cols-[7rem_1fr_7rem_1fr]">
            <dt className="text-neutral-500">Status</dt>
            <dd>
              <StatusPill status={task.status} />
            </dd>
            <dt className="text-neutral-500">Priority</dt>
            <dd>{task.priority ? <PriorityFlag priority={task.priority} showLabel /> : <Empty />}</dd>
            <dt className="text-neutral-500">Due</dt>
            <dd>{task.due ? <DueDate task={task} today={today} /> : <Empty />}</dd>
            <dt className="text-neutral-500">Release</dt>
            <dd>{task.release ?? <Empty />}</dd>
            <dt className="text-neutral-500">Start</dt>
            <dd>{task.start ? formatDateTime(task.start) : <Empty />}</dd>
            <dt className="text-neutral-500">Completed</dt>
            <dd>{task.completed ? formatDateTime(task.completed) : <Empty />}</dd>
            <dt className="text-neutral-500">Tags</dt>
            <dd className="flex flex-wrap gap-1">
              {task.tags.length > 0 ? task.tags.map(t => <TagChip key={t} tag={t} />) : <Empty />}
            </dd>
            <dt className="text-neutral-500">Last edited</dt>
            <dd>{formatDateTime(task.lastEdited)}</dd>
          </dl>

          <section className="mt-6 border-t border-neutral-200 pt-5 dark:border-neutral-800" aria-label="Description">
            {task.description.length > 0 ? (
              <div className="max-w-prose space-y-3 text-sm leading-6">
                {task.description.map((p, i) => (
                  <p key={i}>{p}</p>
                ))}
              </div>
            ) : (
              <p className="text-sm text-neutral-400 italic">No description.</p>
            )}

            {task.checklist.length > 0 && (
              <div className="mt-5">
                <h3 className="flex items-center gap-2 text-sm font-medium">
                  Checklist <ChecklistProgress task={task} />
                </h3>
                <ul className="mt-2 space-y-1.5">
                  {task.checklist.map((item, i) => (
                    <li key={i}>
                      {/* The label names the checkbox, so assistive technology reads text and state together. */}
                      <label className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          checked={item.checked}
                          readOnly
                          disabled
                          className="size-4 accent-blue-600"
                        />
                        <span className={item.checked ? "text-neutral-500 line-through" : ""}>{item.text}</span>
                      </label>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {subtasks.length > 0 && (
              <div className="mt-5">
                <h3 className="text-sm font-medium">Subtasks</h3>
                <ul className="mt-2 divide-y divide-neutral-100 rounded-lg border border-neutral-200 dark:divide-neutral-800 dark:border-neutral-800">
                  {subtasks.map(s => (
                    <li key={s.id}>
                      <TaskLink task={s} />
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        </article>

        {openPanels.length > 0 && (
          <div className="w-96 shrink-0 space-y-3 overflow-y-auto border-l border-neutral-200 bg-neutral-50/60 p-3 dark:border-neutral-800 dark:bg-neutral-950/40">
            {PANELS.filter(p => openPanels.includes(p.id)).map(p => (
              <section
                key={p.id}
                id={`panel-${p.id}`}
                aria-label={p.label}
                className="rounded-lg border border-neutral-200 bg-white dark:border-neutral-800 dark:bg-neutral-900"
              >
                <header className="flex items-center justify-between border-b border-neutral-100 px-3 py-2 dark:border-neutral-800">
                  <h3 className="text-xs font-semibold tracking-wide text-neutral-500 uppercase">{p.label}</h3>
                  <button
                    type="button"
                    onClick={() => toggle(p.id)}
                    className="rounded p-0.5 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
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
                  <PanelBody id={p.id} task={task} byId={byId} />
                </div>
              </section>
            ))}
          </div>
        )}

        <div
          role="toolbar"
          aria-label="Side panels"
          aria-orientation="vertical"
          className="flex shrink-0 flex-col gap-1 rounded-r-xl border-l border-neutral-200 p-1.5 dark:border-neutral-800"
        >
          {PANELS.map(p => {
            const active = openPanels.includes(p.id)
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => toggle(p.id)}
                aria-pressed={active}
                aria-controls={active ? `panel-${p.id}` : undefined}
                title={p.label}
                className={`relative rounded-md p-2 outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                  active
                    ? "bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300"
                    : "text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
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
                <PanelCount id={p.id} task={task} />
              </button>
            )
          })}
        </div>
      </div>
    </InModal>
  )
}

function PanelCount({ id, task }: { id: PanelId; task: Task }) {
  const n =
    id === "comments"
      ? discussionComments(task).length
      : id === "docs"
        ? task.docIds.length
        : id === "dependencies"
          ? task.blockedBy.length + task.blocking.length
          : 0
  if (n === 0) return null
  return (
    <span className="absolute -top-0.5 -right-0.5 min-w-4 rounded-full bg-neutral-200 px-1 text-[10px] leading-4 text-neutral-700 tabular-nums dark:bg-neutral-700 dark:text-neutral-200">
      {n}
    </span>
  )
}

function PanelBody({ id, task, byId }: { id: PanelId; task: Task; byId: Map<string, Task> }) {
  const { workspace, today } = usePrototype()

  switch (id) {
    case "comments": {
      const comments = discussionComments(task)
      if (comments.length === 0) return <Muted>No comments yet.</Muted>
      return (
        <ol className="space-y-3">
          {comments.map(c => (
            <li key={c.id}>
              <p className="text-xs text-neutral-500">
                <span className="font-medium text-neutral-700 dark:text-neutral-300">{c.author}</span> ·{" "}
                {formatDateTime(c.created)}
              </p>
              <p className="mt-0.5 leading-5">{c.text}</p>
            </li>
          ))}
        </ol>
      )
    }
    case "docs": {
      const docs = task.docIds.map(d => workspace.docs.find(x => x.id === d)).filter(d => d !== undefined)
      if (docs.length === 0) return <Muted>No linked docs.</Muted>
      return (
        <ul className="space-y-2">
          {docs.map(d => (
            <li key={d.id} className="flex items-center justify-between gap-2">
              <span className="truncate">{d.name}</span>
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
            <dt className="text-xs text-neutral-500">Branch</dt>
            <dd>{task.branch ? <code className="text-xs">{task.branch}</code> : <Muted>No branch yet.</Muted>}</dd>
          </div>
          <div>
            <dt className="text-xs text-neutral-500">PR link</dt>
            <dd>
              {task.prLink ? (
                <a
                  href={task.prLink}
                  target="_blank"
                  rel="noreferrer"
                  className="break-all text-blue-700 underline-offset-2 hover:underline dark:text-blue-400"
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
      const changes = statusHistory(task)
      if (changes.length === 0) return <Muted>No status changes recorded.</Muted>
      return (
        <ol className="space-y-2.5">
          {changes.map((c, i) => (
            <li key={i}>
              <p className="flex flex-wrap items-center gap-1 text-xs">
                <span className="text-neutral-500">{c.from}</span> → <span className="font-medium">{c.to}</span>
              </p>
              <p className="text-xs text-neutral-500">
                {c.when} · {c.author}
              </p>
            </li>
          ))}
        </ol>
      )
    }
    case "dependencies": {
      const blockers = task.blockedBy.map(d => byId.get(d)).filter(t => t !== undefined)
      const blocking = task.blocking.map(d => byId.get(d)).filter(t => t !== undefined)
      if (blockers.length + blocking.length === 0) return <Muted>No dependencies.</Muted>
      const stillBlocked = openBlockers(task, byId).length > 0
      return (
        <div className="space-y-3">
          {blockers.length > 0 && (
            <div>
              <h4 className="text-xs text-neutral-500">
                Blocked by{" "}
                {stillBlocked ? (
                  <span className="font-medium text-red-700 dark:text-red-400">(still blocked)</span>
                ) : (
                  <span>(all done)</span>
                )}
              </h4>
              <ul className="mt-1 -mx-2">
                {blockers.map(t => (
                  <li key={t.id}>
                    <TaskLink task={t} today={today} compact />
                  </li>
                ))}
              </ul>
            </div>
          )}
          {blocking.length > 0 && (
            <div>
              <h4 className="text-xs text-neutral-500">Blocking</h4>
              <ul className="mt-1 -mx-2">
                {blocking.map(t => (
                  <li key={t.id}>
                    <TaskLink task={t} today={today} compact />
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

function TaskLink({ task, today, compact = false }: { task: Task; today?: string; compact?: boolean }) {
  const inModal = useContext(InModal)
  return (
    <Link
      href={`${BASE}/tasks/${task.id}`}
      replace={inModal}
      className={`flex items-center gap-2 rounded-md px-2 py-1.5 text-sm outline-none hover:bg-neutral-100 focus-visible:ring-2 focus-visible:ring-blue-500 dark:hover:bg-neutral-800 ${compact ? "" : "px-3 py-2"}`}
    >
      <StatusPill status={task.status} />
      <span className={`min-w-0 flex-1 truncate ${isOpen(task) ? "" : "text-neutral-500"}`}>{task.name}</span>
      {today && task.due && !compact && <DueDate task={task} today={today} />}
    </Link>
  )
}

function Empty() {
  return <span className="text-neutral-400">—</span>
}

function Muted({ children }: { children: React.ReactNode }) {
  return <p className="text-sm text-neutral-400">{children}</p>
}
