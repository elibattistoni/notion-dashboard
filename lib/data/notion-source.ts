// Notion source, browser side: it only calls the local server's API routes (app/api/**/route.local.ts).
// The token and the Notion SDK stay on the server (lib/notion/). Only the local build imports this
// module (app/layout.local.tsx), so the demo export never contains it.

import { DataSourceError, type DataSource } from "./source"
import type { DocContent, TaskComments, TaskContent, TaskTimeLog, Workspace } from "./types"

/** Body of an API error response. */
export interface ApiError {
  error: string
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null
const arrays = (v: unknown, keys: string[]): v is Record<string, unknown> =>
  isObject(v) && keys.every(k => Array.isArray(v[k]))

/** The top-level shape the views rely on. The server builds the rows, so they aren't checked one by one. */
export function isWorkspace(v: unknown): v is Workspace {
  return arrays(v, ["projects", "tasks", "docs"])
}

export function isTaskContent(v: unknown): v is TaskContent {
  return (
    arrays(v, ["body", "checklist", "comments"]) &&
    typeof v.bodyTruncated === "boolean" &&
    typeof v.bodyReadFailed === "boolean" &&
    typeof v.commentsTruncated === "boolean"
  )
}

export function isTaskComments(v: unknown): v is TaskComments {
  return arrays(v, ["comments"]) && typeof v.commentsTruncated === "boolean"
}

export function isTaskTimeLog(v: unknown): v is TaskTimeLog {
  return arrays(v, ["entries"]) && typeof v.truncated === "boolean"
}

export function isDocContent(v: unknown): v is DocContent {
  return arrays(v, ["body"]) && typeof v.bodyTruncated === "boolean" && typeof v.bodyReadFailed === "boolean"
}

async function getJson<T>(url: string, valid: (body: unknown) => body is T, signal?: AbortSignal): Promise<T> {
  let res: Response
  try {
    res = await fetch(url, { signal, cache: "no-store", headers: { Accept: "application/json" } })
  } catch (e) {
    if (signal?.aborted) throw e
    throw new DataSourceError("Couldn't reach the local server. Is it still running?")
  }
  let body: unknown
  let readable = true
  try {
    body = await res.json()
  } catch (e) {
    if (signal?.aborted) throw e
    readable = false
  }
  if (!res.ok) {
    const message =
      isObject(body) && typeof body.error === "string" ? body.error : `The local server answered ${res.status}.`
    throw new DataSourceError(message, res.status === 404)
  }
  // E.g. a response cut off after its headers: treated as a failed load, never as data.
  if (!readable || !valid(body)) throw new DataSourceError("The local server sent an incomplete answer.")
  return body
}

export function createNotionSource(): DataSource {
  return {
    kind: "notion",
    loadWorkspace: signal => getJson("/api/workspace", isWorkspace, signal),
    loadTaskContent: (taskId, signal) =>
      getJson(`/api/tasks/${encodeURIComponent(taskId)}/content`, isTaskContent, signal),
    loadTaskComments: (taskId, signal) =>
      getJson(`/api/tasks/${encodeURIComponent(taskId)}/comments`, isTaskComments, signal),
    loadTaskTimeLog: (taskId, signal) =>
      getJson(`/api/tasks/${encodeURIComponent(taskId)}/time-log`, isTaskTimeLog, signal),
    loadDocContent: (docId, signal) => getJson(`/api/docs/${encodeURIComponent(docId)}/content`, isDocContent, signal),
  }
}
