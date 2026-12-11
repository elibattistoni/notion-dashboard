// Pure task logic: grouping, sorting, filters and the dashboard lists.
// No React and no I/O, so it is easy to test and works the same for every data source.

import {
  AREAS,
  PRIORITIES,
  type Area,
  type BodyBlock,
  type ChecklistItem,
  type ChecklistProgress,
  type Comment,
  type Doc,
  type Priority,
  type Project,
  type Release,
  type RichSpan,
  type Status,
  type Tag,
  type Task,
  type TaskContent,
} from "./types"

/** Order of the status groups in the list and of the slices in the chart. */
export const STATUS_ORDER: Status[] = ["in progress", "todo", "done", "merged", "released", "retired"]

const OPEN_STATUSES: ReadonlySet<Status> = new Set(["todo", "in progress"])

/** todo and in progress are open; every other status counts as done. */
export function isOpen(task: Pick<Task, "status">): boolean {
  return OPEN_STATUSES.has(task.status)
}

/** Local calendar date as YYYY-MM-DD. */
export function toISODate(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, "0")
  const d = String(date.getDate()).padStart(2, "0")
  return `${y}-${m}-${d}`
}

/** Adds whole days to a YYYY-MM-DD date. */
export function addDays(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split("-").map(Number)
  return toISODate(new Date(y, m - 1, d + days))
}

export function isOverdue(task: Pick<Task, "status" | "due">, today: string): boolean {
  return isOpen(task) && task.due !== null && task.due < today
}

export type SortBy = "priority" | "due" | "created"
export type SortDirection = "ascending" | "descending"

/** The direction each sort starts in: urgent first, earliest due date first, newest task first. */
export const DEFAULT_DIRECTION: Record<SortBy, SortDirection> = {
  priority: "descending",
  due: "ascending",
  created: "descending",
}

/** What each sort compares, from low to high (a more urgent priority is higher); null = not set. */
const SORT_VALUE: Record<SortBy, (task: Task) => string | number | null> = {
  priority: t => (t.priority === null ? null : PRIORITIES.length - PRIORITIES.indexOf(t.priority)),
  due: t => t.due,
  created: t => t.created,
}

/** What decides between tasks with the same value, each in its default direction. */
const TIE_BREAKERS: Record<SortBy, SortBy[]> = {
  priority: ["due"],
  due: ["priority"],
  created: ["priority", "due"],
}

/** Tasks without a value come last in both directions. */
function compareTasks(a: Task, b: Task, sortBy: SortBy, direction: SortDirection): number {
  const x = SORT_VALUE[sortBy](a)
  const y = SORT_VALUE[sortBy](b)
  if (x === y) return 0
  if (x === null) return 1
  if (y === null) return -1
  return x < y === (direction === "ascending") ? -1 : 1
}

/** Sorted by one value; the direction turns only that value around, not the tie-breakers (the last is the name). */
export function sortTasks(tasks: Task[], sortBy: SortBy, direction: SortDirection = DEFAULT_DIRECTION[sortBy]): Task[] {
  return [...tasks].sort((a, b) => {
    const order = compareTasks(a, b, sortBy, direction)
    if (order !== 0) return order
    for (const key of TIE_BREAKERS[sortBy]) {
      const tie = compareTasks(a, b, key, DEFAULT_DIRECTION[key])
      if (tie !== 0) return tie
    }
    return a.name.localeCompare(b.name)
  })
}

/** Open tasks that are overdue or due in the next 7 days, earliest first. */
export function dueSoon(tasks: Task[], today: string): Task[] {
  const limit = addDays(today, 7)
  return sortTasks(
    tasks.filter(t => isOpen(t) && t.due !== null && t.due <= limit),
    "due",
  )
}

/** Open tasks with urgent or high priority. */
export function highPriority(tasks: Task[]): Task[] {
  return sortTasks(
    tasks.filter(t => isOpen(t) && (t.priority === "urgent" || t.priority === "high")),
    "priority",
  )
}

/** Number of tasks per status, in STATUS_ORDER, leaving out statuses with no tasks. */
export function statusCounts(tasks: Task[]): { status: Status; count: number }[] {
  return STATUS_ORDER.map(status => ({ status, count: tasks.filter(t => t.status === status).length })).filter(
    s => s.count > 0,
  )
}

export function checklistProgress(checklist: ChecklistItem[]): ChecklistProgress | null {
  if (checklist.length === 0) return null
  return { done: checklist.filter(c => c.checked).length, total: checklist.length }
}

/** The plain text of a run of rich text. */
export const spanText = (spans: RichSpan[]) => spans.map(s => s.text).join("")

/** A bare http(s) URL in text, up to the next space; trimUrlEnd then drops the punctuation after it. */
const BARE_URL = /https?:\/\/[^\s<>"]+/g

/** True when the URL's last character is a ")" or "]" that closes a bracket opened earlier in it. */
function endsWithMatchedCloser(url: string): boolean {
  const pairs: Record<string, string> = { ")": "(", "]": "[" }
  const open: string[] = []
  let lastMatched = false
  for (const c of url) {
    lastMatched = false
    if (c === "(" || c === "[") open.push(c)
    else if (c in pairs) {
      // Brackets pair in order; an unmatched closer (e.g. "/)/") pairs with nothing.
      if (open.at(-1) === pairs[c]) {
        open.pop()
        lastMatched = true
      }
    }
  }
  return lastMatched
}

/**
 * The URL without the sentence's punctuation at its end: ".", ",", quotes and the like, and a ")" or
 * "]" only when it closes nothing inside the URL (so ".../Guide_(software)" keeps its ")").
 */
function trimUrlEnd(url: string): string {
  while (url.length > 0) {
    const last = url.at(-1) ?? ""
    const strayCloser = (last === ")" || last === "]") && !endsWithMatchedCloser(url)
    if (!".,;:!?'\"".includes(last) && !strayCloser) return url
    url = url.slice(0, -1)
  }
  return url
}

/** An http(s) URL with a host, as the browser reads it. */
function isWebUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    return (parsed.protocol === "http:" || parsed.protocol === "https:") && parsed.hostname !== ""
  } catch {
    return false
  }
}

/**
 * The spans with bare URLs turned into links, as Notion shows them. Migrated comments carry URLs as
 * plain text; spans that already link somewhere, and code, stay as they are.
 */
export function linkify(spans: RichSpan[]): RichSpan[] {
  return spans.flatMap(span => {
    if (span.href || span.code) return [span]
    const out: RichSpan[] = []
    let last = 0
    for (const m of span.text.matchAll(BARE_URL)) {
      const url = trimUrlEnd(m[0])
      if (!isWebUrl(url)) continue
      if (m.index > last) out.push({ ...span, text: span.text.slice(last, m.index) })
      out.push({ ...span, text: url, href: url })
      last = m.index + url.length
    }
    if (out.length === 0) return [span]
    if (last < span.text.length) out.push({ ...span, text: span.text.slice(last) })
    return out
  })
}

/** The body's top-level to-dos, as the checklist (nested to-dos are sub-steps of a step, not counted). */
export function checklistOf(body: BodyBlock[]): ChecklistItem[] {
  return body.flatMap(b =>
    b.kind === "todo" && spanText(b.text) ? [{ text: spanText(b.text), checked: b.checked }] : [],
  )
}

export interface ListFilters {
  statuses: Status[]
  releases: Release[]
  priorities: Priority[]
  tags: Tag[]
  hideDone: boolean
}

export const NO_FILTERS: ListFilters = { statuses: [], releases: [], priorities: [], tags: [], hideDone: false }

export function hasActiveFilters(f: ListFilters): boolean {
  return f.hideDone || f.statuses.length + f.releases.length + f.priorities.length + f.tags.length > 0
}

/** Values inside one filter are OR-ed; the filters are AND-ed. An empty filter matches everything. */
export function matchesFilters(task: Task, f: ListFilters): boolean {
  if (f.hideDone && !isOpen(task)) return false
  if (f.statuses.length > 0 && !f.statuses.includes(task.status)) return false
  if (f.releases.length > 0 && (task.release === null || !f.releases.includes(task.release))) return false
  if (f.priorities.length > 0 && (task.priority === null || !f.priorities.includes(task.priority))) return false
  if (f.tags.length > 0 && !task.tags.some(t => f.tags.includes(t))) return false
  return true
}

export interface ListRow {
  task: Task
  /** False when the parent is shown only because one of its subtasks matches the filters. */
  matches: boolean
  children: Task[]
}

export interface ListGroup {
  status: Status
  rows: ListRow[]
}

/**
 * Builds the List tab: top-level tasks grouped by their status, each with its matching subtasks.
 * A parent stays visible (dimmed) when only some of its subtasks match, so subtasks never lose their context.
 */
export function buildListGroups(
  tasks: Task[],
  filters: ListFilters,
  sortBy: SortBy,
  direction: SortDirection = DEFAULT_DIRECTION[sortBy],
): ListGroup[] {
  const ids = new Set(tasks.map(t => t.id))
  const childrenOf = new Map<string, Task[]>()
  for (const t of tasks) {
    if (t.parentId && ids.has(t.parentId)) {
      childrenOf.set(t.parentId, [...(childrenOf.get(t.parentId) ?? []), t])
    }
  }
  const topLevel = tasks.filter(t => !t.parentId || !ids.has(t.parentId))

  const rows: ListRow[] = []
  for (const task of topLevel) {
    const children = sortTasks(
      (childrenOf.get(task.id) ?? []).filter(c => matchesFilters(c, filters)),
      sortBy,
      direction,
    )
    const matches = matchesFilters(task, filters)
    if (matches || children.length > 0) rows.push({ task, matches, children })
  }

  return STATUS_ORDER.map(status => {
    const inGroup = rows.filter(r => r.task.status === status)
    const order = sortTasks(
      inGroup.map(r => r.task),
      sortBy,
      direction,
    )
    return { status, rows: order.map(t => inGroup.find(r => r.task === t)!) }
  }).filter(g => g.rows.length > 0)
}

export interface StatusChange {
  from: string
  to: string
  /** The "date, time" part as written in the comment. */
  when: string
  author: string
}

/**
 * "Status: old → new · 10 Dec 2026, 11:34 CET", then optionally " · more text". The date is
 * "d Mon yyyy", the time and time-zone label optional: CET, CEST, UTC, an offset like +01:00, or
 * UTC+1 / GMT+1. Text after the date (several events written in one comment) is the comment's rest.
 * Status names hold no "·", "→" or line break, so a comment whose first date doesn't parse never
 * matches on a later one (and the match can't backtrack across separators). Only the rest may span
 * several lines.
 */
const STATUS_COMMENT =
  /^Status: ([^·→\r\n]+?) → ([^·→\r\n]+?) · (\d{1,2} [A-Z][a-z]{2} \d{4}(?:, \d{1,2}:\d{2}(?: (?:[A-Z]{2,5}|[+-]\d{2}:?\d{2}|(?:UTC|GMT)[+-]\d{1,2}(?::?\d{2})?))?)?)(?: · ([\s\S]+))?$/

interface ParsedStatusComment {
  change: StatusChange
  /** What follows the date, as a comment of its own; null when the comment is only the status change. */
  rest: Comment | null
}

/**
 * A status comment split into its status change and the rest, or null for any other comment. A
 * comment that starts with "Status:" without a recognised date stays a plain comment, so no text is
 * ever hidden.
 */
function parseStatusComment(c: Comment): ParsedStatusComment | null {
  const trimmed = c.text.trim()
  const m = STATUS_COMMENT.exec(trimmed)
  if (!m) return null
  const change = { from: m[1], to: m[2], when: m[3], author: c.author }
  const tail = m[4]?.trim()
  if (!tail) return { change, rest: null }
  // `text` is trimmed (plainText) but the spans are not: the rest is measured in the spans' own text,
  // where it ends where their trimmed text ends. Spans that don't hold the same text give it unmarked.
  const spansText = c.rich.map(s => s.text).join("")
  const end = spansText.trimEnd().length
  const rich = spansText.trim() === trimmed ? sliceRich(c.rich, end - tail.length, end) : [{ text: tail }]
  return {
    change,
    rest: { id: `${c.id}-rest`, author: c.author, created: c.created, text: tail, rich },
  }
}

/** The spans covering characters [start, end) of their joined text, cut at both ends. */
function sliceRich(spans: RichSpan[], start: number, end: number): RichSpan[] {
  const out: RichSpan[] = []
  let pos = 0
  for (const span of spans) {
    const from = Math.max(start, pos)
    const to = Math.min(end, pos + span.text.length)
    if (from < to) out.push({ ...span, text: span.text.slice(from - pos, to - pos) })
    pos += span.text.length
  }
  return out
}

/** Status changes parsed from "Status: old → new · date, time" comments, newest first. */
export function statusHistory(task: Pick<TaskContent, "comments">): StatusChange[] {
  const changes: StatusChange[] = []
  for (const c of task.comments) {
    const parsed = parseStatusComment(c)
    if (parsed) changes.push(parsed.change)
  }
  return changes.reverse()
}

/**
 * Comments for the Comments panel: every comment that isn't a status change (those go to the status
 * history panel), plus the text after the date of a status comment that carries more, as its own
 * comment at the same time.
 */
export function discussionComments(task: Pick<TaskContent, "comments">): Comment[] {
  return task.comments.flatMap(c => {
    const parsed = parseStatusComment(c)
    if (!parsed) return [c]
    return parsed.rest ? [parsed.rest] : []
  })
}

/** Open blockers: a task is blocked only while a task it depends on is still open. */
export function openBlockers(task: Task, byId: Map<string, Task>): Task[] {
  return task.blockedBy.map(id => byId.get(id)).filter((t): t is Task => t !== undefined && isOpen(t))
}

export interface AreaGroup {
  area: Area | null
  /** Heading for the group; null when no project has an area (one plain list, no heading). */
  label: string | null
  projects: Project[]
}

/**
 * The sidebar's groups: one per Area in AREAS order, then projects without an area ("No area").
 * Empty groups are left out; projects keep their order (by name) inside a group.
 */
export function groupByArea(projects: Project[]): AreaGroup[] {
  if (projects.every(p => p.area === null)) return projects.length ? [{ area: null, label: null, projects }] : []
  const groups: AreaGroup[] = [...AREAS, null].map(area => ({
    area,
    label: area ?? "No area",
    projects: projects.filter(p => p.area === area),
  }))
  return groups.filter(g => g.projects.length > 0)
}

/** A project's docs, most recently edited first (the Docs tab and the task window's Linked docs). */
export function projectDocsOf(docs: Doc[], projectId: string | null): Doc[] {
  if (projectId === null) return []
  return docs.filter(d => d.projectId === projectId).sort((a, b) => b.lastEdited.localeCompare(a.lastEdited))
}
