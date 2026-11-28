// Types for the UI prototype. They mirror the Work Hub schema in Notion (see the Project brief,
// "Data model"), so the components can move to real data in R0.1 without changing shape.

export const STATUSES = ["todo", "in progress", "done", "merged", "released", "retired"] as const
export type Status = (typeof STATUSES)[number]

export const PRIORITIES = ["urgent", "high", "normal", "low"] as const
export type Priority = (typeof PRIORITIES)[number]

export const RELEASES = ["R0.0", "R0.1", "R0.2", "R0.3", "R0.4", "R1.0", "Later"] as const
export type Release = (typeof RELEASES)[number]

export const TAGS = ["security", "learning"] as const
export type Tag = (typeof TAGS)[number]

export type TaskType = "task" | "bug" | "milestone"

export const DOC_TYPES = ["Brief", "Spec", "Review", "Notes", "Decision log", "Plan"] as const
export type DocType = (typeof DOC_TYPES)[number]

export interface ChecklistItem {
  text: string
  checked: boolean
}

export interface Comment {
  id: string
  author: string
  /** ISO date-time */
  created: string
  text: string
}

export interface Task {
  id: string
  name: string
  projectId: string
  status: Status
  priority: Priority | null
  type: TaskType
  release: Release | null
  tags: Tag[]
  /** ISO date (YYYY-MM-DD) */
  due: string | null
  /** ISO date-time */
  start: string | null
  /** ISO date-time */
  completed: string | null
  parentId: string | null
  blockedBy: string[]
  blocking: string[]
  branch: string | null
  prLink: string | null
  /** Paragraphs of the page body, before the checklist. */
  description: string[]
  /** The page's to-do blocks. */
  checklist: ChecklistItem[]
  /** Page-level comments, oldest first. "Status: a → b · …" comments feed the status history. */
  comments: Comment[]
  docIds: string[]
  /** ISO date-time */
  lastEdited: string
}

export interface Project {
  id: string
  name: string
  type: "Personal" | "Client"
}

export interface Doc {
  id: string
  name: string
  projectId: string
  type: DocType
  /** ISO date-time */
  lastEdited: string
}

export interface Workspace {
  projects: Project[]
  tasks: Task[]
  docs: Doc[]
}
