"use client"

import Link from "next/link"
import { openBlockers } from "@/lib/prototype/tasks"
import type { Task } from "@/lib/prototype/types"
import { usePrototype } from "./PrototypeProvider"
import { BASE } from "./Shell"
import { ChecklistProgress, DependencyBadge, DueDate, PriorityFlag, StatusPill, TagChip, TypeIcon } from "./TaskBits"

interface TaskRowProps {
  task: Task
  /** Dimmed when the row is shown only as the parent of matching subtasks. */
  dimmed?: boolean
  /** Row inside a .tree list: starts right after the connector line. */
  tree?: boolean
  /** Leave out the status pill when the context already says the status (e.g. a chart slice). */
  hideStatus?: boolean
  /** Subtask toggle: undefined when the task has no (visible) subtasks. */
  expanded?: boolean
  subtaskCount?: number
  onToggle?: () => void
  showProject?: boolean
}

export function TaskRow({
  task,
  dimmed = false,
  tree = false,
  hideStatus = false,
  expanded,
  subtaskCount = 0,
  onToggle,
  showProject = false,
}: TaskRowProps) {
  const { workspace, today, externalChanges } = usePrototype()
  const byId = new Map(workspace.tasks.map(t => [t.id, t]))
  const changed = task.id in externalChanges
  const project = showProject ? workspace.projects.find(p => p.id === task.projectId) : undefined

  return (
    <div
      className={`group flex items-center gap-1 rounded-lg transition-colors ${
        changed
          ? "bg-blue-50/70 ring-1 ring-blue-200 dark:bg-blue-950/50 dark:ring-blue-900"
          : "hover:bg-neutral-50 dark:hover:bg-neutral-900"
      }`}
      data-testid={`row-${task.id}`}
    >
      {expanded !== undefined && (
        <span className="flex w-5 shrink-0 justify-center">
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={expanded}
            aria-label={`${expanded ? "Collapse" : "Expand"} ${subtaskCount} subtask${subtaskCount === 1 ? "" : "s"} of ${task.name}`}
            className="rounded p-0.5 text-neutral-400 outline-none hover:bg-neutral-200 hover:text-neutral-700 focus-visible:ring-2 focus-visible:ring-blue-500 dark:hover:bg-neutral-700"
          >
            <svg
              aria-hidden
              viewBox="0 0 16 16"
              className={`size-3.5 transition-transform ${expanded ? "rotate-90" : ""}`}
              fill="currentColor"
            >
              <path d="M6 3.5 11 8l-5 4.5Z" />
            </svg>
          </button>
        </span>
      )}
      <Link
        href={`${BASE}/tasks/${task.id}`}
        scroll={false}
        className={`flex min-w-0 flex-1 items-center gap-3 rounded-lg py-2 pr-2 outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${tree || expanded !== undefined ? "pl-1" : "pl-2"}`}
      >
        {!hideStatus && <StatusPill status={task.status} />}
        <span className={`flex min-w-0 flex-1 items-center gap-1.5 ${dimmed ? "text-neutral-400" : ""}`}>
          <TypeIcon type={task.type} />
          <span className="truncate text-sm">{task.name}</span>
          {expanded === false && subtaskCount > 0 && (
            <span className="shrink-0 text-xs text-neutral-400">
              {subtaskCount} subtask{subtaskCount === 1 ? "" : "s"}
            </span>
          )}
          {task.tags.map(t => (
            <span key={t} className="hidden shrink-0 sm:inline">
              <TagChip tag={t} />
            </span>
          ))}
          {project && <span className="shrink-0 truncate text-xs text-neutral-400">{project.name}</span>}
          {changed && (
            <span className="shrink-0 rounded-full bg-blue-600 px-1.5 text-[10px] leading-4 font-medium text-white">
              changed
            </span>
          )}
        </span>
        <span className="flex shrink-0 items-center gap-3">
          <DependencyBadge blockedByOpen={openBlockers(task, byId).length} blockingCount={task.blocking.length} />
          <ChecklistProgress task={task} />
          <DueDate task={task} today={today} />
          <PriorityFlag priority={task.priority} />
        </span>
      </Link>
    </div>
  )
}
