// The project page's Graph tab: which open tasks can run now, and which wait on others.
// Pure functions, no React and no Notion: lanes, columns and positions come from the tasks alone.
//
// - Cards: the project's open tasks (todo, in progress), milestones left out (they head the lanes).
//   Closed tasks show only when they block an open card ("Done" column, left of "Ready now"), and
//   tasks of other projects only when they block one (lane "Other projects").
// - Lanes: the nearest milestone above the task (Parent task, walked up). A task without one goes in
//   the lane of a milestone with its release (byRelease), else in "No milestone".
// - Columns: 0 ("Ready now") when nothing open blocks the task, else 1 + the highest column among
//   its open blockers. Tasks that wait on each other (a loop) share a column, at least 1, and are
//   reported, so a loop never hangs the layout. A blocker in another project counts as column 0: its
//   own chain is not followed.
// - Milestones in Blocked by are not cards and draw no arrow: the lane header counts a milestone's
//   own open blockers, and a task waiting on an open milestone goes in column 1 at least, so "Ready
//   now" only holds tasks that wait on nothing open (a partial Blocked by list still shows Blocked?).

import { isOpen, openBlockers } from "./tasks"
import { PRIORITIES, RELEASES, type Task } from "./types"

/** Lane keys that aren't a milestone's id. */
export const NO_MILESTONE = "lane:none"
export const OTHER_PROJECTS = "lane:other"

/** The column of closed blockers, left of "Ready now" (column 0). */
export const DONE_COLUMN = -1

export interface GraphLane {
  key: string
  /** The milestone heading the lane; null for "No milestone" and "Other projects". */
  milestone: Task | null
  /** Cards stacked in the lane's fullest column (at least 1). */
  rows: number
  /** The milestone's sub-tasks (every task whose nearest milestone above it is this one). */
  subtasks: { closed: number; total: number }
  /** Open tasks the milestone itself is blocked by (its own Blocked by). */
  milestoneBlockers: number
  /** Chips the lane header shows (closed with open sub-tasks; Blocked or Blocked?): they need height. */
  badges: number
}

export interface GraphCard {
  task: Task
  lane: string
  column: number
  /** Position in its lane and column, from the top. */
  row: number
  /** In a milestone's lane by release, not by Parent task. */
  byRelease: boolean
  /** A closed task shown because it blocks an open one. */
  closed: boolean
  /** A task of another project shown because it blocks one of this project's. */
  external: boolean
  /** Part of a loop of tasks that wait on each other. */
  inLoop: boolean
  /** Open milestones the task waits on: no card and no arrow, so named in the card's description. */
  milestoneBlockers: Task[]
}

export interface GraphEdge {
  /** The blocker. */
  from: string
  /** The task that waits on it. */
  to: string
  /** The blocker is closed. */
  closed: boolean
  /** The two cards are in different lanes. */
  crossLane: boolean
  /** Both tasks are in the same loop. */
  loop: boolean
}

export interface ProjectGraph {
  lanes: GraphLane[]
  /** In keyboard order: column by column (Done first), lane by lane, top to bottom. */
  cards: GraphCard[]
  edges: GraphEdge[]
  /** Open columns: 0 .. columns-1. 0 when the project has no open task. */
  columns: number
  /** The Done column is drawn (closed blockers are shown and there is at least one). */
  hasDoneColumn: boolean
  /** Closed tasks that block an open card, shown or not. */
  closedBlockerCount: number
  /** Groups of tasks that wait on each other, each sorted by name. */
  loops: Task[][]
  /**
   * Some open task has a known blocker (a card, closed ones included, or an open milestone) or a
   * partial Blocked by list. False: every task is ready now, as far as Notion says.
   */
  hasLinks: boolean
}

const STATUS_RANK: Record<string, number> = { "in progress": 0, todo: 1 }
const PRIORITY_RANK = (t: Task) =>
  t.priority === null ? PRIORITIES.indexOf("normal") + 0.5 : PRIORITIES.indexOf(t.priority)
const RELEASE_RANK = (t: Task) => (t.release === null ? RELEASES.length : RELEASES.indexOf(t.release))
const byName = (a: Task, b: Task) => a.name.localeCompare(b.name)

/** Within a cell: in progress first, then by priority (urgent first), then by name. */
function cardOrder(a: GraphCard, b: GraphCard): number {
  return (
    (STATUS_RANK[a.task.status] ?? 2) - (STATUS_RANK[b.task.status] ?? 2) ||
    PRIORITY_RANK(a.task) - PRIORITY_RANK(b.task) ||
    byName(a.task, b.task)
  )
}

export function buildProjectGraph(
  tasks: Task[],
  projectId: string,
  { showClosed = true }: { showClosed?: boolean } = {},
): ProjectGraph {
  const byId = new Map(tasks.map(t => [t.id, t]))
  const own = tasks.filter(t => t.projectId === projectId)
  const milestones = own.filter(t => t.type === "milestone")

  /** The nearest milestone of this project above the task, by Parent task; loops in Parent stop. */
  function parentMilestone(task: Task): Task | null {
    const seen = new Set([task.id])
    let parent = task.parentId === null ? undefined : byId.get(task.parentId)
    while (parent && !seen.has(parent.id)) {
      if (parent.type === "milestone") return parent.projectId === projectId ? parent : null
      seen.add(parent.id)
      parent = parent.parentId === null ? undefined : byId.get(parent.parentId)
    }
    return null
  }

  /** A milestone with the task's release: open ones first, then by name. */
  function releaseMilestone(task: Task): Task | null {
    if (task.release === null) return null
    const matches = milestones.filter(m => m.release === task.release)
    matches.sort((a, b) => Number(isOpen(b)) - Number(isOpen(a)) || byName(a, b))
    return matches[0] ?? null
  }

  const laneCache = new Map<string, { lane: string; byRelease: boolean }>()
  function laneOf(task: Task): { lane: string; byRelease: boolean } {
    let lane = laneCache.get(task.id)
    if (!lane) {
      const parent = task.projectId === projectId ? parentMilestone(task) : null
      const release = task.projectId === projectId && !parent ? releaseMilestone(task) : null
      lane =
        task.projectId !== projectId
          ? { lane: OTHER_PROJECTS, byRelease: false }
          : parent
            ? { lane: parent.id, byRelease: false }
            : release
              ? { lane: release.id, byRelease: true }
              : { lane: NO_MILESTONE, byRelease: false }
      laneCache.set(task.id, lane)
    }
    return lane
  }

  const isCard = (t: Task) => t.type !== "milestone"
  const openOwn = own.filter(t => isOpen(t) && isCard(t))

  // Blockers of the open cards: open ones of other projects become cards too; closed ones go in Done.
  const blockersOf = new Map<string, Task[]>()
  const milestonesOf = new Map<string, Task[]>()
  const externalOpen = new Map<string, Task>()
  const closedBlockers = new Map<string, Task>()
  for (const t of openOwn) {
    const known = [...new Set(t.blockedBy)].map(id => byId.get(id)).filter(b => b !== undefined)
    const blockers = known.filter(isCard)
    blockersOf.set(t.id, blockers)
    milestonesOf.set(
      t.id,
      known.filter(b => !isCard(b) && isOpen(b)),
    )
    for (const b of blockers) {
      if (!isOpen(b)) closedBlockers.set(b.id, b)
      else if (b.projectId !== projectId) externalOpen.set(b.id, b)
    }
  }

  // Columns over the open cards: strongly connected groups (loops) share one column.
  const openCards = [...openOwn, ...externalOpen.values()]
  const dependents = new Map<string, string[]>()
  for (const [id, blockers] of blockersOf) {
    for (const b of blockers) {
      if (!isOpen(b)) continue
      const list = dependents.get(b.id)
      if (list) list.push(id)
      else dependents.set(b.id, [id])
    }
  }
  const groups = stronglyConnected(
    openCards.map(t => t.id),
    dependents,
  )
  const groupOf = new Map<string, number>()
  groups.forEach((g, i) => g.forEach(id => groupOf.set(id, i)))
  const isLoop = (g: string[]) => g.length > 1 || (blockersOf.get(g[0]) ?? []).some(b => b.id === g[0])
  const column = new Map<string, number>()
  // Tarjan's algorithm lists a group after every group it reaches: reversed, blockers come first.
  // A loop, or a task waiting on an open milestone, is not ready: column 1 at least.
  for (let i = groups.length - 1; i >= 0; i--) {
    const waits = isLoop(groups[i]) || groups[i].some(id => (milestonesOf.get(id) ?? []).length > 0)
    let col = waits ? 1 : 0
    for (const id of groups[i]) {
      for (const b of blockersOf.get(id) ?? []) {
        if (isOpen(b) && groupOf.get(b.id) !== i) col = Math.max(col, (column.get(b.id) ?? 0) + 1)
      }
    }
    for (const id of groups[i]) column.set(id, col)
  }
  const loopIds = new Set<string>()
  const loops: Task[][] = []
  for (const g of groups) {
    if (isLoop(g)) {
      g.forEach(id => loopIds.add(id))
      loops.push(g.map(id => byId.get(id)!).sort(byName))
    }
  }

  // Cards, closed blockers only when shown.
  const shownClosed = showClosed ? [...closedBlockers.values()] : []
  const cards: GraphCard[] = [...openCards, ...shownClosed].map(task => ({
    task,
    ...laneOf(task),
    column: isOpen(task) ? column.get(task.id)! : DONE_COLUMN,
    row: 0,
    closed: !isOpen(task),
    external: task.projectId !== projectId,
    inLoop: loopIds.has(task.id),
    milestoneBlockers: milestonesOf.get(task.id) ?? [],
  }))
  const cardById = new Map(cards.map(c => [c.task.id, c]))

  // Lanes: milestones by release then name, then "No milestone", then "Other projects".
  const laneKeys = [...new Set(cards.map(c => c.lane))]
  const milestoneLanes = laneKeys
    .filter(k => k !== NO_MILESTONE && k !== OTHER_PROJECTS)
    .map(k => byId.get(k)!)
    .sort((a, b) => RELEASE_RANK(a) - RELEASE_RANK(b) || byName(a, b))
    .map(m => m.id)
  const orderedKeys = [...milestoneLanes, ...[NO_MILESTONE, OTHER_PROJECTS].filter(k => laneKeys.includes(k))]
  const laneIndex = new Map(orderedKeys.map((k, i) => [k, i]))

  // Rows: stack each cell.
  const cells = new Map<string, GraphCard[]>()
  for (const c of cards) {
    const key = `${c.lane}|${c.column}`
    const cell = cells.get(key)
    if (cell) cell.push(c)
    else cells.set(key, [c])
  }
  const laneRows = new Map<string, number>()
  for (const cell of cells.values()) {
    cell.sort(cardOrder).forEach((c, i) => (c.row = i))
    laneRows.set(cell[0].lane, Math.max(laneRows.get(cell[0].lane) ?? 1, cell.length))
  }

  const subtasksOf = (m: Task) => {
    const subs = own.filter(t => isCard(t) && parentMilestone(t)?.id === m.id)
    return { closed: subs.filter(t => !isOpen(t)).length, total: subs.length }
  }
  const lanes: GraphLane[] = orderedKeys.map(key => {
    const milestone = byId.get(key) ?? null
    const subtasks = milestone ? subtasksOf(milestone) : { closed: 0, total: 0 }
    const milestoneBlockers = milestone ? openBlockers(milestone, byId).length : 0
    const closedWithOpen = milestone !== null && !isOpen(milestone) && subtasks.closed < subtasks.total
    const blockedChip = milestone !== null && (milestoneBlockers > 0 || milestone.blockedByTruncated)
    return {
      key,
      milestone,
      rows: laneRows.get(key) ?? 1,
      subtasks,
      milestoneBlockers,
      badges: Number(closedWithOpen) + Number(blockedChip),
    }
  })

  cards.sort((a, b) => a.column - b.column || laneIndex.get(a.lane)! - laneIndex.get(b.lane)! || a.row - b.row)

  // Arrows from each card's blockers, when the blocker is a card too.
  const allEdges: GraphEdge[] = []
  for (const [id, blockers] of blockersOf) {
    for (const b of blockers) {
      allEdges.push({
        from: b.id,
        to: id,
        closed: !isOpen(b),
        crossLane: laneOf(b).lane !== laneOf(byId.get(id)!).lane,
        loop: loopIds.has(id) && groupOf.get(id) === groupOf.get(b.id),
      })
    }
  }
  const edges = allEdges.filter(e => cardById.has(e.from) && cardById.has(e.to))

  return {
    lanes,
    cards,
    edges,
    columns: openCards.length === 0 ? 0 : Math.max(...openCards.map(t => column.get(t.id)!)) + 1,
    hasDoneColumn: shownClosed.length > 0,
    closedBlockerCount: closedBlockers.size,
    loops,
    hasLinks:
      allEdges.length > 0 || openOwn.some(t => (milestonesOf.get(t.id) ?? []).length > 0 || t.blockedByTruncated),
  }
}

/**
 * Tarjan's strongly connected components, without recursion (a long chain can't overflow the stack).
 * `next` maps a node to the nodes it points at. Each group is listed after every group it reaches.
 */
export function stronglyConnected(nodes: string[], next: Map<string, string[]>): string[][] {
  let counter = 0
  const index = new Map<string, number>()
  const low = new Map<string, number>()
  const stack: string[] = []
  const onStack = new Set<string>()
  const groups: string[][] = []
  const known = new Set(nodes)

  const visit = (v: string) => {
    index.set(v, counter)
    low.set(v, counter)
    counter++
    stack.push(v)
    onStack.add(v)
  }

  for (const root of nodes) {
    if (index.has(root)) continue
    visit(root)
    // Each node's links are filtered once, when it is visited (not again after every neighbour).
    const frameOf = (v: string) => ({ v, i: 0, out: (next.get(v) ?? []).filter(w => known.has(w)) })
    const work = [frameOf(root)]
    while (work.length > 0) {
      const frame = work[work.length - 1]
      if (frame.i < frame.out.length) {
        const w = frame.out[frame.i++]
        if (!index.has(w)) {
          visit(w)
          work.push(frameOf(w))
        } else if (onStack.has(w)) {
          low.set(frame.v, Math.min(low.get(frame.v)!, index.get(w)!))
        }
        continue
      }
      work.pop()
      if (work.length > 0) {
        const parent = work[work.length - 1].v
        low.set(parent, Math.min(low.get(parent)!, low.get(frame.v)!))
      }
      if (low.get(frame.v) === index.get(frame.v)) {
        const group: string[] = []
        let w: string
        do {
          w = stack.pop()!
          onStack.delete(w)
          group.push(w)
        } while (w !== frame.v)
        groups.push(group)
      }
    }
  }
  return groups
}

// Geometry, in CSS pixels. The cards have a fixed size, so the arrows are drawn from these numbers
// without measuring the page.
export const GRAPH = {
  cardWidth: 232,
  cardHeight: 84,
  columnGap: 64,
  rowGap: 12,
  /** Space above and below the cards of a lane. */
  lanePadding: 14,
  /** Space left of the first column. */
  sidePadding: 16,
  /** Space right of the last column: half a gap, where a loop's arrow turns back (edgePath). */
  endPadding: 32,
  /** The row of column titles at the top. */
  headerHeight: 32,
  /** A lane whose header shows chips: room for a two-line title, the count and two rows of chips. */
  laneHeightWithBadges: 152,
} as const

export interface GraphGeometry {
  width: number
  height: number
  /** Each lane's top and height, in lane order. */
  lanes: { top: number; height: number }[]
  /** Each drawn column's left edge and title, from left to right. */
  columns: { x: number; column: number; title: string }[]
  /** Each card's top-left corner. */
  cards: Map<string, { x: number; y: number }>
}

export function columnTitle(column: number): string {
  if (column === DONE_COLUMN) return "Done"
  if (column === 0) return "Ready now"
  return `After ${column} step${column === 1 ? "" : "s"}`
}

export function graphGeometry(graph: ProjectGraph): GraphGeometry {
  const g = GRAPH
  const first = graph.hasDoneColumn ? DONE_COLUMN : 0
  const columnNumbers = Array.from({ length: graph.columns - first }, (_, i) => first + i)
  const xOf = (column: number) => g.sidePadding + (column - first) * (g.cardWidth + g.columnGap)

  let top = g.headerHeight
  const lanes = graph.lanes.map(lane => {
    const cardsHeight = 2 * g.lanePadding + lane.rows * g.cardHeight + (lane.rows - 1) * g.rowGap
    const height = lane.badges > 0 ? Math.max(cardsHeight, g.laneHeightWithBadges) : cardsHeight
    const box = { top, height }
    top += height
    return box
  })
  const laneTop = new Map(graph.lanes.map((lane, i) => [lane.key, lanes[i].top]))
  const cards = new Map(
    graph.cards.map(c => [
      c.task.id,
      { x: xOf(c.column), y: laneTop.get(c.lane)! + g.lanePadding + c.row * (g.cardHeight + g.rowGap) },
    ]),
  )
  return {
    width:
      columnNumbers.length === 0
        ? 0
        : g.sidePadding + columnNumbers.length * g.cardWidth + (columnNumbers.length - 1) * g.columnGap + g.endPadding,
    height: top,
    lanes,
    columns: columnNumbers.map(column => ({ x: xOf(column), column, title: columnTitle(column) })),
    cards,
  }
}

/**
 * An arrow's SVG path from the blocker's right edge to the waiting card's left edge.
 * - To the next column: one S-curve through the gap between them.
 * - Further right: it would cross the cards of the columns in between (and hide behind them, looking
 *   like two shorter arrows), so it rises into the gap above the higher card's row, runs along it
 *   (every column has that gap, as rows line up across a lane) and comes down into the card.
 * - Same column or backwards (only inside a loop): out to the right, round below the blocker and in
 *   from the left.
 */
export function edgePath(from: { x: number; y: number }, to: { x: number; y: number }): string {
  const g = GRAPH
  const sx = from.x + g.cardWidth
  const sy = from.y + g.cardHeight / 2
  const ex = to.x
  const ey = to.y + g.cardHeight / 2
  if (ex > sx && ex - sx <= g.columnGap) {
    const dx = (ex - sx) / 2
    return `M ${sx} ${sy} C ${sx + dx} ${sy} ${ex - dx} ${ey} ${ex} ${ey}`
  }
  if (ex > sx) {
    const half = g.columnGap / 2
    const above = Math.min(from.y, to.y) - g.rowGap / 2
    return `M ${sx} ${sy} C ${sx + half / 2} ${sy} ${sx + half / 2} ${above} ${sx + half} ${above} L ${ex - half} ${above} C ${ex - half / 2} ${above} ${ex - half / 2} ${ey} ${ex} ${ey}`
  }
  const reach = g.columnGap / 2
  const below = Math.max(from.y, to.y) + g.cardHeight + g.rowGap / 2
  return `M ${sx} ${sy} C ${sx + reach} ${sy} ${sx + reach} ${below} ${sx} ${below} L ${ex} ${below} C ${ex - reach} ${below} ${ex - reach} ${ey} ${ex} ${ey}`
}
