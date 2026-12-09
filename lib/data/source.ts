// The one interface the views read through. Two implementations:
// - Notion (lib/data/notion-source.ts): the local server's API routes, which read Notion server-side.
// - Demo (lib/data/demo-source.ts): made-up data built in the browser, for the static export.
// Which one a build uses is decided by its root layout (app/layout.local.tsx or app/layout.demo.tsx).

import type { DocContent, TaskComments, TaskContent, TaskTimeLog, Workspace } from "./types"

export type SourceKind = "notion" | "demo"

export interface DataSource {
  kind: SourceKind
  /** Projects, tasks (properties only) and docs. */
  loadWorkspace(signal?: AbortSignal): Promise<Workspace>
  /** The body and page-level comments of one task. */
  loadTaskContent(taskId: string, signal?: AbortSignal): Promise<TaskContent>
  /** The page-level comments of one task alone: an open task window polls them (see useTaskContent). */
  loadTaskComments(taskId: string, signal?: AbortSignal): Promise<TaskComments>
  /** The Time log entries of one task, newest first: the task window's Time log panel loads them. */
  loadTaskTimeLog(taskId: string, signal?: AbortSignal): Promise<TaskTimeLog>
  /** The body of one doc (a row of the Documents database). */
  loadDocContent(docId: string, signal?: AbortSignal): Promise<DocContent>
}

/** A load that failed. Its message is written for the UI and never contains secrets. */
export class DataSourceError extends Error {
  name = "DataSourceError"
  constructor(
    message: string,
    /** True when retrying can't help (e.g. the task doesn't exist). */
    readonly permanent = false,
  ) {
    super(message)
  }
}

/** The message to show for any failed load. */
export function errorMessage(e: unknown): string {
  return e instanceof DataSourceError ? e.message : "Something went wrong while loading."
}
