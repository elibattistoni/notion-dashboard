"use client"

// Loads the workspace from this build's data source (Notion or demo) after the page has loaded, keeps
// it current (checks again every POLL_MS while the window is visible, see lib/data/polling.ts), and
// keeps "today". Every view reads through useData() / useReadyData(), never from a source directly.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"
import { useDataSource } from "@/components/sources/SourceContext"
import { startPolling } from "@/lib/data/polling"
import { errorMessage, type SourceKind } from "@/lib/data/source"
import { currentDay, subscribeToDayChanges } from "@/lib/data/today"
import type { TaskContent, Workspace } from "@/lib/data/types"

export type LoadStatus = "loading" | "ready" | "error"

export interface DataState {
  source: SourceKind
  /** "ready" once the workspace is loaded and today is known. It stays "ready" when a later check fails. */
  status: LoadStatus
  /** Safe to show; set when status is "error" (no load has worked yet). */
  error: string | null
  /** Empty until the first load succeeds. */
  workspace: Workspace
  /** Local date (YYYY-MM-DD); null before hydration. */
  today: string | null
  /** ms since epoch of the last successful check: the data is as of then. */
  lastSync: number | null
  /** Safe to show; set when the latest check failed after an earlier one worked (the data shown is older). */
  refreshError: string | null
  /** Number of manual retries (Try again). Loads that failed before retry with it, task content included. */
  retries: number
  reload: () => void
}

const Ctx = createContext<DataState | null>(null)

export const EMPTY_WORKSPACE: Workspace = { projects: [], tasks: [], docs: [] }

/**
 * Today's local date. null on the server and during hydration, so the server HTML (or the prebuilt
 * demo page) and the first browser render match; then the viewer's day. It moves to the next day at
 * midnight, on focus, and on any re-render (e.g. after a poll).
 */
export function useToday(): string | null {
  return useSyncExternalStore(subscribeToDayChanges, currentDay, () => null)
}

interface Loaded {
  status: LoadStatus
  workspace: Workspace
  error: string | null
  lastSync: number | null
  refreshError: string | null
}

export function DataProvider({ children }: { children: React.ReactNode }) {
  const source = useDataSource()
  const today = useToday()
  const [loaded, setLoaded] = useState<Loaded>({
    status: "loading",
    workspace: EMPTY_WORKSPACE,
    error: null,
    lastSync: null,
    refreshError: null,
  })
  const [attempt, setAttempt] = useState(0)
  /** The last workspace received, serialized: a check that brings nothing new keeps the same object. */
  const lastJson = useRef<string | null>(null)

  // Runs only in the browser, after hydration: the demo builds its data here, Notion is fetched here.
  // A failed first load shows the error and keeps retrying (with a growing wait); a failed later check
  // keeps the data on screen and says it is older.
  useEffect(
    () =>
      startPolling(async signal => {
        try {
          const workspace = await source.loadWorkspace(signal)
          // Stopped meanwhile (another source, Try again, unmount): a source that ignores the signal
          // must not replace what the newer polling shows.
          if (signal.aborted) return
          const json = JSON.stringify(workspace)
          const same = json === lastJson.current
          lastJson.current = json
          setLoaded(l => ({
            status: "ready",
            // Unchanged data keeps its identity, so nothing that depends on it is worked out again.
            workspace: same && l.lastSync !== null ? l.workspace : workspace,
            error: null,
            lastSync: Date.now(),
            refreshError: null,
          }))
        } catch (e) {
          if (!signal.aborted) {
            const message = errorMessage(e)
            setLoaded(l =>
              l.lastSync === null ? { ...l, status: "error", error: message } : { ...l, refreshError: message },
            )
          }
          throw e
        }
      }),
    [source, attempt],
  )

  const reload = useCallback(() => {
    setLoaded(l => ({ ...l, status: "loading", error: null }))
    setAttempt(a => a + 1)
  }, [])

  const value = useMemo<DataState>(
    () => ({
      source: source.kind,
      status: loaded.status === "ready" && today === null ? "loading" : loaded.status,
      error: loaded.error,
      workspace: loaded.workspace,
      today,
      lastSync: loaded.lastSync,
      refreshError: loaded.refreshError,
      retries: attempt,
      reload,
    }),
    [source.kind, loaded, today, attempt, reload],
  )

  return <Ctx value={value}>{children}</Ctx>
}

export function useData(): DataState {
  const value = useContext(Ctx)
  if (!value) throw new Error("useData must be used inside <DataProvider>")
  return value
}

/** For components shown only once the data is ready (rows, panels): today is known there. */
export function useReadyData(): { workspace: Workspace; today: string } {
  const { status, workspace, today } = useData()
  if (status !== "ready" || today === null) throw new Error("useReadyData needs loaded data (status ready)")
  return { workspace, today }
}

export type ContentState =
  | { status: "loading"; content: null; error: null }
  | { status: "ready"; content: TaskContent; error: null }
  | { status: "error"; content: null; error: string }

export type ContentResult = ContentState & {
  /** Loads the content again (its own Try again, for when only the content failed). */
  retry: () => void
}

/**
 * The body and comments of one task, loaded when its window opens (a separate request in Notion).
 * It loads again on its own retry and on the page's Try again: when both loads failed (e.g. no token
 * yet), one retry brings back the whole task.
 */
export function useTaskContent(taskId: string): ContentResult {
  const source = useDataSource()
  const { retries } = useData()
  const [ownRetries, setOwnRetries] = useState(0)
  const key = `${taskId}:${retries}:${ownRetries}`
  const [state, setState] = useState<{ key: string; value: ContentState } | null>(null)
  const retry = useCallback(() => setOwnRetries(n => n + 1), [])

  useEffect(() => {
    const controller = new AbortController()
    source.loadTaskContent(taskId, controller.signal).then(
      content => setState({ key, value: { status: "ready", content, error: null } }),
      e => {
        if (!controller.signal.aborted) {
          setState({ key, value: { status: "error", content: null, error: errorMessage(e) } })
        }
      },
    )
    return () => controller.abort()
  }, [source, taskId, key])

  // A result for another task or an older attempt counts as loading.
  const value: ContentState = state?.key === key ? state.value : { status: "loading", content: null, error: null }
  return { ...value, retry }
}
