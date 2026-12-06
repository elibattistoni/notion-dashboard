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
import { backoffMs, COMMENTS_POLL_MS, LAST_EDITED_SLACK_MS, startPolling } from "@/lib/data/polling"
import { errorMessage, type SourceKind } from "@/lib/data/source"
import { currentDay, subscribeToDayChanges } from "@/lib/data/today"
import type { TaskComments, TaskContent, Workspace } from "@/lib/data/types"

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
 * A body read cut short by a failed nested read (bodyReadFailed) is tried again, with the usual wait,
 * up to this many partial reads in a row for the same Last edited (the follow-up read included); then
 * the last one is shown as it is, with its "incomplete" note.
 */
export const MAX_PARTIAL_READS = 3

/** One load of a task window's content (a task, an attempt) and the live updates that follow it. */
interface ContentSession {
  key: string
  controller: AbortController
  /** The content on screen, once loaded. */
  content: TaskContent | null
  /** Numbers each read when it starts: an answer older than the one on screen is dropped. */
  seq: number
  bodySeq: number
  commentsSeq: number
  /** The task's Last edited when the body on screen was read (null: not known yet), and when that read started. */
  readFor: { lastEdited: string | null; startedAt: number }
  reloading: boolean
  /** Failed body reloads in a row (errors and partial reads), and when the next may start (ms since epoch). */
  failures: number
  retryAt: number
  /**
   * Body reads in a row that came back partial because a read failed, for one Last edited (null: not
   * known yet). A complete read or a new Last edited starts the count again. Whether the body on screen
   * is partial is read from the body itself (bodyReadFailed).
   */
  partialReads: { lastEdited: string | null; count: number }
}

/**
 * The body and comments of one task, loaded when its window opens (a separate request in Notion).
 * It loads again on its own retry and on the page's Try again: when both loads failed (e.g. no token
 * yet), one retry brings back the whole task.
 *
 * Once loaded, it stays current without a loading state (README, "Live updates"):
 * - Body: read again when the task's Last edited changes in the workspace checks, and once more after
 *   LAST_EDITED_SLACK_MS (Last edited is rounded down to the minute). The old content stays on screen
 *   while it reloads and when the reload fails; a failed reload is tried again at a later workspace
 *   check after a growing wait (backoffMs). A reload that a failed nested read cut short counts as
 *   failed too: a complete body on screen stays, and a partial one is read again (MAX_PARTIAL_READS).
 *   It follows the workspace checks and skips a hidden tab: after the first load, a hidden tab reads
 *   no body.
 * - Comments: they don't change Last edited, so they are polled on their own every COMMENTS_POLL_MS,
 *   with the same focus, visibility and backoff rules as the workspace (startPolling), and not while
 *   the task is missing from the workspace (the window shows "Task not found").
 * An answer that brings nothing new keeps the same content object.
 */
export function useTaskContent(taskId: string): ContentResult {
  const source = useDataSource()
  const { retries, workspace, lastSync } = useData()
  const lastEdited = workspace.tasks.find(t => t.id === taskId)?.lastEdited ?? null
  const [ownRetries, setOwnRetries] = useState(0)
  const key = `${taskId}:${retries}:${ownRetries}`
  const [state, setState] = useState<{ key: string; value: ContentState } | null>(null)
  const retry = useCallback(() => setOwnRetries(n => n + 1), [])
  const session = useRef<ContentSession | null>(null)
  const lastEditedNow = useRef(lastEdited)

  // Before the effects below, which read it when they start.
  useEffect(() => {
    lastEditedNow.current = lastEdited
  })

  /** Shows what a read brought, unless a newer read already showed that part. */
  const show = useCallback((s: ContentSession, seq: number, next: TaskContent | TaskComments) => {
    if (session.current !== s || !s.content) return
    let content = s.content
    if ("body" in next && seq > s.bodySeq) {
      s.bodySeq = seq
      const { body, checklist, bodyTruncated, bodyReadFailed } = next
      content = { ...content, body, checklist, bodyTruncated, bodyReadFailed }
    }
    if (seq > s.commentsSeq) {
      s.commentsSeq = seq
      content = { ...content, comments: next.comments, commentsTruncated: next.commentsTruncated }
    }
    if (JSON.stringify(content) === JSON.stringify(s.content)) return
    s.content = content
    setState({ key: s.key, value: { status: "ready", content, error: null } })
  }, [])

  // The first load, for each task and attempt.
  useEffect(() => {
    const controller = new AbortController()
    const s: ContentSession = {
      key,
      controller,
      content: null,
      seq: 1,
      bodySeq: 1,
      commentsSeq: 1,
      readFor: { lastEdited: lastEditedNow.current, startedAt: Date.now() },
      reloading: false,
      failures: 0,
      retryAt: 0,
      partialReads: { lastEdited: lastEditedNow.current, count: 0 },
    }
    session.current = s
    source.loadTaskContent(taskId, controller.signal).then(
      content => {
        if (controller.signal.aborted) return
        s.content = content
        // Shown as it is (better than nothing), and read again after the usual wait.
        if (content.bodyReadFailed) {
          s.partialReads = { ...s.partialReads, count: 1 }
          s.failures = 1
          s.retryAt = Date.now() + backoffMs(1)
        }
        setState({ key, value: { status: "ready", content, error: null } })
      },
      e => {
        if (!controller.signal.aborted) {
          setState({ key, value: { status: "error", content: null, error: errorMessage(e) } })
        }
      },
    )
    return () => {
      controller.abort()
      if (session.current === s) session.current = null
    }
  }, [source, taskId, key])

  const ready = state?.key === key && state.value.status === "ready"

  // Body: read again when Last edited changed, once more after LAST_EDITED_SLACK_MS, or when the body
  // on screen is partial because a read failed. Runs at each workspace check (lastSync), so a failed
  // reload is tried again there once its wait is over. Nothing in a hidden tab: a workspace answer can
  // arrive after the tab was hidden, and the check when it comes back picks the reload up.
  useEffect(() => {
    const s = session.current
    // No reload for a task that left the workspace: the window shows "Task not found".
    if (!s || s.key !== key || lastEdited === null) return
    // Opened before the workspace was loaded: the first load is for the first Last edited the workspace
    // reports (the follow-up below covers an edit in between). Recorded at once, before any of the waits
    // below, so that a later edit doesn't take the first load (and its partial read) as its own.
    if (s.readFor.lastEdited === null) s.readFor = { ...s.readFor, lastEdited }
    if (s.partialReads.lastEdited === null) s.partialReads = { ...s.partialReads, lastEdited }
    if (!ready || s.reloading || document.visibilityState === "hidden") return
    const now = Date.now()
    if (now < s.retryAt) return
    // A new Last edited starts the count of partial reads again.
    if (s.partialReads.lastEdited !== lastEdited) s.partialReads = { lastEdited, count: 0 }
    // MAX_PARTIAL_READS partial reads for this Last edited: no more reads for it, not even the follow-up.
    if (s.partialReads.count >= MAX_PARTIAL_READS) return
    // A local date-time without an offset: read in this machine's time zone, as it was written.
    const editedAt = new Date(lastEdited).getTime()
    const changed = lastEdited !== s.readFor.lastEdited
    const followUp = s.readFor.startedAt < editedAt + LAST_EDITED_SLACK_MS && now >= editedAt + LAST_EDITED_SLACK_MS
    const shownPartial = s.content?.bodyReadFailed === true
    if (!changed && !followUp && !shownPartial) return
    s.reloading = true
    const seq = ++s.seq
    const signal = s.controller.signal
    source
      .loadTaskContent(taskId, signal)
      .then(
        content => {
          if (signal.aborted) return
          if (content.bodyReadFailed) {
            // Cut short by a failed nested read: counts as a failed reload, tried again after the wait.
            const count = s.partialReads.count + 1
            s.partialReads = { lastEdited, count }
            const giveUp = count >= MAX_PARTIAL_READS
            s.failures = giveUp ? 0 : s.failures + 1
            s.retryAt = giveUp ? 0 : Date.now() + backoffMs(s.failures)
            if (!s.content?.bodyReadFailed && !giveUp) {
              // A complete body is on screen: it stays, and only the comments (complete) are shown.
              show(s, seq, { comments: content.comments, commentsTruncated: content.commentsTruncated })
              return
            }
            // A partial body on screen is replaced by the newer one. After MAX_PARTIAL_READS the newer
            // body is shown even over a complete one: it has the latest edits, and its note says it is
            // incomplete, where the older body would be out of date without saying so.
          } else {
            s.partialReads = { lastEdited, count: 0 }
            s.failures = 0
            s.retryAt = 0
          }
          s.readFor = { lastEdited, startedAt: now }
          show(s, seq, content)
        },
        () => {
          // The old content stays; the next workspace check after the wait tries again.
          if (signal.aborted) return
          s.failures++
          s.retryAt = Date.now() + backoffMs(s.failures)
        },
      )
      .finally(() => {
        s.reloading = false
      })
  }, [source, taskId, key, ready, lastEdited, lastSync, show])

  // Comments: polled on their own while the window is open, the page visible and the task in the
  // workspace (a task that left it has no comments to show, and its route answers 404).
  const present = lastEdited !== null
  useEffect(() => {
    const s = session.current
    if (!ready || !present || !s || s.key !== key) return
    return startPolling(
      async signal => {
        const seq = ++s.seq
        const comments = await source.loadTaskComments(taskId, signal)
        if (!signal.aborted) show(s, seq, comments)
      },
      { intervalMs: COMMENTS_POLL_MS, immediate: false },
    )
  }, [source, taskId, key, ready, present, show])

  // A result for another task or an older attempt counts as loading.
  const value: ContentState = state?.key === key ? state.value : { status: "loading", content: null, error: null }
  return { ...value, retry }
}
