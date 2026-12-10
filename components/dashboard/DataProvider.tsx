"use client"

// Loads the workspace from this build's data source (Notion or demo) after the page has loaded, keeps
// it current (checks again when the window gets focus or comes back, no timer: see
// lib/data/polling.ts), and keeps "today". Every view reads through useData() / useReadyData(), never from a source directly.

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
import { checkOnWake, LAST_EDITED_SLACK_MS } from "@/lib/data/polling"
import { errorMessage, type SourceKind } from "@/lib/data/source"
import { currentDay, subscribeToDayChanges } from "@/lib/data/today"
import type { DocContent, TaskComments, TaskContent, TaskTimeLog, Workspace } from "@/lib/data/types"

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
  /**
   * Successful checks so far (0: none yet). Effects that follow the checks depend on this, not on
   * lastSync: two checks can't share a number, whatever the clock does.
   */
  checks: number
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
  checks: number
  refreshError: string | null
}

const MarkHydratedCtx = createContext<(() => void) | null>(null)

/**
 * Render this inside the part of the page that hydrates after the provider (e.g. inside Suspense) and
 * give the provider `waitForHydration`. The first load then starts only once that part has hydrated, so
 * its first browser render matches the server HTML even when the data arrives at once (the demo).
 */
export function HydrationMark() {
  const mark = useContext(MarkHydratedCtx)
  useEffect(() => mark?.(), [mark])
  return null
}

export function DataProvider({
  children,
  waitForHydration = false,
}: {
  children: React.ReactNode
  waitForHydration?: boolean
}) {
  const source = useDataSource()
  const [hydrated, setHydrated] = useState(!waitForHydration)
  const markHydrated = useCallback(() => setHydrated(true), [])
  const today = useToday()
  const [loaded, setLoaded] = useState<Loaded>({
    status: "loading",
    workspace: EMPTY_WORKSPACE,
    error: null,
    lastSync: null,
    checks: 0,
    refreshError: null,
  })
  const [attempt, setAttempt] = useState(0)
  /** The last workspace received, serialized: a check that brings nothing new keeps the same object. */
  const lastJson = useRef<string | null>(null)

  // Runs only in the browser, after hydration: the demo builds its data here, Notion is fetched here.
  // A failed first load shows the error with Try again; a failed later check keeps the data on screen
  // and says it is older. Either is tried again when the window next gets focus (checkOnWake).
  useEffect(
    () =>
      !hydrated
        ? undefined
        : checkOnWake(async signal => {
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
                checks: l.checks + 1,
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
    [source, attempt, hydrated],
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
      checks: loaded.checks,
      refreshError: loaded.refreshError,
      retries: attempt,
      reload,
    }),
    [source.kind, loaded, today, attempt, reload],
  )

  return (
    <MarkHydratedCtx value={waitForHydration ? markHydrated : null}>
      <Ctx value={value}>{children}</Ctx>
    </MarkHydratedCtx>
  )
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

/** What an open doc window shows: its body, loading or failed (useDocContent). */
export type DocContentState =
  | { status: "loading"; content: null; error: null }
  | { status: "ready"; content: DocContent; error: null }
  | { status: "error"; content: null; error: string }

export type DocContentResult = DocContentState & {
  /** Loads the body again (its own Try again, for when only the body failed). */
  retry: () => void
}

/**
 * A body read cut short by a failed nested read (bodyReadFailed) is tried again at a later workspace
 * check, up to this many partial reads in a row for the same Last edited (the follow-up read included); then
 * the last one is shown as it is, with its "incomplete" note.
 */
export const MAX_PARTIAL_READS = 3

/**
 * One load of a window's content (a task or doc, an attempt) and the body reloads that follow it.
 * C is what the source returns for it (TaskContent, DocContent).
 */
interface BodySession<C extends { bodyReadFailed: boolean }> {
  key: string
  controller: AbortController
  /** The content on screen, once loaded. */
  content: C | null
  /** Numbers each read when it starts: an answer older than the one on screen is dropped. */
  seq: number
  /** The page's Last edited when the body on screen was read (null: not known yet), and when that read started. */
  readFor: { lastEdited: string | null; startedAt: number }
  reloading: boolean
  /**
   * After a failed read (an error or a partial read): the workspace check (its number, DataState.checks)
   * the failure happened at, so the read is tried again only at a later check, never at once. "unknown": a first
   * load failed before any check was known; the first check seen counts as that one. null: no wait.
   */
  waitPast: number | "unknown" | null
  /**
   * Body reads in a row that came back partial because a read failed, for one Last edited (null: not
   * known yet). A complete read or a new Last edited starts the count again. Whether the body on screen
   * is partial is read from the body itself (bodyReadFailed).
   */
  partialReads: { lastEdited: string | null; count: number }
}

/** A session for a window that opens now, on the page's Last edited known so far (null: not yet). */
function newBodySession<C extends { bodyReadFailed: boolean }>(key: string, lastEdited: string | null): BodySession<C> {
  return {
    key,
    controller: new AbortController(),
    content: null,
    seq: 1,
    readFor: { lastEdited, startedAt: Date.now() },
    reloading: false,
    waitPast: null,
    partialReads: { lastEdited, count: 0 },
  }
}

/**
 * Records the first load's content. A body cut short by a failed read is shown as it is (better than
 * nothing), and read again at the workspace check after `check`, the one known now (0: none yet, so
 * the first check that arrives is the one to wait past).
 */
function firstLoaded<C extends { bodyReadFailed: boolean }>(s: BodySession<C>, content: C, check: number): void {
  s.content = content
  if (content.bodyReadFailed) {
    s.partialReads = { ...s.partialReads, count: 1 }
    s.waitPast = check === 0 ? "unknown" : check
  }
}

/**
 * A first load that failed before any check waits past the first successful check that follows, even
 * when the tab is hidden or that check doesn't list the page yet (else the next check would take that
 * place, and the read would wait one more focus). Called at each check, before any other guard.
 */
function bindFirstCheck<C extends { bodyReadFailed: boolean }>(s: BodySession<C> | null, key: string, check: number) {
  if (s && s.key === key && s.waitPast === "unknown" && check > 0) s.waitPast = check
}

/**
 * The body reload rules of an open window (task or doc), run at each workspace check: reads the body
 * again with `load` when the page's Last edited changed, once more after LAST_EDITED_SLACK_MS, or when
 * the body on screen is partial because a read failed. A failed reload is tried again at the next
 * workspace check (`check` is the number of the check this run belongs to), never at once. Nothing in a hidden tab:
 * a workspace answer can arrive after the tab was hidden, and the check when it comes back picks the
 * reload up.
 * `show(seq, content)` shows a read. When a partial read comes back while a complete body is on screen,
 * `keepBody(seq, content)` is called instead: the body on screen stays (a task still shows the read's
 * comments, which are complete).
 */
function reloadBody<C extends { bodyReadFailed: boolean }>(
  s: BodySession<C>,
  lastEdited: string,
  check: number,
  ready: boolean,
  load: (signal: AbortSignal) => Promise<C>,
  show: (seq: number, content: C) => void,
  keepBody: (seq: number, content: C) => void,
): void {
  // Opened before the workspace was loaded: the first load is for the first Last edited the workspace
  // reports (the follow-up below covers an edit in between). Recorded at once, before any of the waits
  // below, so that a later edit doesn't take the first load (and its partial read) as its own.
  if (s.readFor.lastEdited === null) s.readFor = { ...s.readFor, lastEdited }
  if (s.partialReads.lastEdited === null) s.partialReads = { ...s.partialReads, lastEdited }
  if (!ready || s.reloading || document.visibilityState === "hidden") return
  if (s.waitPast === check) return
  const now = Date.now()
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
  load(signal)
    .then(
      content => {
        if (signal.aborted) return
        if (content.bodyReadFailed) {
          // Cut short by a failed nested read: counts as a failed reload, tried again at the next check.
          const count = s.partialReads.count + 1
          s.partialReads = { lastEdited, count }
          const giveUp = count >= MAX_PARTIAL_READS
          s.waitPast = giveUp ? null : check
          if (!s.content?.bodyReadFailed && !giveUp) {
            // A complete body is on screen: it stays.
            keepBody(seq, content)
            return
          }
          // A partial body on screen is replaced by the newer one. After MAX_PARTIAL_READS the newer
          // body is shown even over a complete one: it has the latest edits, and its note says it is
          // incomplete, where the older body would be out of date without saying so.
        } else {
          s.partialReads = { lastEdited, count: 0 }
          s.waitPast = null
        }
        s.readFor = { lastEdited, startedAt: now }
        show(seq, content)
      },
      () => {
        // The old content stays; the next workspace check tries again.
        if (signal.aborted) return
        s.waitPast = check
      },
    )
    .finally(() => {
      s.reloading = false
    })
}

/** A task window's session: the body and the comments are shown from separate reads. */
type TaskSession = BodySession<TaskContent> & { bodySeq: number; commentsSeq: number }

/**
 * The body and comments of one task, loaded when its window opens (a separate request in Notion).
 * It loads again on its own retry and on the page's Try again: when both loads failed (e.g. no token
 * yet), one retry brings back the whole task.
 *
 * Once loaded, it stays current without a loading state (README, "Live updates"):
 * - Body: read again when the task's Last edited changes in the workspace checks, and once more after
 *   LAST_EDITED_SLACK_MS (Last edited is rounded down to the minute). The old content stays on screen
 *   while it reloads and when the reload fails; a failed reload is tried again at the next workspace
 *   check. A reload that a failed nested read cut short counts as
 *   failed too: a complete body on screen stays, and a partial one is read again (MAX_PARTIAL_READS).
 *   It follows the workspace checks and skips a hidden tab: after the first load, a hidden tab reads
 *   no body (reloadBody).
 * - Comments: they don't change Last edited, so they are checked on their own, on the same focus and
 *   visibility rules as the workspace (checkOnWake, no timer), and not while the task is missing from
 *   the workspace (the window shows "Task not found").
 * An answer that brings nothing new keeps the same content object.
 */
export function useTaskContent(taskId: string): ContentResult {
  const source = useDataSource()
  const { retries, workspace, checks } = useData()
  const lastEdited = workspace.tasks.find(t => t.id === taskId)?.lastEdited ?? null
  const [ownRetries, setOwnRetries] = useState(0)
  const key = `${taskId}:${retries}:${ownRetries}`
  const [state, setState] = useState<{ key: string; value: ContentState } | null>(null)
  const retry = useCallback(() => setOwnRetries(n => n + 1), [])
  const session = useRef<TaskSession | null>(null)
  const lastEditedNow = useRef(lastEdited)
  const checksNow = useRef(checks)

  // Before the effects below, which read them when they start (and when the first load ends).
  useEffect(() => {
    lastEditedNow.current = lastEdited
    checksNow.current = checks
  })

  /** Shows what a read brought, unless a newer read already showed that part. */
  const show = useCallback((s: TaskSession, seq: number, next: TaskContent | TaskComments) => {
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
    const s: TaskSession = { ...newBodySession<TaskContent>(key, lastEditedNow.current), bodySeq: 1, commentsSeq: 1 }
    const { controller } = s
    session.current = s
    source.loadTaskContent(taskId, controller.signal).then(
      content => {
        if (controller.signal.aborted) return
        firstLoaded(s, content, checksNow.current)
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

  // Body: see reloadBody. Runs at each workspace check (checks).
  useEffect(() => {
    const s = session.current
    bindFirstCheck(s, key, checks)
    // No reload for a task that left the workspace: the window shows "Task not found".
    if (!s || s.key !== key || lastEdited === null) return
    reloadBody(
      s,
      lastEdited,
      checks,
      ready,
      signal => source.loadTaskContent(taskId, signal),
      (seq, content) => show(s, seq, content),
      // The body on screen stays; the read's comments are complete, so they are shown.
      (seq, content) => show(s, seq, { comments: content.comments, commentsTruncated: content.commentsTruncated }),
    )
  }, [source, taskId, key, ready, lastEdited, checks, show])

  // Comments: checked on their own while the window is open, the page visible and the task in the
  // workspace (a task that left it has no comments to show, and its route answers 404).
  const present = lastEdited !== null
  useEffect(() => {
    const s = session.current
    if (!ready || !present || !s || s.key !== key) return
    return checkOnWake(
      async signal => {
        const seq = ++s.seq
        const comments = await source.loadTaskComments(taskId, signal)
        if (!signal.aborted) show(s, seq, comments)
      },
      { immediate: false },
    )
  }, [source, taskId, key, ready, present, show])

  // A result for another task or an older attempt counts as loading.
  const value: ContentState = state?.key === key ? state.value : { status: "loading", content: null, error: null }
  return { ...value, retry }
}

/** What the Time log panel shows: the task's entries, loading or failed (useTaskTimeLog). */
export type TimeLogState =
  | { status: "loading"; log: null; error: null; refreshError: null }
  /** refreshError: the latest reload failed; the entries shown are from the load before it. */
  | { status: "ready"; log: TaskTimeLog; error: null; refreshError: string | null }
  | { status: "error"; log: null; error: string; refreshError: null }

export type TimeLogResult = TimeLogState & {
  /** Loads the entries again (the panel's own Try again). */
  retry: () => void
}

/**
 * The Time log entries of one task, loaded only while its panel is open: one request (one Notion
 * query) per load. `opened` counts the times the panel was opened (0 or less: closed). Loaded each time
 * the panel opens, when the task's total (Task.timeSpentMin, from the workspace checks) changes while it
 * is open, on its own retry and on the page's Try again. A new entry doesn't change the task's Last
 * edited, so the total follows the server's full read, done by the first check once the last one is
 * more than 5 minutes old (README, "Live updates"). In a hidden tab (a check that answered after the
 * tab was hidden), the load waits until the tab is visible again: no request in the background.
 * While a reload runs the entries on screen stay; when it fails they stay too, with refreshError set
 * until a later load works.
 */
export function useTaskTimeLog(taskId: string, opened: number): TimeLogResult {
  const source = useDataSource()
  const { retries, workspace } = useData()
  const task = workspace.tasks.find(t => t.id === taskId)
  const [ownRetries, setOwnRetries] = useState(0)
  const retry = useCallback(() => setOwnRetries(n => n + 1), [])
  // Each opening and each new total is a new key: the entries may have changed.
  const key = `${taskId}:${retries}:${ownRetries}:${opened}:${task?.timeSpentMin ?? ""}`
  const [state, setState] = useState<{ taskId: string; key: string; value: TimeLogState } | null>(null)
  const enabled = opened > 0
  const present = task !== undefined

  useEffect(() => {
    if (!enabled || !present) return
    const controller = new AbortController()
    const load = () =>
      source.loadTaskTimeLog(taskId, controller.signal).then(
        log => {
          if (controller.signal.aborted) return
          setState(s =>
            s?.taskId === taskId &&
            s.value.status === "ready" &&
            s.value.refreshError === null &&
            JSON.stringify(s.value.log) === JSON.stringify(log)
              ? { ...s, key } // Nothing new: the same object stays on screen.
              : { taskId, key, value: { status: "ready", log, error: null, refreshError: null } },
          )
        },
        e => {
          if (controller.signal.aborted) return
          // A failed reload keeps the entries on screen and says so; a failed first load says why.
          const message = errorMessage(e)
          setState(s =>
            s?.taskId === taskId && s.value.status === "ready"
              ? { ...s, key, value: { ...s.value, refreshError: message } }
              : { taskId, key, value: { status: "error", log: null, error: message, refreshError: null } },
          )
        },
      )
    if (document.visibilityState !== "hidden") void load()
    else {
      // A new total from a check that answered after the tab was hidden: load once it is visible.
      const onVisible = () => {
        if (document.visibilityState === "hidden") return
        document.removeEventListener("visibilitychange", onVisible)
        void load()
      }
      document.addEventListener("visibilitychange", onVisible, { signal: controller.signal })
    }
    return () => controller.abort()
  }, [source, taskId, key, enabled, present])

  // Entries of another task count as loading; an error stays only for the attempt it belongs to.
  const value: TimeLogState =
    state?.taskId === taskId && (state.value.status === "ready" || state.key === key)
      ? state.value
      : { status: "loading", log: null, error: null, refreshError: null }
  return { ...value, retry }
}

/**
 * The body of one doc, loaded when its window opens. It loads again on its own retry and on the
 * page's Try again. Once loaded, it stays current like a task's body (reloadBody): read again when the
 * doc's Last edited changes in the workspace checks, and once more after LAST_EDITED_SLACK_MS, with
 * the old body on screen meanwhile. Docs have no comments to poll. A first load can take up to about
 * 30 s (a doc with many tables, see DOC_LIMITS); after that the server answers from its cache with 1
 * request until the doc changes. An answer that brings nothing new keeps the same content object.
 */
export function useDocContent(docId: string): DocContentResult {
  const source = useDataSource()
  const { retries, workspace, checks } = useData()
  const lastEdited = workspace.docs.find(d => d.id === docId)?.lastEdited ?? null
  const [ownRetries, setOwnRetries] = useState(0)
  const key = `${docId}:${retries}:${ownRetries}`
  const [state, setState] = useState<{ key: string; value: DocContentState } | null>(null)
  const retry = useCallback(() => setOwnRetries(n => n + 1), [])
  const session = useRef<BodySession<DocContent> | null>(null)
  const lastEditedNow = useRef(lastEdited)
  const checksNow = useRef(checks)

  useEffect(() => {
    lastEditedNow.current = lastEdited
    checksNow.current = checks
  })

  // The first load, for each doc and attempt.
  useEffect(() => {
    const s = newBodySession<DocContent>(key, lastEditedNow.current)
    const { controller } = s
    session.current = s
    source.loadDocContent(docId, controller.signal).then(
      content => {
        if (controller.signal.aborted) return
        firstLoaded(s, content, checksNow.current)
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
  }, [source, docId, key])

  const ready = state?.key === key && state.value.status === "ready"

  // Body: see reloadBody. Runs at each workspace check (checks).
  useEffect(() => {
    const s = session.current
    bindFirstCheck(s, key, checks)
    // No reload for a doc that left the workspace: the window shows "Doc not found".
    if (!s || s.key !== key || lastEdited === null) return
    /** Shows a read, unless a newer one is already on screen or it brings nothing new. */
    const show = (seq: number, content: DocContent) => {
      if (session.current !== s || seq < s.seq) return
      if (JSON.stringify(content) === JSON.stringify(s.content)) return
      s.content = content
      setState({ key: s.key, value: { status: "ready", content, error: null } })
    }
    reloadBody(
      s,
      lastEdited,
      checks,
      ready,
      signal => source.loadDocContent(docId, signal),
      show,
      () => {},
    )
  }, [source, docId, key, ready, lastEdited, checks])

  const value: DocContentState = state?.key === key ? state.value : { status: "loading", content: null, error: null }
  return { ...value, retry }
}
