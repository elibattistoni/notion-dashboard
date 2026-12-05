"use client"

// The project's List tab: tasks grouped by status, subtasks nested and collapsible,
// sort by priority or due date, filters (status, release, priority, tags) and "hide done".

import { useEffect, useId, useRef, useState } from "react"
import { buildListGroups, hasActiveFilters, NO_FILTERS, type ListFilters, type SortBy } from "@/lib/data/tasks"
import { PRIORITIES, RELEASES, STATUSES, TAGS } from "@/lib/data/types"
import { useData } from "./DataProvider"
import { EmptyState, SkeletonRows } from "./Skeleton"
import { Select } from "./Select"
import { StatusPill } from "./TaskBits"
import { TaskRow } from "./TaskRow"

export function TaskList({ projectId }: { projectId: string }) {
  const { workspace, status } = useData()
  const [filters, setFilters] = useState<ListFilters>(NO_FILTERS)
  const [sortBy, setSortBy] = useState<SortBy>("priority")
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set())

  const projectTasks = workspace.tasks.filter(t => t.projectId === projectId)
  const groups = buildListGroups(projectTasks, filters, sortBy)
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
        <label className="ml-1 flex items-center gap-1.5 text-sm text-ink-2">
          <input
            type="checkbox"
            checked={filters.hideDone}
            onChange={e => setFilters({ ...filters, hideDone: e.target.checked })}
            className="size-4 accent-accent"
          />
          Hide done
        </label>
        {hasActiveFilters(filters) && (
          <button
            type="button"
            onClick={() => setFilters(NO_FILTERS)}
            className="text-sm text-accent hover:text-accent-hi hover:underline"
          >
            Clear filters
          </button>
        )}
        <label className="ml-auto flex items-center gap-2 text-sm text-ink-2">
          Sort by
          <Select value={sortBy} onChange={e => setSortBy(e.target.value as SortBy)}>
            <option value="priority">Priority</option>
            <option value="due">Due date</option>
          </Select>
        </label>
      </div>

      {status === "error" ? null : status === "loading" ? (
        <SkeletonRows />
      ) : projectTasks.length === 0 ? (
        <EmptyState title="No tasks in this project yet">
          Tasks added in Notion show up here within 30 seconds.
        </EmptyState>
      ) : groups.length === 0 ? (
        <EmptyState title="No tasks match these filters">
          <button
            type="button"
            onClick={() => setFilters(NO_FILTERS)}
            className="text-accent hover:text-accent-hi hover:underline"
          >
            Clear filters
          </button>
        </EmptyState>
      ) : (
        <div className="space-y-5">
          <p className="sr-only" role="status">
            {shown} tasks shown
          </p>
          {groups.map(g => (
            <section key={g.status} aria-labelledby={`group-${g.status.replace(" ", "-")}`}>
              <h2 id={`group-${g.status.replace(" ", "-")}`} className="flex items-center gap-2">
                <StatusPill status={g.status} />
                <span className="text-xs text-muted tabular-nums">{g.rows.length}</span>
              </h2>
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
                      />
                      {hasChildren && !isCollapsed && (
                        <ul className="tree tree-nested" aria-label={`Subtasks of ${row.task.name}`}>
                          {row.children.map(c => (
                            <li key={c.id}>
                              <TaskRow task={c} tree />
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
        className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-sm outline-none focus-visible:ring-2 focus-visible:ring-accent ${
          active
            ? "border-accent-line bg-accent-bg text-accent-hi"
            : "border-line-strong text-ink-2 hover:bg-hover hover:text-ink"
        }`}
      >
        {label}
        {active && (
          <span className="rounded-full bg-accent px-1.5 text-[11px] leading-4 font-medium text-ground">
            {selected.length}
          </span>
        )}
        <svg aria-hidden viewBox="0 0 16 16" className="size-3" fill="currentColor">
          <path d="M4 6h8l-4 4.5Z" />
        </svg>
      </button>
      {open && (
        <fieldset
          id={panelId}
          className="absolute left-0 z-20 mt-1 min-w-40 rounded-xl border border-line-strong bg-panel p-1.5 shadow-lg shadow-black/50"
        >
          <legend className="sr-only">{label}</legend>
          {options.map(o => (
            <label
              key={o}
              className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-sm hover:bg-hover"
            >
              <input
                type="checkbox"
                checked={selected.includes(o)}
                onChange={e => onChange(e.target.checked ? [...selected, o] : selected.filter(s => s !== o))}
                className="size-4 accent-accent"
              />
              {o}
            </label>
          ))}
        </fieldset>
      )}
    </div>
  )
}
