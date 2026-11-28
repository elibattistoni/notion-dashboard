// Notion source, browser side: it only calls the local server's API routes (app/api/**/route.local.ts).
// The token and the Notion SDK stay on the server (lib/notion/). Only the local build imports this
// module (app/layout.local.tsx), so the demo export never contains it.

import { DataSourceError, type DataSource } from "./source"
import type { TaskContent, Workspace } from "./types"

/** Body of an API error response. */
export interface ApiError {
  error: string
}

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  let res: Response
  try {
    res = await fetch(url, { signal, cache: "no-store", headers: { Accept: "application/json" } })
  } catch (e) {
    if (signal?.aborted) throw e
    throw new DataSourceError("Couldn't reach the local server. Is it still running?")
  }
  const body: unknown = await res.json().catch(() => null)
  if (!res.ok) {
    const message =
      typeof body === "object" && body !== null && typeof (body as ApiError).error === "string"
        ? (body as ApiError).error
        : `The local server answered ${res.status}.`
    throw new DataSourceError(message, res.status === 404)
  }
  return body as T
}

export function createNotionSource(): DataSource {
  return {
    kind: "notion",
    loadWorkspace: signal => getJson<Workspace>("/api/workspace", signal),
    loadTaskContent: (taskId, signal) =>
      getJson<TaskContent>(`/api/tasks/${encodeURIComponent(taskId)}/content`, signal),
  }
}
