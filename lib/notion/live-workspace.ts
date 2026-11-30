import "server-only"
import type { Doc, Project, Task, Workspace } from "@/lib/data/types"
import { rateLimitWaitMs } from "./errors"
import { readWorkspace } from "./workspace"

// Live updates, server side. The server keeps the last workspace it read (the only cache: Notion stays
// the database) and keeps it current with "changed since" queries: one query per data source, a handful
// of rows. Every browser tab polls the same snapshot, so more tabs don't mean more Notion requests.
//
// - Last edited is rounded down to the minute, and this machine's clock can differ from Notion's: each
//   check asks for the rows edited since one full minute before the previous check started. Rows seen
//   before come back and replace themselves with their current values (the merge compares nothing by
//   timestamp).
// - "Changed since" can't see rows that left: a page moved to the trash is no longer returned. A full
//   read every FULL_READ_MS drops them, and also picks up any change Notion didn't stamp on the row.
// - A 429 from Notion starts a cooldown as long as its Retry-After (errors.ts): until it ends, every
//   tab gets the same error without a request. (The SDK's own retry waits at most 5 s, client.ts.)

/** A check younger than this is served from the snapshot without asking Notion (many tabs, focus events). */
export const MIN_CHECK_GAP_MS = 5_000

/** How often a check reads everything instead of the changed rows (drops trashed rows). */
export const FULL_READ_MS = 5 * 60_000

/** How far before the previous check's start "changed since" begins: Last edited is rounded down to the minute. */
export const SINCE_OVERLAP_MS = 60_000

interface Snapshot {
  projects: Map<string, Project>
  tasks: Map<string, Task>
  docs: Map<string, Doc>
  /** Start of the last full read. */
  fullAt: number
  /** Start of the last successful check (full or changed rows). */
  checkedAt: number
  /** The workspace as the API returns it, built once per check. */
  view: Workspace
}

const byId = <T extends { id: string }>(rows: T[]) => new Map(rows.map(r => [r.id, r]))

function viewOf(s: Pick<Snapshot, "projects" | "tasks" | "docs">): Workspace {
  return {
    projects: [...s.projects.values()].sort((a, b) => a.name.localeCompare(b.name)),
    tasks: [...s.tasks.values()],
    docs: [...s.docs.values()],
  }
}

/** The start of "changed since": a full minute before `checkedAt`, rounded down to the minute, in UTC. */
export function sinceOf(checkedAt: number): string {
  const ms = checkedAt - SINCE_OVERLAP_MS
  return new Date(ms - (ms % 60_000)).toISOString()
}

export interface LiveWorkspaceOptions {
  /** Reads every row, or only the rows edited at or after `sinceISO`. */
  read?: (sinceISO?: string) => Promise<Workspace>
  now?: () => number
}

export function createLiveWorkspace({ read = readWorkspace, now = Date.now }: LiveWorkspaceOptions = {}) {
  let snapshot: Snapshot | undefined
  let inFlight: Promise<Workspace> | undefined
  /** The last check: its start, and for a failure the error and the end of its wait (a 429's Retry-After, else the gap). */
  let last: { at: number; ok: true } | { at: number; ok: false; error: unknown; waitMs: number } | undefined

  async function check(startedAt: number): Promise<Workspace> {
    const current = snapshot
    if (!current || startedAt - current.fullAt >= FULL_READ_MS) {
      const all = await read()
      const rows = { projects: byId(all.projects), tasks: byId(all.tasks), docs: byId(all.docs) }
      snapshot = { ...rows, fullAt: startedAt, checkedAt: startedAt, view: viewOf(rows) }
    } else {
      const changed = await read(sinceOf(current.checkedAt))
      // Applied in one go once every query has answered: a failed check changes nothing.
      const rows = {
        projects: new Map([...current.projects, ...byId(changed.projects)]),
        tasks: new Map([...current.tasks, ...byId(changed.tasks)]),
        docs: new Map([...current.docs, ...byId(changed.docs)]),
      }
      snapshot = { ...rows, fullAt: current.fullAt, checkedAt: startedAt, view: viewOf(rows) }
    }
    return snapshot.view
  }

  return {
    /**
     * The current workspace. Asks Notion at most once per MIN_CHECK_GAP_MS, however many tabs poll:
     * a request in the gap gets the last answer (the snapshot, or the same error), and a request while
     * a check runs shares it. After a 429 the same error comes back until Notion's Retry-After is over.
     */
    load(): Promise<Workspace> {
      if (inFlight) return inFlight
      const startedAt = now()
      if (last && !last.ok && startedAt - last.at < last.waitMs) return Promise.reject(last.error)
      if (last && startedAt - last.at < MIN_CHECK_GAP_MS && snapshot) return Promise.resolve(snapshot.view)
      const run = check(startedAt).then(
        view => {
          last = { at: startedAt, ok: true }
          return view
        },
        (error: unknown) => {
          last = { at: startedAt, ok: false, error, waitMs: Math.max(MIN_CHECK_GAP_MS, rateLimitWaitMs(error) ?? 0) }
          throw error
        },
      )
      inFlight = run
      void run
        .finally(() => {
          if (inFlight === run) inFlight = undefined
        })
        .catch(() => {}) // the callers handle the error; this chain only clears the shared check
      return run
    },
  }
}

const live = createLiveWorkspace()

/** The workspace for the API route: see createLiveWorkspace. */
export const loadWorkspace = () => live.load()
