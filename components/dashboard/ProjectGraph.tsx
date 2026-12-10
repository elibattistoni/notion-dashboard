"use client"

// The project's Graph tab: open tasks as cards in milestone lanes, ordered left to right by what they
// wait on (Blocked by), with arrows from each blocker. Cards in one column can run in parallel.
// The layout is computed in lib/data/graph.ts; this draws it with placed cards and one SVG layer.

import { useId, useLayoutEffect, useMemo, useRef, useState } from "react"
import {
  buildProjectGraph,
  edgePath,
  columnTitle,
  DONE_COLUMN,
  GRAPH,
  graphGeometry,
  NO_MILESTONE,
  type GraphCard,
  type GraphEdge,
  type GraphLane,
} from "@/lib/data/graph"
import { isOpen, openBlockers } from "@/lib/data/tasks"
import type { Task } from "@/lib/data/types"
import { useData } from "./DataProvider"
import { EmptyState, SkeletonRows } from "./Skeleton"
import { DependencyBadge, PriorityFlag, STATUS_STYLE, TypeIcon } from "./TaskBits"
import { TaskLink } from "./TaskLink"

/** An arrow's look: stroke colour (CSS variable) and dash. */
const EDGE_STYLE = {
  open: { stroke: "var(--arrow)", dash: undefined },
  cross: { stroke: "var(--arrow-cross)", dash: undefined },
  closed: { stroke: "var(--arrow-closed)", dash: "4 4" },
  loop: { stroke: "var(--danger-fg)", dash: undefined },
} as const
type EdgeKind = keyof typeof EDGE_STYLE

const edgeKind = (e: GraphEdge): EdgeKind => (e.loop ? "loop" : e.closed ? "closed" : e.crossLane ? "cross" : "open")

const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-blue-500"

/** The header row's titles: the same style as the task window's panel titles. */
const HEADING = "text-xs font-semibold tracking-wide text-muted uppercase"

/** What each column means, as a tooltip on its title. */
const COLUMN_HINT = (column: number) =>
  column === DONE_COLUMN
    ? "Closed tasks that an open task was waiting on"
    : column === 0
      ? "Open tasks that wait on nothing open: they can run in parallel. In Other projects: blockers from other projects, whose own blockers aren't shown"
      : `Open tasks that wait on a chain of ${column} open task${column === 1 ? "" : "s"} or a milestone before them`

type Box = Partial<Record<"left" | "top" | "width" | "height", number>>

/**
 * An element's position and size, in pixels, as a data attribute: the production CSP blocks style
 * attributes, so usePlacedBoxes copies it to element.style (which the CSP allows) before paint.
 */
const place = (box: Box) => ({
  "data-place": Object.entries(box)
    .map(([k, v]) => `${k}:${v}`)
    .join(" "),
})

function usePlacedBoxes(container: React.RefObject<HTMLElement | null>) {
  // After every render: a few dozen elements, and positions never go stale.
  useLayoutEffect(() => {
    container.current?.querySelectorAll<HTMLElement>("[data-place]").forEach(el => {
      for (const pair of el.dataset.place!.split(" ")) {
        const [prop, value] = pair.split(":")
        el.style.setProperty(prop, `${value}px`)
      }
    })
  })
}

export function ProjectGraphView({ projectId }: { projectId: string }) {
  const { workspace, status } = useData()
  const [showClosed, setShowClosed] = useState(true)
  const graph = useMemo(
    () => buildProjectGraph(workspace.tasks, projectId, { showClosed }),
    [workspace.tasks, projectId, showClosed],
  )

  if (status === "error") return null
  if (status === "loading") return <SkeletonRows />
  if (graph.columns === 0) {
    return <EmptyState title="No open tasks">Open tasks of this project and what they wait on show up here.</EmptyState>
  }

  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pb-3 text-xs text-muted">
        <Legend />
        {graph.closedBlockerCount > 0 && (
          <label className="ml-auto flex items-center gap-1.5 text-sm text-neutral-700 dark:text-neutral-300">
            <input
              type="checkbox"
              checked={showClosed}
              onChange={e => setShowClosed(e.target.checked)}
              className="size-4 accent-blue-600"
            />
            Show closed blockers ({graph.closedBlockerCount})
          </label>
        )}
      </div>
      {graph.loops.length > 0 && (
        <p className="mb-3 rounded-lg bg-(--danger-bg) px-3 py-2 text-sm text-(--danger-fg)">
          <span className="font-medium">Loop in Blocked by:</span>{" "}
          {graph.loops.map(l => l.map(t => t.name).join(" ↔ ")).join(" · ")}. These tasks wait on each other, so they
          share a column; fix Blocked by in Notion.
        </p>
      )}
      {!graph.hasLinks && (
        <p className="mb-3 text-sm text-muted">
          No open task has a Blocked by link yet, so they are all ready now. Add Blocked by in Notion to put them in
          order.
        </p>
      )}
      <Graph graph={graph} />
    </div>
  )
}

function Graph({ graph }: { graph: ReturnType<typeof buildProjectGraph> }) {
  const { workspace } = useData()
  const geo = graphGeometry(graph)
  const byId = useMemo(() => new Map(workspace.tasks.map(t => [t.id, t])), [workspace.tasks])
  const projectName = (id: string | null) => workspace.projects.find(p => p.id === id)?.name ?? "Another project"
  const laneName = (lane: string) => byId.get(lane)?.name ?? (lane === NO_MILESTONE ? "No milestone" : "Other projects")
  // The arrows into each card, grouped once per graph (not searched again for every card).
  const incoming = useMemo(() => {
    const map = new Map<string, GraphEdge[]>()
    for (const e of graph.edges) {
      const list = map.get(e.to)
      if (list) list.push(e)
      else map.set(e.to, [e])
    }
    return map
  }, [graph.edges])
  /**
   * What the arrows show, in words, for screen readers (the SVG is hidden from them): the card's
   * lane and column, the open tasks and milestones it waits on, and the closed blockers shown.
   * A card from another project only says so: its own blockers are outside the graph.
   */
  const describe = (card: GraphCard) => {
    if (card.external) {
      return `From ${projectName(card.task.projectId)}: a blocker outside this project. Its own blockers aren't shown here.`
    }
    const name = (e: GraphEdge) => byId.get(e.from)?.name ?? ""
    const edges = incoming.get(card.task.id) ?? []
    const waitsOn = [
      ...edges.filter(e => !e.closed).map(name),
      ...card.milestoneBlockers.map(m => `milestone ${m.name}`),
    ].filter(Boolean)
    const closed = edges
      .filter(e => e.closed)
      .map(name)
      .filter(Boolean)
    return [
      `Lane ${laneName(card.lane)}, ${columnTitle(card.column)}.`,
      waitsOn.length > 0 && `Waits on: ${waitsOn.join("; ")}.`,
      closed.length > 0 && `Closed blockers: ${closed.join("; ")}.`,
    ]
      .filter(Boolean)
      .join(" ")
  }
  /** A sub-task's parent, when it is a task (a milestone parent is already the lane). */
  const parentName = (card: GraphCard) => {
    const parent = card.external || card.task.parentId === null ? undefined : byId.get(card.task.parentId)
    return parent && parent.type !== "milestone" ? parent.name : null
  }
  // useId's characters aren't all valid in url(#…): keep letters, digits, - and _.
  const markerId = `graph${useId().replace(/[^\w-]/g, "")}`
  const root = useRef<HTMLDivElement>(null)
  usePlacedBoxes(root)

  return (
    <div ref={root} className="flex overflow-hidden rounded-xl border border-line bg-card">
      {/* Lane titles stay put while the columns scroll sideways. */}
      <div className="w-40 shrink-0 border-r border-line sm:w-52">
        <p
          className={`flex items-center px-3 ${HEADING}`}
          title="Each row is a milestone: its sub-tasks, and tasks with its release"
          {...place({ height: GRAPH.headerHeight })}
        >
          Milestone
        </p>
        {graph.lanes.map((lane, i) => (
          <LaneHeader
            key={lane.key}
            lane={lane}
            height={geo.lanes[i].height}
            byRelease={graph.cards.filter(c => c.lane === lane.key && c.byRelease).length}
          />
        ))}
      </div>
      <div className="min-w-0 flex-1 overflow-x-auto">
        <div className="relative" {...place({ width: geo.width, height: geo.height })}>
          {geo.columns.map(c => (
            <p
              key={c.column}
              className={`absolute top-0 flex items-center ${HEADING}`}
              title={COLUMN_HINT(c.column)}
              {...place({ left: c.x, width: GRAPH.cardWidth, height: GRAPH.headerHeight })}
            >
              {c.title}
            </p>
          ))}
          {geo.lanes.map((l, i) => (
            <div
              key={graph.lanes[i].key}
              aria-hidden
              className="absolute inset-x-0 border-t border-line-soft"
              {...place({ top: l.top, height: l.height })}
            />
          ))}
          <svg aria-hidden className="pointer-events-none absolute inset-0" width={geo.width} height={geo.height}>
            <defs>
              {(Object.keys(EDGE_STYLE) as EdgeKind[]).map(kind => (
                <marker
                  key={kind}
                  id={`${markerId}-${kind}`}
                  viewBox="0 0 8 8"
                  refX="7"
                  refY="4"
                  markerWidth="7"
                  markerHeight="7"
                  orient="auto"
                >
                  <path d="M0 0 8 4 0 8Z" fill={EDGE_STYLE[kind].stroke} />
                </marker>
              ))}
            </defs>
            {graph.edges.map(e => {
              const kind = edgeKind(e)
              return (
                <path
                  key={`${e.from}>${e.to}`}
                  d={edgePath(geo.cards.get(e.from)!, geo.cards.get(e.to)!)}
                  fill="none"
                  stroke={EDGE_STYLE[kind].stroke}
                  strokeWidth="1.5"
                  strokeDasharray={EDGE_STYLE[kind].dash}
                  markerEnd={`url(#${markerId}-${kind})`}
                />
              )
            })}
          </svg>
          {/* In keyboard order: column by column, lane by lane, top to bottom. */}
          {graph.cards.map(card => (
            <div
              key={card.task.id}
              className="absolute"
              {...place({
                left: geo.cards.get(card.task.id)!.x,
                top: geo.cards.get(card.task.id)!.y,
                width: GRAPH.cardWidth,
                height: GRAPH.cardHeight,
              })}
            >
              <Card
                card={card}
                blockedByOpen={openBlockers(card.task, byId).length}
                description={describe(card)}
                parent={parentName(card)}
                project={card.external ? projectName(card.task.projectId) : null}
              />
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

function LaneHeader({ lane, height, byRelease }: { lane: GraphLane; height: number; byRelease: number }) {
  const m = lane.milestone
  const openSubtasks = lane.subtasks.total - lane.subtasks.closed
  return (
    <div className="overflow-hidden border-t border-line-soft px-3 py-2.5" {...place({ height })}>
      {m ? (
        <>
          <TaskLink taskId={m.id} className={`line-clamp-2 rounded text-sm font-medium hover:underline ${FOCUS}`}>
            <TypeIcon type="milestone" /> {m.name}
          </TaskLink>
          <p className="mt-0.5 text-xs text-muted">
            {lane.subtasks.closed} of {lane.subtasks.total} sub-task{lane.subtasks.total === 1 ? "" : "s"} closed
            {byRelease > 0 && ` · ${byRelease} by release`}
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            {!isOpen(m) && openSubtasks > 0 && (
              <span
                className="rounded-md bg-(--danger-bg) px-[7px] py-[3px] text-xs font-medium text-(--danger-fg)"
                title={`The milestone is ${m.status}, but ${openSubtasks} sub-task${openSubtasks === 1 ? " is" : "s are"} still open`}
              >
                {m.status}, {openSubtasks} open
              </span>
            )}
            <DependencyBadge
              blockedByOpen={lane.milestoneBlockers}
              blockingCount={0}
              blockedByPartial={m.blockedByTruncated}
            />
          </div>
        </>
      ) : (
        <>
          <p className="text-sm font-medium text-muted">
            {lane.key === NO_MILESTONE ? "No milestone" : "Other projects"}
          </p>
          <p className="mt-0.5 text-xs text-muted">
            {lane.key === NO_MILESTONE ? "No Parent task milestone or release match" : "Blockers outside this project"}
          </p>
        </>
      )}
    </div>
  )
}

function Card({
  card,
  blockedByOpen,
  project,
  description,
  parent,
}: {
  card: GraphCard
  blockedByOpen: number
  project: string | null
  description: string
  /** The parent task's name, for a sub-task whose parent isn't a milestone. */
  parent: string | null
}) {
  const t: Task = card.task
  const greyed = card.closed || card.external
  const border = card.closed
    ? "border-dashed border-(--graph-edge-closed)"
    : card.inLoop
      ? "border-(--danger-fg)"
      : card.byRelease
        ? "border-dashed border-(--arrow)"
        : "border-(--graph-edge)"
  return (
    <TaskLink
      taskId={t.id}
      className={`flex h-full w-full flex-col justify-between rounded-lg border px-2.5 py-2 transition-colors hover:bg-hover ${border} ${
        greyed ? "bg-page text-muted" : "bg-card"
      } ${FOCUS}`}
    >
      <span className="flex items-start gap-2">
        <span aria-hidden className={`mt-[7px] size-2 shrink-0 rounded-full ${STATUS_STYLE[t.status].dot}`} />
        <span className="line-clamp-2 text-sm leading-5">
          <TypeIcon type={t.type} /> {t.name}
        </span>
      </span>
      <span className="flex min-w-0 items-center gap-1.5 overflow-hidden pl-4 text-xs whitespace-nowrap">
        <span className={card.closed ? "" : "sr-only"}>{t.status}</span>
        {project && <span className="truncate">{project}</span>}
        {t.priority && t.priority !== "normal" && <PriorityFlag priority={t.priority} />}
        {!card.closed && (
          <DependencyBadge
            blockedByOpen={blockedByOpen}
            blockingCount={t.blocking.length}
            blockedByPartial={t.blockedByTruncated}
            blockingPartial={t.blockingTruncated}
          />
        )}
        {card.inLoop && <span className="font-medium text-(--danger-fg)">Loop</span>}
        {/* Last, so the chips keep their room and the name is cut short when the card is full. */}
        {parent && (
          <span className="min-w-0 truncate text-muted" title={`Sub-task of ${parent}`}>
            in {parent}
          </span>
        )}
        <span className="sr-only">{description}</span>
      </span>
    </TaskLink>
  )
}

function Legend() {
  const items: { kind: EdgeKind; label: string }[] = [
    { kind: "open", label: "Waits on" },
    { kind: "cross", label: "Across milestones" },
    { kind: "closed", label: "Closed blocker" },
  ]
  return (
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-1" aria-label="Arrows">
      {items.map(i => (
        <li key={i.kind} className="flex items-center gap-1.5">
          <svg aria-hidden width="22" height="8" viewBox="0 0 22 8">
            <path
              d="M1 4h15"
              stroke={EDGE_STYLE[i.kind].stroke}
              strokeWidth="1.5"
              strokeDasharray={EDGE_STYLE[i.kind].dash === undefined ? undefined : "3 3"}
            />
            <path d="M15 0.5 21 4 15 7.5Z" fill={EDGE_STYLE[i.kind].stroke} />
          </svg>
          {i.label}
        </li>
      ))}
      <li className="flex items-center gap-1.5">
        <span aria-hidden className="inline-block h-3 w-5 rounded-sm border border-dashed border-(--arrow)" />
        In a milestone by release
      </li>
    </ul>
  )
}
