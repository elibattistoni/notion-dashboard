"use client"

// The project's List tab: tasks grouped by status, subtasks nested and collapsible,
// sort by priority, due date or creation date (either way round), filters (status, release, priority,
// tags) and "hide done".

import { useEffect, useId, useRef, useState } from "react"
import {
  buildListGroups,
  DEFAULT_DIRECTION,
  hasActiveFilters,
  NO_FILTERS,
  type ListFilters,
  type SortBy,
  type SortDirection,
} from "@/lib/data/tasks"
import { PRIORITIES, RELEASES, STATUSES, TAGS } from "@/lib/data/types"
import { useData } from "./DataProvider"
import { EmptyState, SkeletonRows } from "./Skeleton"
import { Select } from "./Select"
import { StatusPill } from "./TaskBits"
import { TaskRow } from "./TaskRow"

/** What comes first in each sort and direction, for the direction button's name. */
const FIRST: Record<SortBy, Record<SortDirection, string>> = {
  priority: { ascending: "low priority first", descending: "urgent first" },
  due: { ascending: "earliest first", descending: "latest first" },
  created: { ascending: "oldest first", descending: "newest first" },
}

export function TaskList({ projectId }: { projectId: string }) {
  const { workspace, status } = useData()
  const [filters, setFilters] = useState<ListFilters>(NO_FILTERS)
  const [sortBy, setSortBy] = useState<SortBy>("priority")
  const [direction, setDirection] = useState<SortDirection>(DEFAULT_DIRECTION.priority)
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set())

  const projectTasks = workspace.tasks.filter(t => t.projectId === projectId)
  const groups = buildListGroups(projectTasks, filters, sortBy, direction)
  const shown = groups.reduce((n, g) => n + g.rows.reduce((m, r) => m + 1 + r.children.length, 0), 0)

  const toggle = (id: string) =>
    setCollapsed(c => {
      const next = new Set(c)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 pb-4" role="toolbar" aria-label="Filters and sorting">
        <MultiSelect
          label="Status"
          options={STATUSES}
          selected={filters.statuses}
          onChange={statuses => setFilters({ ...filters, statuses })}
        />
        <MultiSelect
          label="Release"
          options={RELEASES}
          selected={filters.releases}
          onChange={releases => setFilters({ ...filters, releases })}
        />
        <MultiSelect
          label="Priority"
          options={PRIORITIES}
          selected={filters.priorities}
          onChange={priorities => setFilters({ ...filters, priorities })}
        />
        <MultiSelect
          label="Tags"
          options={TAGS}
          selected={filters.tags}
          onChange={tags => setFilters({ ...filters, tags })}
        />
        <label className="ml-1 flex items-center gap-1.5 text-sm text-neutral-700 dark:text-neutral-300">
          <input
            type="checkbox"
            checked={filters.hideDone}
            onChange={e => setFilters({ ...filters, hideDone: e.target.checked })}
            className="size-4 accent-blue-600"
          />
          Hide done
        </label>
        {hasActiveFilters(filters) && (
          <button type="button" onClick={() => setFilters(NO_FILTERS)} className="text-sm text-link hover:underline">
            Clear filters
          </button>
        )}
        <div className="ml-auto flex items-center gap-1">
          <label className="flex items-center gap-2 text-sm text-neutral-600 dark:text-neutral-400">
            Sort by
            <Select
              value={sortBy}
              onChange={e => {
                const next = e.target.value as SortBy
                setSortBy(next)
                setDirection(DEFAULT_DIRECTION[next])
              }}
            >
              <option value="priority">Priority</option>
              <option value="due">Due date</option>
              <option value="created">Created at</option>
            </Select>
          </label>
          <DirectionButton sortBy={sortBy} direction={direction} onChange={setDirection} />
        </div>
      </div>

      {status === "error" ? null : status === "loading" ? (
        <SkeletonRows />
      ) : projectTasks.length === 0 ? (
        <EmptyState title="No tasks in this project yet">
          Tasks added in Notion show up here when you come back to this window, or press ⌘R.
        </EmptyState>
      ) : groups.length === 0 ? (
        <EmptyState title="No tasks match these filters">
          <button type="button" onClick={() => setFilters(NO_FILTERS)} className="text-link hover:underline">
            Clear filters
          </button>
        </EmptyState>
      ) : (
        <div className="@container/list space-y-5">
          <p className="sr-only" role="status">
            {shown} tasks shown
          </p>
          {groups.map((g, i) => (
            <section key={g.status} aria-labelledby={`group-${g.status.replace(" ", "-")}`}>
              <div className="flex items-center justify-between">
                <h2 id={`group-${g.status.replace(" ", "-")}`} className="flex items-center gap-2">
                  <StatusPill status={g.status} />
                  <span className="text-xs text-muted tabular-nums">{g.rows.length}</span>
                </h2>
                {/* The column's heading, once. Hidden from screen readers: every row's date says it. The
                    right padding is what a row has after the column: priority, its padding, copy button. */}
                {i === 0 && (
                  <span aria-hidden className="hidden pr-17 text-xs text-muted @4xl/list:block">
                    Created at
                  </span>
                )}
              </div>
              {/* .tree draws the connector lines (globals.css). */}
              <ul className="tree">
                {g.rows.map(row => {
                  const isCollapsed = collapsed.has(row.task.id)
                  const hasChildren = row.children.length > 0
                  return (
                    <li key={row.task.id}>
                      <TaskRow
                        task={row.task}
                        dimmed={!row.matches}
                        expanded={hasChildren ? !isCollapsed : undefined}
                        subtaskCount={row.children.length}
                        onToggle={() => toggle(row.task.id)}
                        tree
                        showCreated
                      />
                      {hasChildren && !isCollapsed && (
                        <ul className="tree tree-nested" aria-label={`Subtasks of ${row.task.name}`}>
                          {row.children.map(c => (
                            <li key={c.id}>
                              <TaskRow task={c} tree showCreated />
                            </li>
                          ))}
                        </ul>
                      )}
                    </li>
                  )
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  )
}

/** Turns the sort around. The arrow points up for ascending, down for descending. */
function DirectionButton({
  sortBy,
  direction,
  onChange,
}: {
  sortBy: SortBy
  direction: SortDirection
  onChange: (next: SortDirection) => void
}) {
  const other = direction === "ascending" ? "descending" : "ascending"
  return (
    <button
      type="button"
      onClick={() => onChange(other)}
      aria-label={`Sort order: ${direction}, ${FIRST[sortBy][direction]}`}
      title={`Sorted ${direction}: ${FIRST[sortBy][direction]}. Click for ${other}.`}
      className="rounded-md p-1.5 text-muted outline-none hover:bg-hover hover:text-neutral-900 focus-visible:ring-2 focus-visible:ring-blue-500 dark:hover:text-neutral-50"
    >
      <svg
        aria-hidden
        viewBox="0 0 16 16"
        className="size-4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d={direction === "ascending" ? "M8 13V3M4 7l4-4 4 4" : "M8 3v10M4 9l4 4 4-4"} />
      </svg>
    </button>
  )
}

function MultiSelect<T extends string>({
  label,
  options,
  selected,
  onChange,
}: {
  label: string
  options: readonly T[]
  selected: T[]
  onChange: (next: T[]) => void
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const panelId = useId()

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener("mousedown", onDown)
    return () => document.removeEventListener("mousedown", onDown)
  }, [open])

  const active = selected.length > 0
  return (
    <div
      ref={ref}
      className="relative"
      onKeyDown={e => {
        if (e.key === "Escape" && open) {
          e.stopPropagation()
          setOpen(false)
          buttonRef.current?.focus()
        }
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen(o => !o)}
        className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-sm outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
          active
            ? "border-blue-300 bg-blue-50 text-blue-800 dark:border-blue-800 dark:bg-blue-950 dark:text-blue-200"
            : "border-line bg-card text-neutral-700 hover:bg-hover dark:text-neutral-300"
        }`}
      >
        {label}
        {active && (
          <span className="rounded-full bg-blue-600 px-1.5 text-[11px] leading-4 text-white">{selected.length}</span>
        )}
        <svg aria-hidden viewBox="0 0 16 16" className="size-3" fill="currentColor">
          <path d="M4 6h8l-4 4.5Z" />
        </svg>
      </button>
      {open && (
        <fieldset
          id={panelId}
          className="absolute left-0 z-20 mt-1 min-w-40 rounded-lg border border-line bg-card p-1.5 shadow-lg"
        >
          <legend className="sr-only">{label}</legend>
          {options.map(o => (
            <label key={o} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-sm hover:bg-hover">
              <input
                type="checkbox"
                checked={selected.includes(o)}
                onChange={e => onChange(e.target.checked ? [...selected, o] : selected.filter(s => s !== o))}
                className="size-4 accent-blue-600"
              />
              {o}
            </label>
          ))}
        </fieldset>
      )}
    </div>
  )
}
