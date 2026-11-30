import "server-only"
import type { Doc, Project, Task, Workspace } from "@/lib/data/types"
import { notionTokenGeneration } from "./client"
import { rateLimitWaitMs } from "./errors"
import { readWorkspace } from "./workspace"

// Live updates, server side. The server keeps the last workspace it read (the only cache: Notion stays
// the database) and keeps it current with "changed since" queries: one query per data source, a handful
// of rows. Every browser tab polls the same snapshot, so more tabs don't mean more Notion requests.
//
// - Last edited is rounded down to the minute, and this machine's clock can differ from Notion's: each
//   check asks for the rows edited since SINCE_OVERLAP_MS (2 min) before the previous check started,
//   so a clock up to about a minute ahead or behind misses nothing. Rows seen before come back and
//   replace themselves with their current values (the merge compares nothing by timestamp).
// - Elapsed times (the gap between checks, the full read, a 429's wait) use a monotonic clock: a change
//   of this machine's clock can't freeze the checks or skip a full read. The wall clock only gives the
//   "changed since" date sent to Notion.
// - "Changed since" can't see rows that left: a page moved to the trash is no longer returned. A full
//   read every FULL_READ_MS drops them, and also picks up any change Notion didn't stamp on the row.
// - A 429 from Notion pauses every request this server sends until its Retry-After is over (client.ts),
//   and here every tab gets the same error without even starting a check until then.
// - After the token is renewed (a 401, client.ts), the next answer comes from a full read: a new token
//   may see fewer pages, and rows read with the old one must not stay in the snapshot.

/** A check younger than this is served from the snapshot without asking Notion (many tabs, focus events). */
export const MIN_CHECK_GAP_MS = 5_000

/** How often a check reads everything instead of the changed rows (drops trashed rows). */
export const FULL_READ_MS = 5 * 60_000

/**
 * How far before the previous check's start "changed since" begins: one minute because Last edited is
 * rounded down to the minute, one more for a difference between this machine's clock and Notion's.
 * It costs a few more rows per query, not more requests.
 */
export const SINCE_OVERLAP_MS = 2 * 60_000

interface Snapshot {
  projects: Map<string, Project>
  tasks: Map<string, Task>
  docs: Map<string, Doc>
  /** Start of the last full read (monotonic clock). */
  fullAt: number
  /** Start of the last successful check, full or changed rows (wall clock, ms since epoch: for sinceOf). */
  checkedAt: number
  /** The token generation the rows were read with (client.ts). */
  token: number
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

/** The start of "changed since": SINCE_OVERLAP_MS before `checkedAt`, rounded down to the minute, in UTC. */
export function sinceOf(checkedAt: number): string {
  const ms = checkedAt - SINCE_OVERLAP_MS
  return new Date(ms - (ms % 60_000)).toISOString()
}

export interface LiveWorkspaceOptions {
  /** Reads every row, or only the rows edited at or after `sinceISO`. */
  read?: (sinceISO?: string) => Promise<Workspace>
  /** Wall clock, ms since epoch: only for the "changed since" date sent to Notion. */
  now?: () => number
  /** Monotonic clock, ms: for every elapsed time. */
  elapsed?: () => number
  /** Changes each time the Notion token is renewed (client.ts). */
  tokenGeneration?: () => number
}

export function createLiveWorkspace({
  read = readWorkspace,
  now = Date.now,
  elapsed = () => performance.now(),
  tokenGeneration = notionTokenGeneration,
}: LiveWorkspaceOptions = {}) {
  let snapshot: Snapshot | undefined
  let inFlight: Promise<Workspace> | undefined
  /**
   * The last check (monotonic clock). A success: when it started. A failure: when the error arrived,
   * the error, and how long to wait from then (a 429's Retry-After, else the gap). A wait counted from
   * the start would end early by however long the check took.
   */
  let last: { at: number; ok: true } | { at: number; ok: false; error: unknown; waitMs: number } | undefined

  async function readAll(startedAt: number, wallAt: number, again = false): Promise<Workspace> {
    const token = tokenGeneration()
    const all = await read()
    // The token was renewed while this read ran: some rows may come from the old one, so read once more.
    // Only once: after a second renewal the rows go out, stored with the older token, and the next
    // check reads everything again.
    if (!again && tokenGeneration() !== token) return readAll(startedAt, wallAt, true)
    const rows = { projects: byId(all.projects), tasks: byId(all.tasks), docs: byId(all.docs) }
    snapshot = { ...rows, fullAt: startedAt, checkedAt: wallAt, token, view: viewOf(rows) }
    return snapshot.view
  }

  async function check(startedAt: number, wallAt: number): Promise<Workspace> {
    const current = snapshot
    if (!current || startedAt - current.fullAt >= FULL_READ_MS || current.token !== tokenGeneration()) {
      return readAll(startedAt, wallAt)
    }
    const changed = await read(sinceOf(current.checkedAt))
    // The token was renewed during this check: its rows can't be merged into rows read with the old one.
    if (current.token !== tokenGeneration()) return readAll(startedAt, wallAt)
    // Applied in one go once every query has answered: a failed check changes nothing.
    const rows = {
      projects: new Map([...current.projects, ...byId(changed.projects)]),
      tasks: new Map([...current.tasks, ...byId(changed.tasks)]),
      docs: new Map([...current.docs, ...byId(changed.docs)]),
    }
    snapshot = { ...rows, fullAt: current.fullAt, checkedAt: wallAt, token: current.token, view: viewOf(rows) }
    return snapshot.view
  }

  return {
    /** The last workspace read, without asking Notion; undefined before the first read. */
    current(): Workspace | undefined {
      return snapshot?.view
    },
    /**
     * The current workspace. Asks Notion at most once per MIN_CHECK_GAP_MS, however many tabs poll:
     * a request in the gap gets the last answer (the snapshot, or the same error), and a request while
     * a check runs shares it. After a 429 the same error comes back until Notion's Retry-After is over.
     */
    load(): Promise<Workspace> {
      if (inFlight) return inFlight
      const startedAt = elapsed()
      if (last && !last.ok && startedAt - last.at < last.waitMs) return Promise.reject(last.error)
      // Only rows read with the current token (a request for a task's page may have renewed it meanwhile).
      if (last && startedAt - last.at < MIN_CHECK_GAP_MS && snapshot?.token === tokenGeneration()) {
        return Promise.resolve(snapshot.view)
      }
      const run = check(startedAt, now()).then(
        view => {
          last = { at: startedAt, ok: true }
          return view
        },
        (error: unknown) => {
          last = { at: elapsed(), ok: false, error, waitMs: Math.max(MIN_CHECK_GAP_MS, rateLimitWaitMs(error) ?? 0) }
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

/**
 * True when `taskId` is a row of the Tasks data source, as the live snapshot knows it: the comments
 * route checks this instead of reading the page from Notion (a request saved per poll). It asks Notion
 * only when there is no snapshot yet (e.g. the server restarted while a window stayed open), through
 * the same shared check as the workspace route.
 */
export async function isKnownTask(taskId: string, current = live): Promise<boolean> {
  const workspace = current.current() ?? (await current.load())
  return workspace.tasks.some(t => t.id === taskId)
}
