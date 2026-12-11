// The app's data model. It mirrors the Work Hub schema in Notion (see the Project brief, "Data model"),
// and every data source (Notion or demo, lib/data/source.ts) returns it in this shape.

export const STATUSES = ["todo", "in progress", "done", "merged", "released", "retired"] as const
export type Status = (typeof STATUSES)[number]

export const PRIORITIES = ["urgent", "high", "normal", "low"] as const
export type Priority = (typeof PRIORITIES)[number]

export const RELEASES = ["R0.0", "R0.1", "R0.2", "R0.3", "R0.4", "R1.0", "Later"] as const
export type Release = (typeof RELEASES)[number]

export const TAGS = ["security", "learning"] as const
export type Tag = (typeof TAGS)[number]

export const TASK_TYPES = ["task", "bug", "milestone"] as const
export type TaskType = (typeof TASK_TYPES)[number]

export const DOC_TYPES = ["Brief", "Spec", "Review", "Notes", "Decision log", "Plan"] as const
export type DocType = (typeof DOC_TYPES)[number]

export const PROJECT_TYPES = ["Personal", "Client"] as const
export type ProjectType = (typeof PROJECT_TYPES)[number]

/** Work Hub › Projects › Area, in the order the sidebar shows the groups. */
export const AREAS = ["Portfolio", "Freelance", "AI & GitHub"] as const
export type Area = (typeof AREAS)[number]

/** Work Hub › Time log › Source: who logged a stretch of work. */
export const TIME_SOURCES = ["Claude", "Codex", "dashboard", "manual"] as const
export type TimeSource = (typeof TIME_SOURCES)[number]

/** Work Hub › Projects › Stage: whether a project is being worked on. */
export const STAGES = ["active", "backlog", "paused"] as const
export type Stage = (typeof STAGES)[number]

export interface ChecklistItem {
  text: string
  checked: boolean
}

export interface ChecklistProgress {
  done: number
  total: number
}

export interface Comment {
  id: string
  author: string
  /** Local date-time, YYYY-MM-DDTHH:MM:SS */
  created: string
  /** Plain text: the status history reads "Status: a → b · …" from it. */
  text: string
  /** The same text with its marks and links, for the Comments panel. */
  rich: RichSpan[]
}

/** A row of the Tasks database: its properties only. The page body and comments are TaskContent. */
export interface Task {
  id: string
  name: string
  /** null: the task has no project. */
  projectId: string | null
  status: Status
  priority: Priority | null
  type: TaskType
  release: Release | null
  tags: Tag[]
  /** Date, YYYY-MM-DD */
  due: string | null
  /** Local date-time (YYYY-MM-DDTHH:MM:SS), or a date (YYYY-MM-DD) when Notion has no time. */
  start: string | null
  /** Local date-time (YYYY-MM-DDTHH:MM:SS), or a date (YYYY-MM-DD) when Notion has no time. */
  completed: string | null
  parentId: string | null
  blockedBy: string[]
  blocking: string[]
  /** True when a source couldn't read every Blocked by entry: blockedBy is partial. */
  blockedByTruncated: boolean
  /** True when a source couldn't read every Blocking entry: blocking is partial. */
  blockingTruncated: boolean
  branch: string | null
  prLink: string | null
  /** Checklist progress, when the source knows it without loading the page body; null otherwise. */
  checklistProgress: ChecklistProgress | null
  /**
   * Tracked time in whole minutes: the sum of the task's Time log entries (Tasks › Time spent (min)).
   * 0 when nothing is logged; null when the source can't tell (a missing column, a result Notion
   * couldn't work out).
   */
  timeSpentMin: number | null
  /**
   * True when the task has more Time log entries than Notion returns with the task (25): Notion's
   * docs say the total may then leave some out. The Time log panel lists the entries themselves.
   */
  timeSpentPartial: boolean
  /** When the task was added to Notion: local date-time, YYYY-MM-DDTHH:MM:SS */
  created: string
  /** Local date-time, YYYY-MM-DDTHH:MM:SS */
  lastEdited: string
}

/** Notion's text colours; each also exists as a highlight, "<name>_background". */
export const NOTION_HUES = ["gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"] as const

/** A text colour or a highlight. Notion's "default" is no colour, so it is left out. */
export type NotionColor = (typeof NOTION_HUES)[number] | `${(typeof NOTION_HUES)[number]}_background`

/** A run of text with one set of marks, as Notion splits rich text. */
export interface RichSpan {
  text: string
  bold?: true
  italic?: true
  strikethrough?: true
  underline?: true
  code?: true
  color?: NotionColor
  /** Only http(s) and mailto links; any other scheme is dropped and the text stays plain. */
  href?: string
}

/** Blocks that hold text and may hold nested blocks (a list item's sub-items, a toggle's content). */
export type TextBlockKind = "paragraph" | "quote" | "callout" | "bulleted" | "numbered" | "toggle"

/**
 * One block of a page body, in a shape both sources can produce. Nested blocks are read up to a fixed
 * depth and request budget (see lib/notion/content.ts); what is past it sets bodyTruncated.
 */
export type BodyBlock =
  | { kind: TextBlockKind; text: RichSpan[]; children: BodyBlock[]; color?: NotionColor }
  /** toggleable: a Notion toggle heading, folded with its children under it. */
  | {
      kind: "heading"
      level: 1 | 2 | 3 | 4
      text: RichSpan[]
      children: BodyBlock[]
      toggleable?: true
      color?: NotionColor
    }
  | { kind: "todo"; text: RichSpan[]; checked: boolean; children: BodyBlock[]; color?: NotionColor }
  | { kind: "code"; code: string; language: string | null }
  | { kind: "table"; columnHeader: boolean; rowHeader: boolean; rows: RichSpan[][][] }
  | { kind: "divider" }
  /**
   * An image, embed or sub-page: one line that links to it in Notion (no image proxy: the CSP keeps
   * img-src 'self'). href: the block in its page, or the sub-page itself; absent in the demo, which
   * has no Notion pages. title: a sub-page's title.
   */
  | { kind: "inNotion"; what: InNotionKind; href?: string; title?: string }
  /** Any other block the dashboard doesn't draw (file, video, columns…): a hint to open Notion. */
  | { kind: "unsupported"; type: string }

/** Blocks drawn as one line that links to Notion (BodyBlock "inNotion"). */
export type InNotionKind = "image" | "embed" | "sub-page"

/**
 * What an open task window loads on its own: the page body and the page-level comments.
 * Separate from Task because Notion serves them in other requests, and because comments don't change
 * the page's Last edited, so the open window polls them by itself.
 */
export interface TaskContent {
  /** The page body, in order, to-dos included. */
  body: BodyBlock[]
  /** The page's top-level to-do blocks (checklistOf(body)), for the checklist progress. */
  checklist: ChecklistItem[]
  /** Page-level comments, oldest first. "Status: a → b · …" comments feed the status history. */
  comments: Comment[]
  /** True when the page has more blocks than a source reads (body and checklist are partial). */
  bodyTruncated: boolean
  /**
   * True when part of the body couldn't be read (a nested read failed or ran out of time), not because
   * of a size limit: reading again may complete it. bodyTruncated is true too.
   */
  bodyReadFailed: boolean
  /** True when the page has more comments than a source reads (comments and status history are partial). */
  commentsTruncated: boolean
}

/** A task's page-level comments alone: an open task window polls them, as they don't change Last edited. */
export type TaskComments = Pick<TaskContent, "comments" | "commentsTruncated">

/**
 * What an open doc window loads: the page body, read like a task's (bodyTruncated and bodyReadFailed
 * mean the same) but with higher limits, and without comments or a checklist.
 */
export type DocContent = Pick<TaskContent, "body" | "bodyTruncated" | "bodyReadFailed">

/** A row of the Time log database: one stretch of work on a task. */
export interface TimeEntry {
  id: string
  /**
   * When the work started: local date-time (YYYY-MM-DDTHH:MM:SS), or a date (YYYY-MM-DD) when Notion
   * has no time. A row without a Start (a manual row with minutes only) gives the time it was created.
   */
  start: string
  /** Whole minutes (Time log › Minutes); null when Notion couldn't work them out. */
  minutes: number | null
  source: TimeSource | null
}

/** What the task window's Time log panel loads: the task's entries, newest first. */
export interface TaskTimeLog {
  entries: TimeEntry[]
  /** True when the task has more entries than a source reads (the list is partial). */
  truncated: boolean
}

export interface Project {
  id: string
  name: string
  /** null: no area set (the sidebar lists these last). */
  area: Area | null
  type: ProjectType | null
  /** null: no stage set in Notion (the sidebar filter counts it as active). */
  stage: Stage | null
}

export interface Doc {
  id: string
  name: string
  projectId: string | null
  type: DocType | null
  /** Local date-time, YYYY-MM-DDTHH:MM:SS */
  lastEdited: string
}

/** Everything the lists and the dashboard need, loaded in one go. */
export interface Workspace {
  projects: Project[]
  tasks: Task[]
  docs: Doc[]
}
