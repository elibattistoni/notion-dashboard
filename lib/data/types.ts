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
  text: string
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
  docIds: string[]
  /** Checklist progress, when the source knows it without loading the page body; null otherwise. */
  checklistProgress: ChecklistProgress | null
  /** Local date-time, YYYY-MM-DDTHH:MM:SS */
  lastEdited: string
}

/**
 * What an open task window loads on its own: the page body and the page-level comments.
 * Separate from Task because Notion serves them in other requests, and because comments don't change
 * the page's Last edited, so the open window polls them by itself.
 */
export interface TaskContent {
  /** Text blocks of the page body, in order (paragraphs, headings, list items). */
  description: string[]
  /** The page's to-do blocks. */
  checklist: ChecklistItem[]
  /** Page-level comments, oldest first. "Status: a → b · …" comments feed the status history. */
  comments: Comment[]
  /** True when the page has more blocks than a source reads (description and checklist are partial). */
  bodyTruncated: boolean
  /** True when the page has more comments than a source reads (comments and status history are partial). */
  commentsTruncated: boolean
}

export interface Project {
  id: string
  name: string
  /** null: no area set (the sidebar lists these last). */
  area: Area | null
  type: ProjectType | null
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
