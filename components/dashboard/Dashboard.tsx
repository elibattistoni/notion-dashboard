"use client"

// Dashboard home: filter by one project or all, tasks-by-status chart (clicking a slice lists those
// tasks in the panel next to it), "High priority" and "Due soon" (overdue + next 7 days).

import { useState } from "react"
import { dueSoon, highPriority, isOverdue, statusCounts } from "@/lib/data/tasks"
import type { Status, Task } from "@/lib/data/types"
import { useData } from "./DataProvider"
import { Select } from "./Select"
import { EmptyState, Skeleton, SkeletonRows } from "./Skeleton"
import { STATUS_STYLE, StatusPill } from "./TaskBits"
import { TaskRow } from "./TaskRow"

export function Dashboard() {
  const { workspace, status, today } = useData()
  const [chosenProjectId, setProjectId] = useState<string>("all")
  const [selected, setSelected] = useState<Status | null>(null)
  // A project that is gone (trashed in Notion while the page is open) falls back to all projects, in
  // the menu and in the lists alike: otherwise the menu shows "All projects" while the lists stay empty.
  const projectId = workspace.projects.some(p => p.id === chosenProjectId) ? chosenProjectId : "all"

  const tasks = projectId === "all" ? workspace.tasks : workspace.tasks.filter(t => t.projectId === projectId)
  const counts = statusCounts(tasks)
  // A slice that no longer has tasks (after a filter change) is no longer selected.
  const selectedStatus = selected && counts.some(c => c.status === selected) ? selected : null

  // Keep the open status only if the new project has tasks with it; otherwise clear it, so it
  // doesn't reopen by itself when switching back to a project that has it.
  const changeProject = (id: string) => {
    const next = id === "all" ? workspace.tasks : workspace.tasks.filter(t => t.projectId === id)
    if (selected && !next.some(t => t.status === selected)) setSelected(null)
    setProjectId(id)
  }
  const sliceTasks = selectedStatus ? tasks.filter(t => t.status === selectedStatus) : []
  const high = highPriority(tasks)
  const soon = today ? dueSoon(tasks, today) : []
  const overdue = today ? soon.filter(t => isOverdue(t, today)) : []
  const upcoming = today ? soon.filter(t => !isOverdue(t, today)) : []
  const showProject = projectId === "all"

  return (
    <div>
      <header className="mt-1.5 mb-8 flex flex-wrap items-center justify-between gap-4">
        <h1 className="font-display text-5xl leading-none font-extrabold tracking-[0.01em] uppercase">Dashboard</h1>
        <label className="flex items-center gap-2.5 text-sm text-ink-2">
          Project
          <Select value={projectId} onChange={e => changeProject(e.target.value)}>
            <option value="all">All projects</option>
            {workspace.projects.map(p => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        </label>
      </header>

      {status === "error" ? null : status === "loading" ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Tasks by status">
            <div className="flex items-center gap-6">
              <Skeleton className="size-44 rounded-full" />
              <div className="flex-1 space-y-2">
                {[0, 1, 2, 3].map(i => (
                  <Skeleton key={i} className="h-4 w-3/4" />
                ))}
              </div>
            </div>
          </Card>
          <Card title="High priority">
            <SkeletonRows rows={4} />
          </Card>
        </div>
      ) : tasks.length === 0 ? (
        <EmptyState title={projectId === "all" ? "No tasks yet" : "No tasks in this project yet"}>
          Tasks from the Work Hub Tasks database show up here.
        </EmptyState>
      ) : (
        <div className="space-y-4">
          <Card title="Tasks by status" plain>
            {/* Centred. The panel only appears while a status is selected; its space stays reserved,
                so the chart doesn't move when it opens. It has the chart's height and scrolls inside. */}
            <div className="flex flex-wrap items-start justify-center gap-8">
              {/* items-center: the status list is centred vertically on the chart. max-w-full: on a
                  phone the list wraps under the chart instead of widening the page. */}
              <div className="flex max-w-full flex-wrap items-center justify-center gap-6">
                <StatusPie
                  counts={counts}
                  selected={selectedStatus}
                  onSelect={s => setSelected(s === selectedStatus ? null : s)}
                />
                <ul className="w-48 space-y-0.5" aria-label="Statuses">
                  {counts.map(({ status, count }) => (
                    <li key={status}>
                      <LegendButton
                        label={status}
                        count={count}
                        dotClass={STATUS_STYLE[status].dot}
                        retired={status === "retired"}
                        active={selectedStatus === status}
                        onClick={() => setSelected(status === selectedStatus ? null : status)}
                      />
                    </li>
                  ))}
                </ul>
              </div>
              <div className="h-60 w-full max-w-3xl min-w-0 flex-1 basis-[28rem]">
                {selectedStatus && (
                  <section
                    className="flex h-full flex-col rounded-2xl border border-line bg-panel"
                    aria-label={`Tasks with status ${selectedStatus}`}
                  >
                    <div className="flex shrink-0 items-center justify-between border-b border-line-soft py-2 pr-3 pl-4">
                      <p className="flex items-center gap-2 text-sm">
                        <StatusPill status={selectedStatus} />
                        <span className="text-[13px] text-muted">
                          {sliceTasks.length} task{sliceTasks.length === 1 ? "" : "s"}
                        </span>
                      </p>
                      <CloseButton label="Close the list" onClick={() => setSelected(null)} />
                    </div>
                    <div className="min-h-0 flex-1 overflow-y-auto px-4 py-1">
                      <TaskRows tasks={sliceTasks} showProject={showProject} hideStatus />
                    </div>
                  </section>
                )}
              </div>
            </div>
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card title="High priority" count={high.length}>
              {high.length > 0 ? (
                <TaskRows tasks={high} showProject={showProject} />
              ) : (
                <p className="text-sm text-muted">No open urgent or high-priority tasks.</p>
              )}
            </Card>
            <Card title="Due soon" count={soon.length}>
              {soon.length === 0 && <p className="text-sm text-muted">Nothing overdue or due in the next 7 days.</p>}
              {overdue.length > 0 && (
                <>
                  <h3 className="mb-1 text-xs font-medium text-danger-fg">Overdue · {overdue.length}</h3>
                  <TaskRows tasks={overdue} showProject={showProject} />
                </>
              )}
              {upcoming.length > 0 && (
                <>
                  <h3 className={`mb-1 text-xs font-medium text-muted ${overdue.length > 0 ? "mt-3" : ""}`}>
                    Next 7 days · {upcoming.length}
                  </h3>
                  <TaskRows tasks={upcoming} showProject={showProject} />
                </>
              )}
            </Card>
          </div>
        </div>
      )}
    </div>
  )
}

// -mx-2 cancels the rows' inner padding, so the pills line up with the card titles.
function TaskRows({
  tasks,
  showProject,
  hideStatus = false,
}: {
  tasks: Task[]
  showProject: boolean
  hideStatus?: boolean
}) {
  return (
    <ul className="-mx-2 space-y-0.5">
      {tasks.map(t => (
        <li key={t.id}>
          <TaskRow task={t} showProject={showProject} hideStatus={hideStatus} />
        </li>
      ))}
    </ul>
  )
}

function LegendButton({
  label,
  count,
  dotClass,
  retired,
  active,
  onClick,
}: {
  label: string
  count: number
  /** The status's dot colour (STATUS_STYLE), the same as its slice: a class, not a style attribute. */
  dotClass: string
  /** Retired reads as struck through, like its pill. */
  retired: boolean
  active: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`flex min-h-11 w-full items-center gap-3 rounded-[10px] px-3 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-accent ${
        active ? "bg-hover font-medium" : "hover:bg-hover/60"
      }`}
    >
      <span aria-hidden className={`size-2.5 shrink-0 rounded-full ${dotClass}`} />
      <span className={`flex-1 ${retired ? "text-muted line-through" : ""}`}>{label}</span>
      <span className="text-muted tabular-nums">{count}</span>
      {/* Arrow pointing right, towards the panel. Accent yellow while this status is open. */}
      <svg
        aria-hidden
        viewBox="0 0 16 16"
        className={`size-3.5 ${active ? "text-accent" : "text-faint"}`}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M3 8h10M9 4l4 4-4 4" />
      </svg>
    </button>
  )
}

function Card({
  title,
  count,
  plain = false,
  children,
}: {
  title: string
  count?: number
  /** No outer border (same padding, so the title lines up with the bordered cards). */
  plain?: boolean
  children: React.ReactNode
}) {
  return (
    <section className={`min-w-0 rounded-2xl px-5 py-5 ${plain ? "" : "border border-line bg-panel"}`}>
      <h2 className="mb-3 flex items-baseline gap-2 text-[15px] font-medium">
        {title}
        {count !== undefined && <span className="text-[13px] font-normal text-muted tabular-nums">{count}</span>}
      </h2>
      {children}
    </section>
  )
}

// A thin ring with a wide centre for the total, as on artboard G1 (inner diameter about 76% of the outer).
const RADIUS = 62
const CIRCUMFERENCE = 2 * Math.PI * RADIUS
const STROKE = 16
/** Gap between two slices, in turns: the page background shows through, like the artboard's 1.5° cut. */
const SLICE_GAP = 1.5 / 360
/** The ring that marks the selected slice: just outside the donut, so the slice keeps its shape. */
const RING_RADIUS = RADIUS + STROKE / 2 + 4
/** Smallest slice drawn: 6° of the circle, so a single task among many stays visible and clickable. */
const MIN_SLICE = CIRCUMFERENCE * (6 / 360)

/**
 * Arc length and start of each non-empty status on a circle of length `circumference`. Slices
 * smaller than `minLength` are drawn at `minLength`; the others share the rest in proportion.
 * Shrinking the others can push one of them under the minimum too, so the split repeats until no
 * slice is below it (at most once per status).
 */
export function pieSlices<S extends string>(
  counts: { status: S; count: number }[],
  circumference: number,
  minLength: number,
): { status: S; count: number; length: number; offset: number }[] {
  const shown = counts.filter(c => c.count > 0)
  const total = shown.reduce((n, c) => n + c.count, 0)
  if (total === 0) return []
  const raw = (c: { count: number }) => (c.count / total) * circumference
  const small = new Set<(typeof shown)[number]>()
  let scale = 1
  for (;;) {
    const large = shown.filter(c => !small.has(c))
    const largeTotal = large.reduce((n, c) => n + raw(c), 0)
    scale = largeTotal > 0 ? (circumference - small.size * minLength) / largeTotal : 1
    const tooSmall = large.filter(c => raw(c) * scale < minLength)
    // Stop when nothing is too small, or when clamping would leave no slice to take up the rest.
    if (tooSmall.length === 0 || tooSmall.length === large.length) break
    tooSmall.forEach(c => small.add(c))
  }
  let offset = 0
  return shown.map(c => {
    const length = small.has(c) ? minLength : raw(c) * scale
    const slice = { ...c, length, offset }
    offset += length
    return slice
  })
}

/**
 * An arc of the circle of radius `r` around the chart's centre, from `start` to `end` (fractions of a
 * turn, 0 at 3 o'clock, clockwise; the chart's group turns it so 0 is at 12 o'clock). A full turn is
 * two half arcs: one SVG arc can't start and end at the same point.
 * Each slice is its own open path: a dash on one shared circle that reaches the circle's start
 * (12 o'clock) gets the corner of the circle's closing join drawn on it (a pointed notch in Chrome).
 */
export function arcPath(r: number, start: number, end: number): string {
  const point = (t: number) => {
    const a = 2 * Math.PI * t
    return `${(80 + r * Math.cos(a)).toFixed(3)} ${(80 + r * Math.sin(a)).toFixed(3)}`
  }
  if (end - start >= 1 - 1e-9) {
    return `M ${point(start)} A ${r} ${r} 0 1 1 ${point(start + 0.5)} A ${r} ${r} 0 1 1 ${point(start)}`
  }
  const large = end - start > 0.5 ? 1 : 0
  return `M ${point(start)} A ${r} ${r} 0 ${large} 1 ${point(end)}`
}

/**
 * Donut chart drawn as one SVG arc per status (no chart library). Clicking a slice selects its status.
 * The legend next to it is the keyboard-accessible control.
 */
export function StatusPie({
  counts,
  selected,
  onSelect,
}: {
  counts: { status: Status; count: number }[]
  selected: Status | null
  onSelect: (status: Status) => void
}) {
  const total = counts.reduce((n, c) => n + c.count, 0)
  // With more than one slice, each one ends a little early, leaving a gap before the next. The minimum
  // includes the gap, so the smallest slice is still painted (and clickable) over the full 6°.
  const gap = counts.filter(c => c.count > 0).length > 1 ? SLICE_GAP : 0
  const slices = pieSlices(counts, CIRCUMFERENCE, MIN_SLICE + gap * CIRCUMFERENCE)
  const ring = slices.find(s => s.status === selected)
  const turn = (s: { offset: number; length: number }) =>
    [s.offset / CIRCUMFERENCE, (s.offset + s.length) / CIRCUMFERENCE - gap] as const

  return (
    <svg viewBox="0 0 160 160" className="size-60 shrink-0" role="img" aria-label={`${total} tasks by status`}>
      <g transform="rotate(-90 80 80)">
        {slices.map(s => {
          const isSelected = selected === s.status
          return (
            <path
              key={s.status}
              data-testid={`slice-${s.status}`}
              d={arcPath(RADIUS, ...turn(s))}
              fill="none"
              stroke={STATUS_STYLE[s.status].chart}
              strokeWidth={STROKE}
              opacity={selected && !isSelected ? 0.35 : 1}
              className="cursor-pointer transition-opacity"
              style={{ pointerEvents: "stroke" }}
              onClick={() => onSelect(s.status)}
            >
              {/* One string: several text children in <title> break hydration. */}
              <title>{`${s.status}: ${s.count}`}</title>
            </path>
          )
        })}
        {ring && (
          <path
            data-testid={`ring-${ring.status}`}
            aria-hidden
            d={arcPath(RING_RADIUS, ...turn(ring))}
            fill="none"
            stroke={STATUS_STYLE[ring.status].chart}
            strokeWidth={2.5}
            strokeLinecap="round"
            style={{ pointerEvents: "none" }}
          />
        )}
      </g>
      <text x="80" y="91" textAnchor="middle" className="fill-ink font-display text-[44px] font-extrabold">
        {total}
      </text>
      <text
        x="80"
        y="107"
        textAnchor="middle"
        className="fill-muted font-mono text-[7.5px] tracking-[0.12em] uppercase"
      >
        tasks
      </text>
    </svg>
  )
}

function CloseButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className="rounded-md p-1.5 text-muted outline-none hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-accent"
    >
      <svg aria-hidden viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.75">
        <path d="m4 4 8 8M12 4l-8 8" />
      </svg>
    </button>
  )
}
