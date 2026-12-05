// Small pieces of a task row, shared by the list, the dashboard and the task window.

import { formatDay, relativeDay } from "@/lib/data/format"
import { isOpen, isOverdue } from "@/lib/data/tasks"
import type { ChecklistProgress as Progress, DocType, Priority, Release, Status, Task } from "@/lib/data/types"

/**
 * Pill, dot and chart colour per status (tokens in globals.css). The chart slice, its legend dot and
 * the pill's dot are the same colour, so a slice always matches its pills.
 */
export const STATUS_STYLE: Record<Status, { pill: string; dot: string; chart: string }> = {
  todo: {
    pill: "bg-raised text-ink-2 ring-line-strong",
    dot: "bg-faint",
    chart: "var(--color-faint)",
  },
  "in progress": {
    pill: "bg-accent-bg text-accent-hi ring-accent-line",
    dot: "bg-accent",
    chart: "var(--color-accent)",
  },
  done: {
    pill: "bg-done-bg text-done-fg ring-done-line",
    dot: "bg-done",
    chart: "var(--color-done)",
  },
  merged: {
    pill: "bg-merged-bg text-merged-fg ring-merged-line",
    dot: "bg-merged",
    chart: "var(--color-merged)",
  },
  released: {
    pill: "bg-released-bg text-released-fg ring-released-line",
    dot: "bg-released",
    chart: "var(--color-released)",
  },
  retired: {
    pill: "bg-transparent text-muted ring-line-strong line-through",
    dot: "bg-retired",
    chart: "var(--color-retired)",
  },
}

export function StatusPill({ status }: { status: Status }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap ring-1 ring-inset ${STATUS_STYLE[status].pill}`}
    >
      <span aria-hidden className={`size-1.5 rounded-full ${STATUS_STYLE[status].dot}`} />
      {status}
    </span>
  )
}

const PRIORITY_COLOR: Record<Priority, string> = {
  urgent: "text-danger",
  high: "text-warn",
  normal: "text-info",
  low: "text-low",
}

export function PriorityFlag({ priority, showLabel = false }: { priority: Priority | null; showLabel?: boolean }) {
  if (!priority) return <span className="inline-block w-4" aria-label="No priority" />
  return (
    <span
      className={`inline-flex items-center gap-1 text-xs ${PRIORITY_COLOR[priority]}`}
      title={`Priority: ${priority}`}
    >
      <svg aria-hidden viewBox="0 0 16 16" className="size-4" fill="currentColor">
        <path d="M3 1.75a.75.75 0 0 1 1.5 0V2h7.69a.75.75 0 0 1 .6 1.2L11 5.75l1.79 2.55a.75.75 0 0 1-.6 1.2H4.5v4.75a.75.75 0 0 1-1.5 0Z" />
      </svg>
      {showLabel ? (
        <span className="text-ink-2">{priority}</span>
      ) : (
        <span className="sr-only">Priority: {priority}</span>
      )}
    </span>
  )
}

export function DueDate({ task, today }: { task: Pick<Task, "due" | "status">; today: string }) {
  if (!task.due) return null
  const overdue = isOverdue(task, today)
  const year = Number(today.slice(0, 4))
  const dueToday = isOpen(task) && task.due === today
  return (
    <span
      className={`inline-flex items-center gap-1 text-xs whitespace-nowrap ${
        overdue
          ? "rounded bg-danger-bg px-1.5 py-0.5 font-medium text-danger-fg"
          : dueToday
            ? "font-medium text-warn-fg"
            : "text-muted"
      }`}
      title={`Due ${relativeDay(task.due, today)}`}
    >
      <svg aria-hidden viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="1.5">
        <rect x="2" y="3" width="12" height="11" rx="2" />
        <path d="M2 6.5h12M5.5 1.5v3M10.5 1.5v3" />
      </svg>
      {overdue && <span className="sr-only">Overdue:</span>}
      {formatDay(task.due, year)}
    </span>
  )
}

export function ChecklistProgress({ progress }: { progress: Progress | null }) {
  if (!progress) return null
  const complete = progress.done === progress.total
  return (
    <span
      className={`inline-flex items-center gap-1 text-xs tabular-nums ${complete ? "text-done" : "text-muted"}`}
      title={`Checklist: ${progress.done} of ${progress.total} done`}
    >
      <svg aria-hidden viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="1.5">
        <rect x="2" y="2" width="12" height="12" rx="3" />
        <path d="m5 8 2 2 4-4" />
      </svg>
      <span className="sr-only">Checklist</span>
      {progress.done}/{progress.total}
    </span>
  )
}

/**
 * Orange-red "blocked" when a task it depends on is still open; grey "Blocked?" when none of the known
 * blockers is open but Notion returned only part of the list; orange "blocking N" (N+ when partial).
 */
export function DependencyBadge({
  blockedByOpen,
  blockingCount,
  blockedByPartial = false,
  blockingPartial = false,
}: {
  blockedByOpen: number
  blockingCount: number
  blockedByPartial?: boolean
  blockingPartial?: boolean
}) {
  const blockingLabel = `${blockingCount}${blockingPartial ? "+" : ""}`
  return (
    <>
      {blockedByOpen === 0 && blockedByPartial && (
        <span
          className="inline-flex items-center gap-1 rounded bg-raised px-1.5 py-0.5 text-xs font-medium text-ink-2"
          title="Notion returned only part of the blockers: this task may still be blocked"
        >
          Blocked?
        </span>
      )}
      {blockedByOpen > 0 && (
        <span
          className="inline-flex items-center gap-1 rounded bg-danger-bg px-1.5 py-0.5 text-xs font-medium text-danger-fg"
          title={`Blocked by ${blockedByOpen} open task${blockedByOpen === 1 ? "" : "s"}`}
        >
          <svg
            aria-hidden
            viewBox="0 0 16 16"
            className="size-3.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
          >
            <circle cx="8" cy="8" r="6" />
            <path d="m3.8 12.2 8.4-8.4" />
          </svg>
          Blocked
        </span>
      )}
      {blockingCount > 0 && (
        <span
          className="inline-flex items-center gap-1 text-xs text-warn"
          title={`Blocking ${blockingLabel} task${blockingCount === 1 && !blockingPartial ? "" : "s"}`}
        >
          <svg
            aria-hidden
            viewBox="0 0 16 16"
            className="size-3.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
          >
            <path d="M8 2v8M4.5 6.5 8 10l3.5-3.5M3 14h10" />
          </svg>
          Blocking {blockingLabel}
        </span>
      )}
    </>
  )
}

/**
 * The task's release (e.g. R0.1) with a thin border. In list rows it has a fixed width so the
 * columns line up, and an empty slot of the same width when the task has no release.
 */
export function ReleaseChip({ release, fixedWidth = true }: { release: Release | null; fixedWidth?: boolean }) {
  if (!release) return fixedWidth ? <span aria-hidden className="inline-block w-11" /> : null
  return (
    <span
      className={`inline-block rounded border border-line-strong py-0.5 text-center text-[11px] text-ink-2 tabular-nums ${fixedWidth ? "w-11" : "px-1.5"}`}
      title={`Release ${release}`}
    >
      <span className="sr-only">Release </span>
      {release}
    </span>
  )
}

export function TagChip({ tag }: { tag: string }) {
  return <span className="rounded bg-raised px-1.5 py-0.5 text-xs text-ink-2">#{tag}</span>
}

export function DocTypeChip({ type }: { type: DocType | null }) {
  if (!type) return null
  return (
    <span className="shrink-0 rounded-full border border-line-strong px-2 py-0.5 text-[11px] text-ink-2">{type}</span>
  )
}

export function TypeIcon({ type }: { type: Task["type"] }) {
  if (type === "task") return null
  return type === "bug" ? (
    <span className="text-xs text-bug" title="Bug">
      <svg aria-hidden viewBox="0 0 16 16" className="inline size-3.5" fill="currentColor">
        <path d="M8 3a3 3 0 0 1 3 3v.5h1.25a.75.75 0 0 1 0 1.5H11v1h1.25a.75.75 0 0 1 0 1.5H11A3 3 0 0 1 5 10.5H3.75a.75.75 0 0 1 0-1.5H5V8H3.75a.75.75 0 0 1 0-1.5H5V6a3 3 0 0 1 3-3Z" />
      </svg>
      <span className="sr-only">Bug</span>
    </span>
  ) : (
    <span className="text-xs text-ink" title="Milestone">
      <svg aria-hidden viewBox="0 0 16 16" className="inline size-3.5" fill="currentColor">
        <path d="M8 1.5 14.5 8 8 14.5 1.5 8Z" />
      </svg>
      <span className="sr-only">Milestone</span>
    </span>
  )
}
