import { act, fireEvent, screen } from "@testing-library/react"
import { Dashboard } from "@/components/dashboard/Dashboard"
import { Modal } from "@/components/dashboard/Modal"
import { TaskWindow } from "@/components/dashboard/TaskWindow"
import { DocWindow } from "@/components/dashboard/DocWindow"
import { DataProvider, MAX_PARTIAL_READS, useData } from "@/components/dashboard/DataProvider"
import { SourceProvider } from "@/components/sources/SourceContext"
import { UpdatedIndicator } from "@/components/dashboard/Shell"
import { CHECK_GAP_MS, LAST_EDITED_SLACK_MS } from "@/lib/data/polling"
import { DataSourceError, type DataSource } from "@/lib/data/source"
import type { Comment, DocContent, TaskComments, TaskContent, Task, Workspace } from "@/lib/data/types"
import { renderWithData } from "@/test/render-with-data"

jest.mock("next/navigation", () => jest.requireActual("@/test/render-with-data").navigationMock())

beforeEach(() => jest.useFakeTimers())
afterEach(() => jest.useRealTimers())

// jsdom has no matchMedia (opening a task window's side panel reads it).
beforeAll(() => {
  window.matchMedia = jest.fn().mockReturnValue({
    matches: false,
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
  })
})

// Made-up rows (AGENTS.md: no real Notion content in tests).
const workspace = (status: "todo" | "in progress"): Workspace => ({
  projects: [{ id: "p1", name: "Garden", area: null, type: null, stage: null }],
  tasks: [
    {
      id: "t1",
      name: "Sow tomatoes",
      projectId: "p1",
      status,
      priority: null,
      type: "task",
      release: null,
      tags: [],
      due: null,
      start: null,
      completed: null,
      parentId: null,
      blockedBy: [],
      blocking: [],
      blockedByTruncated: false,
      blockingTruncated: false,
      branch: null,
      prLink: null,
      checklistProgress: null,
      timeSpentMin: null,
      timeSpentPartial: false,
      created: "2026-11-20T09:00:00",
      lastEdited: "2026-11-29T20:00:00",
    },
  ],
  docs: [],
})

const source = (loadWorkspace: jest.Mock): DataSource => ({
  kind: "notion",
  loadWorkspace,
  loadTaskContent: jest.fn(),
  loadTaskComments: jest.fn(),
  loadDocContent: jest.fn(),
  loadTaskTimeLog: jest.fn(),
})

/** What the views read, plus every workspace object they were handed. */
const seen: Workspace[] = []
function Probe() {
  const { status, workspace } = useData()
  if (!seen.includes(workspace)) seen.push(workspace)
  return (
    <p data-testid="probe">
      {status}: {workspace.tasks.map(t => t.status).join(",")}
    </p>
  )
}

const HOUR = 60 * 60_000

/** The window gets focus: a check, if the last one started at least CHECK_GAP_MS ago. */
const focus = async () => {
  await act(async () => {
    window.dispatchEvent(new Event("focus"))
  })
  await act(() => jest.advanceTimersByTimeAsync(0))
}

/** CHECK_GAP_MS pass, then the window gets focus: one check. Checks run on nothing else (no timer). */
const tick = async () => {
  await act(() => jest.advanceTimersByTimeAsync(CHECK_GAP_MS))
  await focus()
}

describe("live updates", () => {
  beforeEach(() => (seen.length = 0))

  it("ignores a check that answers after it was cancelled, even from a source that ignores the signal", async () => {
    let late!: (w: Workspace) => void
    const load = jest
      .fn()
      .mockReturnValueOnce(new Promise<Workspace>(r => (late = r))) // never looks at its signal
      .mockResolvedValue(workspace("in progress"))
    function Reload() {
      const { reload } = useData()
      return <button onClick={reload}>Try again</button>
    }
    renderWithData(
      <>
        <Probe />
        <Reload />
      </>,
      source(load),
    )
    // Try again while the first check still runs: it is cancelled and a new one starts.
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    await act(() => jest.advanceTimersByTimeAsync(0))
    expect(screen.getByTestId("probe")).toHaveTextContent("ready: in progress")

    await act(async () => late(workspace("todo")))
    expect(screen.getByTestId("probe")).toHaveTextContent("ready: in progress")
  })

  it("checks only on focus: no request while the window is left alone", async () => {
    const load = jest.fn().mockResolvedValue(workspace("todo"))
    renderWithData(<Probe />, source(load))
    await act(() => jest.advanceTimersByTimeAsync(HOUR))
    expect(load).toHaveBeenCalledTimes(1)
    await focus()
    expect(load).toHaveBeenCalledTimes(2)
    await focus() // within CHECK_GAP_MS of the last check: dropped
    await act(() => jest.advanceTimersByTimeAsync(HOUR))
    expect(load).toHaveBeenCalledTimes(2)
  })

  it("brings a change made in Notion into the open view, without showing a loading state", async () => {
    const load = jest.fn().mockResolvedValueOnce(workspace("todo")).mockResolvedValue(workspace("in progress"))
    renderWithData(<Probe />, source(load))
    await act(() => jest.advanceTimersByTimeAsync(0))
    expect(screen.getByTestId("probe")).toHaveTextContent("ready: todo")

    await tick()
    expect(load).toHaveBeenCalledTimes(2)
    expect(screen.getByTestId("probe")).toHaveTextContent("ready: in progress")
    expect(screen.getByTestId("probe")).not.toHaveTextContent("loading")
  })

  it("keeps the same workspace object when a check brings nothing new", async () => {
    const load = jest.fn().mockImplementation(async () => workspace("todo"))
    renderWithData(<Probe />, source(load))
    await act(() => jest.advanceTimersByTimeAsync(0))
    await tick()
    await tick()
    expect(load).toHaveBeenCalledTimes(3)
    // The empty placeholder before the first load, then one workspace for all three checks.
    expect(seen).toHaveLength(2)
  })

  it("keeps the data when a later check fails, says so, and recovers at the next focus", async () => {
    const load = jest
      .fn()
      .mockResolvedValueOnce(workspace("todo"))
      .mockRejectedValueOnce(new DataSourceError("Notion returned an error (rate_limited)."))
      .mockResolvedValue(workspace("in progress"))
    jest.setSystemTime(new Date(2026, 10, 30, 18, 6, 0)) // local time
    renderWithData(
      <>
        <UpdatedIndicator />
        <Probe />
      </>,
      source(load),
    )
    const shown = () => screen.getByTestId("updated-indicator")
    await act(() => jest.advanceTimersByTimeAsync(0))
    expect(shown()).toHaveTextContent("Updated just now")
    // Screen readers hear nothing for a check that worked.
    expect(screen.getByRole("status")).toBeEmptyDOMElement()

    await tick()
    expect(screen.getByTestId("probe")).toHaveTextContent("ready: todo")
    // The time of the data on screen, not "Updated just now", next to the failure.
    expect(shown()).toHaveTextContent(
      /^Couldn't update: Notion returned an error \(rate_limited\)\. · Data from 18:06$/,
    )
    expect(screen.getByRole("status")).toHaveTextContent(
      /^Couldn't update: Notion returned an error \(rate_limited\)\.$/,
    )

    // No retry by itself: the next focus tries again.
    await act(() => jest.advanceTimersByTimeAsync(HOUR))
    expect(load).toHaveBeenCalledTimes(2)
    await focus()
    expect(screen.getByTestId("probe")).toHaveTextContent("ready: in progress")
    expect(shown()).toHaveTextContent("Updated just now")
    expect(screen.getByRole("status")).toHaveTextContent(/^Updated again$/)
  })

  it("doesn't announce the minutes passing to screen readers", async () => {
    const load = jest.fn().mockResolvedValue(workspace("todo"))
    renderWithData(<UpdatedIndicator />, source(load))
    await act(() => jest.advanceTimersByTimeAsync(0))
    // No focus, so no check runs and the data ages.
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" })
    try {
      await act(() => jest.advanceTimersByTimeAsync(2 * 60_000))
      expect(screen.getByTestId("updated-indicator")).toHaveTextContent("Updated 2 min ago")
      expect(screen.getByRole("status")).toBeEmptyDOMElement()
    } finally {
      // Back to jsdom's own getter on the prototype.
      delete (document as { visibilityState?: unknown }).visibilityState
    }
  })

  it("recovers from a failed first load at the next focus, without a click", async () => {
    const load = jest
      .fn()
      .mockRejectedValueOnce(new DataSourceError("Couldn't reach the local server. Is it still running?"))
      .mockResolvedValue(workspace("todo"))
    renderWithData(<Probe />, source(load))
    await act(() => jest.advanceTimersByTimeAsync(0))
    expect(screen.getByTestId("probe")).toHaveTextContent("error")
    await tick()
    expect(screen.getByTestId("probe")).toHaveTextContent("ready: todo")
  })
})

describe("live updates in the dashboard", () => {
  it("falls back to all projects when the chosen one is trashed in Notion", async () => {
    const base = workspace("todo").tasks[0]
    const t = (id: string, name: string, projectId: string): Task => ({
      ...base,
      id,
      name,
      projectId,
      priority: "high",
    })
    const both: Workspace = {
      projects: [
        { id: "p1", name: "Garden", area: null, type: null, stage: null },
        { id: "p2", name: "Kitchen", area: null, type: null, stage: null },
      ],
      tasks: [t("t1", "Sow tomatoes", "p1"), t("t2", "Bake bread", "p2")],
      docs: [],
    }
    const withoutKitchen: Workspace = { ...both, projects: [both.projects[0]], tasks: [both.tasks[0]] }
    const load = jest.fn().mockResolvedValueOnce(both).mockResolvedValue(withoutKitchen)
    renderWithData(<Dashboard />, source(load))
    await act(() => jest.advanceTimersByTimeAsync(0))

    const menu = screen.getByRole("combobox", { name: "Project" })
    fireEvent.change(menu, { target: { value: "p2" } })
    expect(screen.getByText("Bake bread")).toBeInTheDocument()
    expect(screen.queryByText("Sow tomatoes")).not.toBeInTheDocument()

    await tick() // Kitchen is gone
    expect(menu).toHaveValue("all")
    expect(screen.getByText("Sow tomatoes")).toBeInTheDocument()
  })
})

describe("live updates in an open task window", () => {
  it("keeps focus in the dialog when the open task is trashed in Notion", async () => {
    const load = jest
      .fn()
      .mockResolvedValueOnce(workspace("todo"))
      .mockResolvedValue({ ...workspace("todo"), tasks: [] })
    const src: DataSource = {
      kind: "notion",
      loadWorkspace: load,
      loadTaskContent: jest.fn().mockReturnValue(new Promise(() => {})), // the body isn't needed here
      loadTaskComments: jest.fn().mockReturnValue(new Promise(() => {})),
      loadDocContent: jest.fn(),
      loadTaskTimeLog: jest.fn(),
    }
    renderWithData(
      <Modal labelledBy="task-title-t1">
        <TaskWindow taskId="t1" />
      </Modal>,
      src,
    )
    await act(() => jest.advanceTimersByTimeAsync(0))
    // Focus on a button that goes away with the task.
    screen.getByRole("button", { name: "Copy link to Sow tomatoes" }).focus()

    await tick() // the task is gone
    expect(screen.getByRole("heading", { name: "Task not found" })).toBeInTheDocument()
    expect(screen.getByRole("dialog")).toHaveFocus()
  })
})

describe("live body and comments in an open task window", () => {
  // Made-up content (AGENTS.md: no real Notion content in tests).
  const comment = (id: string, text: string): Comment => ({
    id,
    author: "Ada",
    created: "2026-11-29T19:00:00",
    text,
    rich: [{ text }],
  })
  const content = (bodyText: string, comments: Comment[] = []): TaskContent => ({
    body: [{ kind: "paragraph", text: [{ text: bodyText }], children: [] }],
    checklist: [],
    comments,
    bodyTruncated: false,
    bodyReadFailed: false,
    commentsTruncated: false,
  })
  const edited = (lastEdited: string): Workspace => {
    const w = workspace("todo")
    return { ...w, tasks: [{ ...w.tasks[0], lastEdited }] }
  }
  /** A promise the test settles by hand. */
  function deferred<T>() {
    let resolve!: (v: T) => void
    let reject!: (e: unknown) => void
    const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)))
    return { promise, resolve, reject }
  }
  /** A body cut short by a failed nested read (a timeout, a 429). */
  const partial = (bodyText: string, comments: Comment[] = []): TaskContent => ({
    ...content(bodyText, comments),
    bodyTruncated: true,
    bodyReadFailed: true,
  })
  const never = () => new Promise<never>(() => {})
  const setHidden = (hidden: boolean) => {
    if (hidden) Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" })
    else delete (document as { visibilityState?: unknown }).visibilityState // back to jsdom's getter
    document.dispatchEvent(new Event("visibilitychange"))
  }
  afterEach(() => delete (document as { visibilityState?: unknown }).visibilityState)
  /** A task window on `src`; no doc is read in these tests. */
  const open = async (src: Omit<DataSource, "loadDocContent" | "loadTaskTimeLog">) => {
    renderWithData(<TaskWindow taskId="t1" />, { loadDocContent: never, loadTaskTimeLog: never, ...src })
    await act(() => jest.advanceTimersByTimeAsync(0))
  }

  // Long after the Last edited in these rows: no follow-up read for the same minute.
  beforeEach(() => jest.setSystemTime(new Date(2026, 10, 30, 9, 0, 0)))

  it("reloads the body when the task's Last edited changes, keeping the old one on screen meanwhile", async () => {
    const reload = deferred<TaskContent>()
    const loadTaskContent = jest.fn().mockResolvedValueOnce(content("Water daily")).mockReturnValueOnce(reload.promise)
    const loadWorkspace = jest
      .fn()
      .mockResolvedValueOnce(edited("2026-11-29T20:00:00"))
      .mockResolvedValue(edited("2026-11-30T08:58:00")) // more than 2 min before the reload: no follow-up
    await open({ kind: "notion", loadWorkspace, loadTaskContent, loadTaskComments: never })
    expect(screen.getByText("Water daily")).toBeInTheDocument()

    await tick() // Last edited moved: the body is read again
    expect(loadTaskContent).toHaveBeenCalledTimes(2)
    expect(screen.getByText("Water daily")).toBeInTheDocument()
    expect(document.querySelector("[aria-busy=true]")).toBeNull()

    await act(async () => reload.resolve(content("Water twice a day")))
    expect(screen.getByText("Water twice a day")).toBeInTheDocument()
    expect(screen.queryByText("Water daily")).not.toBeInTheDocument()

    await tick() // nothing changed since: no more reads
    expect(loadTaskContent).toHaveBeenCalledTimes(2)
  })

  it("keeps the old body when a reload fails, and tries again at the next check, not at once", async () => {
    const loadTaskContent = jest
      .fn()
      .mockResolvedValueOnce(content("Water daily"))
      .mockRejectedValueOnce(new DataSourceError("Notion returned an error (rate_limited)."))
      .mockResolvedValue(content("Water twice a day"))
    const loadWorkspace = jest
      .fn()
      .mockResolvedValueOnce(edited("2026-11-29T20:00:00"))
      .mockResolvedValue(edited("2026-11-30T08:59:00"))
    await open({ kind: "notion", loadWorkspace, loadTaskContent, loadTaskComments: never })

    await tick() // the reload fails
    expect(loadTaskContent).toHaveBeenCalledTimes(2)
    expect(screen.getByText("Water daily")).toBeInTheDocument()
    expect(screen.queryByText(/Couldn't load the description/)).not.toBeInTheDocument()

    await act(() => jest.advanceTimersByTimeAsync(HOUR)) // no retry without a check
    expect(loadTaskContent).toHaveBeenCalledTimes(2)
    await focus()
    expect(loadTaskContent).toHaveBeenCalledTimes(3)
    expect(screen.getByText("Water twice a day")).toBeInTheDocument()
  })

  it("reads the body once more when it was read in the same minute as its Last edited", async () => {
    // Last edited is rounded down to the minute: an edit at 20:00:50 still says 20:00.
    jest.setSystemTime(new Date(2026, 10, 29, 20, 0, 30))
    const loadTaskContent = jest
      .fn()
      .mockResolvedValueOnce(content("Water daily"))
      .mockResolvedValue(content("Water twice a day"))
    const loadWorkspace = jest.fn().mockResolvedValue(edited("2026-11-29T20:00:00"))
    await open({ kind: "notion", loadWorkspace, loadTaskContent, loadTaskComments: never })

    // Not at a check before the minute and the clock slack are over (20:02)…
    await act(() => jest.advanceTimersByTimeAsync(LAST_EDITED_SLACK_MS - 30_000 - 1)) // 20:01:59.999
    await focus()
    expect(loadWorkspace).toHaveBeenCalledTimes(2)
    expect(loadTaskContent).toHaveBeenCalledTimes(1)
    // …then at the next workspace check, once.
    await tick()
    expect(loadTaskContent).toHaveBeenCalledTimes(2)
    expect(screen.getByText("Water twice a day")).toBeInTheDocument()
    await tick()
    await tick()
    expect(loadTaskContent).toHaveBeenCalledTimes(2)
  })

  it("checks the comments on their own at the next focus and shows a new one", async () => {
    const loadTaskContent = jest.fn().mockResolvedValue(content("Water daily", [comment("c1", "Seeds bought")]))
    const loadTaskComments = jest.fn().mockResolvedValue({
      comments: [comment("c1", "Seeds bought"), comment("c2", "Sown on Sunday")],
      commentsTruncated: false,
    })
    const loadWorkspace = jest.fn().mockResolvedValue(edited("2026-11-29T20:00:00"))
    await open({ kind: "notion", loadWorkspace, loadTaskContent, loadTaskComments })
    expect(screen.getByText("Seeds bought")).toBeInTheDocument()

    // The first load brought the comments: no check right after it, nor without a focus.
    await focus()
    await act(() => jest.advanceTimersByTimeAsync(HOUR))
    expect(loadTaskComments).not.toHaveBeenCalled()
    expect(screen.queryByText("Sown on Sunday")).not.toBeInTheDocument()

    await focus()
    expect(loadTaskComments).toHaveBeenCalledWith("t1", expect.any(AbortSignal))
    expect(screen.getByText("Sown on Sunday")).toBeInTheDocument()
    expect(screen.getByText("Water daily")).toBeInTheDocument()
    expect(loadTaskContent).toHaveBeenCalledTimes(1) // the body isn't read again for comments
  })

  it("doesn't check the comments in a hidden tab, and stops when the window closes", async () => {
    const loadTaskComments = jest.fn().mockResolvedValue({ comments: [], commentsTruncated: false })
    const src: DataSource = {
      kind: "notion",
      loadDocContent: jest.fn(),
      loadTaskTimeLog: jest.fn(),
      loadWorkspace: jest.fn().mockResolvedValue(edited("2026-11-29T20:00:00")),
      loadTaskContent: jest.fn().mockResolvedValue(content("Water daily")),
      loadTaskComments,
    }
    const { unmount } = renderWithData(<TaskWindow taskId="t1" />, src)
    await act(() => jest.advanceTimersByTimeAsync(0))
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" })
    try {
      await act(() => jest.advanceTimersByTimeAsync(CHECK_GAP_MS * 4))
      await focus()
      expect(loadTaskComments).not.toHaveBeenCalled()
    } finally {
      delete (document as { visibilityState?: unknown }).visibilityState
    }
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"))
    })
    expect(loadTaskComments).toHaveBeenCalledTimes(1)

    unmount()
    await tick()
    expect(loadTaskComments).toHaveBeenCalledTimes(1)
  })

  it("drops a comments answer older than the body reload that already showed newer comments", async () => {
    const slowComments = deferred<TaskComments>()
    const loadTaskContent = jest
      .fn()
      .mockResolvedValueOnce(content("Water daily", [comment("c1", "Seeds bought")]))
      .mockResolvedValue(content("Water daily", [comment("c1", "Seeds bought"), comment("c2", "Sown on Sunday")]))
    const loadWorkspace = jest
      .fn()
      .mockResolvedValueOnce(edited("2026-11-29T20:00:00"))
      .mockResolvedValueOnce(edited("2026-11-29T20:00:00"))
      .mockResolvedValue(edited("2026-11-30T08:59:00"))
    await open({ kind: "notion", loadWorkspace, loadTaskContent, loadTaskComments: () => slowComments.promise })

    await tick() // a comments check starts and hangs; the workspace is unchanged
    await tick() // Last edited moved: the body (and comments) are read again
    expect(screen.getByText("Sown on Sunday")).toBeInTheDocument()

    await act(async () => slowComments.resolve({ comments: [comment("c1", "Seeds bought")], commentsTruncated: false }))
    expect(screen.getByText("Sown on Sunday")).toBeInTheDocument()
  })

  it("keeps a complete body when a reload is cut short by a failed nested read, and reads it again", async () => {
    const loadTaskContent = jest
      .fn()
      .mockResolvedValueOnce(content("Water daily"))
      .mockResolvedValueOnce(partial("Water", [comment("c1", "Seeds bought")]))
      .mockResolvedValue(content("Water twice a day", [comment("c1", "Seeds bought")]))
    const loadWorkspace = jest
      .fn()
      .mockResolvedValueOnce(edited("2026-11-29T20:00:00"))
      .mockResolvedValue(edited("2026-11-30T08:59:00"))
    await open({ kind: "notion", loadWorkspace, loadTaskContent, loadTaskComments: never })

    await tick() // Last edited moved; the reload comes back partial
    expect(loadTaskContent).toHaveBeenCalledTimes(2)
    expect(screen.getByText("Water daily")).toBeInTheDocument()
    expect(screen.queryByText(/more content than the dashboard reads|incomplete/i)).not.toBeInTheDocument()
    expect(screen.getByText("Seeds bought")).toBeInTheDocument() // its comments are complete

    await tick() // same Last edited, read again at the next check
    expect(loadTaskContent).toHaveBeenCalledTimes(3)
    expect(screen.getByText("Water twice a day")).toBeInTheDocument()
  })

  it("reads a body that came back partial again, then keeps it as it is after MAX_PARTIAL_READS", async () => {
    const loadTaskContent = jest.fn().mockResolvedValue(partial("Water daily"))
    const loadWorkspace = jest.fn().mockResolvedValue(edited("2026-11-29T20:00:00"))
    await open({ kind: "notion", loadWorkspace, loadTaskContent, loadTaskComments: never })
    expect(screen.getByText("Water daily")).toBeInTheDocument() // better than nothing

    for (let i = 0; i < 30; i++) await tick() // 30 checks
    expect(loadTaskContent).toHaveBeenCalledTimes(MAX_PARTIAL_READS)
    expect(screen.getByText("Water daily")).toBeInTheDocument()
  })

  it("keeps a complete body through partial reloads, then shows the newer one with its note", async () => {
    const loadTaskContent = jest
      .fn()
      .mockResolvedValueOnce(content("Water daily"))
      .mockResolvedValue(partial("Water twice a day"))
    const loadWorkspace = jest
      .fn()
      .mockResolvedValueOnce(edited("2026-11-29T20:00:00"))
      .mockResolvedValue(edited("2026-11-30T08:59:00"))
    await open({ kind: "notion", loadWorkspace, loadTaskContent, loadTaskComments: never })

    // The first load, then MAX_PARTIAL_READS - 1 partial reloads: the complete body stays.
    for (let i = 0; i < 30 && loadTaskContent.mock.calls.length < MAX_PARTIAL_READS; i++) await tick()
    expect(loadTaskContent).toHaveBeenCalledTimes(MAX_PARTIAL_READS)
    expect(screen.getByText("Water daily")).toBeInTheDocument()
    expect(screen.queryByText(/couldn't be read/)).not.toBeInTheDocument()

    // The last partial reload is shown: the latest edits, said to be incomplete. Then no more reads.
    for (let i = 0; i < 30; i++) await tick()
    expect(loadTaskContent).toHaveBeenCalledTimes(MAX_PARTIAL_READS + 1)
    expect(screen.getByText("Water twice a day")).toBeInTheDocument()
    expect(screen.queryByText("Water daily")).not.toBeInTheDocument()
    expect(screen.getByText(/Part of this page couldn't be read from Notion/)).toBeInTheDocument()
  })

  it("counts the follow-up read toward the same MAX_PARTIAL_READS, with Notion's clock ahead of this one", async () => {
    // Notion's clock is about 50 s ahead: at 20:00:30 here, Last edited already says 20:01, so the
    // follow-up is due at 20:03, after the partial reads have stopped.
    jest.setSystemTime(new Date(2026, 10, 29, 20, 0, 30))
    const loadTaskContent = jest.fn().mockResolvedValue(partial("Water daily"))
    const loadWorkspace = jest.fn().mockResolvedValue(edited("2026-11-29T20:01:00"))
    await open({ kind: "notion", loadWorkspace, loadTaskContent, loadTaskComments: never })

    for (let i = 0; i < 30; i++) await tick() // 30 checks
    expect(loadTaskContent).toHaveBeenCalledTimes(MAX_PARTIAL_READS)
    expect(screen.getByText(/Part of this page couldn't be read from Notion/)).toBeInTheDocument()
  })

  it("counts a partial first load for the Last edited known then, not for an edit during its wait", async () => {
    jest.setSystemTime(new Date(2026, 10, 30, 9, 0, 30))
    const first = deferred<Workspace>()
    const loadTaskContent = jest.fn().mockResolvedValue(partial("Water daily"))
    const loadWorkspace = jest.fn().mockReturnValueOnce(first.promise).mockResolvedValue(edited("2026-11-30T09:00:00"))
    // The window opens before the workspace is loaded: its first load comes back partial.
    await open({ kind: "notion", loadWorkspace, loadTaskContent, loadTaskComments: never })
    expect(loadTaskContent).toHaveBeenCalledTimes(1)
    // The workspace arrives with the Last edited of that read, then a new edit during the first wait.
    await act(async () => first.resolve(edited("2026-11-30T08:55:00")))

    for (let i = 0; i < 30; i++) await tick()
    // The new edit gets MAX_PARTIAL_READS reads of its own.
    expect(loadTaskContent).toHaveBeenCalledTimes(1 + MAX_PARTIAL_READS)
  })

  it("reads a partial first load again at the first check after a hidden tab comes back", async () => {
    // Opened in a background tab: the first load comes back partial before the workspace, which then
    // arrives while the tab is still hidden.
    setHidden(true)
    const first = deferred<Workspace>()
    const loadTaskContent = jest
      .fn()
      .mockResolvedValueOnce(partial("Water daily"))
      .mockResolvedValue(content("Water daily, then thin out"))
    const loadWorkspace = jest.fn().mockReturnValueOnce(first.promise).mockResolvedValue(edited("2026-11-29T20:00:00"))
    await open({ kind: "notion", loadWorkspace, loadTaskContent, loadTaskComments: never })
    await act(async () => first.resolve(edited("2026-11-29T20:00:00")))
    expect(loadTaskContent).toHaveBeenCalledTimes(1)

    await act(() => jest.advanceTimersByTimeAsync(CHECK_GAP_MS))
    await act(async () => setHidden(false)) // back: a check, and the body is read again at it
    await act(() => jest.advanceTimersByTimeAsync(0))
    expect(loadWorkspace).toHaveBeenCalledTimes(2)
    expect(loadTaskContent).toHaveBeenCalledTimes(2)
    expect(screen.getByText("Water daily, then thin out")).toBeInTheDocument()
  })

  it("loads the open Time log for a new total only once a hidden tab is visible again", async () => {
    const late = deferred<Workspace>()
    const withTotal = (min: number): Workspace => {
      const w = edited("2026-11-29T20:00:00")
      return { ...w, tasks: [{ ...w.tasks[0], timeSpentMin: min }] }
    }
    const loadTaskTimeLog = jest.fn().mockResolvedValue({ entries: [], truncated: false })
    const loadWorkspace = jest
      .fn()
      .mockResolvedValueOnce(withTotal(30))
      .mockReturnValueOnce(late.promise)
      .mockResolvedValue(withTotal(45))
    renderWithData(<TaskWindow taskId="t1" />, {
      kind: "notion",
      loadWorkspace,
      loadTaskContent: jest.fn().mockResolvedValue(content("Water daily")),
      loadTaskComments: never,
      loadDocContent: never,
      loadTaskTimeLog,
    })
    await act(() => jest.advanceTimersByTimeAsync(0))
    fireEvent.click(screen.getByRole("button", { name: /Time log/ }))
    await act(() => jest.advanceTimersByTimeAsync(0))
    expect(loadTaskTimeLog).toHaveBeenCalledTimes(1)

    await tick() // a check starts while visible…
    setHidden(true)
    await act(async () => late.resolve(withTotal(45))) // …and brings a new total once hidden
    await act(() => jest.advanceTimersByTimeAsync(HOUR))
    expect(loadTaskTimeLog).toHaveBeenCalledTimes(1)

    await act(async () => setHidden(false))
    expect(loadTaskTimeLog).toHaveBeenCalledTimes(2)
  })

  it("gives a new Last edited its own MAX_PARTIAL_READS after the old one gave up", async () => {
    let current = "2026-11-29T20:00:00"
    const loadTaskContent = jest.fn().mockResolvedValue(partial("Water daily"))
    const loadWorkspace = jest.fn(() => Promise.resolve(edited(current)))
    await open({ kind: "notion", loadWorkspace, loadTaskContent, loadTaskComments: never })

    for (let i = 0; i < 30; i++) await tick()
    expect(loadTaskContent).toHaveBeenCalledTimes(MAX_PARTIAL_READS)

    current = "2026-11-30T08:00:00" // a new edit
    for (let i = 0; i < 30; i++) await tick()
    expect(loadTaskContent).toHaveBeenCalledTimes(2 * MAX_PARTIAL_READS)
  })

  it("starts the count of partial reads again after a complete one", async () => {
    const loadTaskContent = jest
      .fn()
      .mockResolvedValueOnce(content("Water daily"))
      .mockResolvedValueOnce(partial("Water twice"))
      .mockResolvedValueOnce(content("Water twice a day"))
      .mockResolvedValue(partial("Water three times a day"))
    const loadWorkspace = jest
      .fn()
      .mockResolvedValueOnce(edited("2026-11-29T20:00:00"))
      .mockResolvedValue(edited("2026-11-30T09:00:00")) // edited now: the follow-up is due at 09:02
    await open({ kind: "notion", loadWorkspace, loadTaskContent, loadTaskComments: never })

    // The change: one partial reload, then a complete one. The follow-up: MAX_PARTIAL_READS partial
    // reads of its own, the complete body kept until the last one.
    for (let i = 0; i < 30; i++) await tick()
    expect(loadTaskContent).toHaveBeenCalledTimes(3 + MAX_PARTIAL_READS)
    expect(screen.getByText("Water three times a day")).toBeInTheDocument()
  })

  it("aborts the read in flight when the window shows another task", async () => {
    const signals: AbortSignal[] = []
    const loadTaskContent = jest.fn((_id: string, signal: AbortSignal) => {
      signals.push(signal)
      return never()
    })
    const src: DataSource = {
      kind: "notion",
      loadDocContent: jest.fn(),
      loadTaskTimeLog: jest.fn(),
      loadWorkspace: jest.fn().mockResolvedValue(edited("2026-11-29T20:00:00")),
      loadTaskContent,
      loadTaskComments: never,
    }
    const { rerender } = renderWithData(<TaskWindow taskId="t1" />, src)
    await act(() => jest.advanceTimersByTimeAsync(0))
    expect(signals).toHaveLength(1)
    expect(signals[0].aborted).toBe(false)

    rerender(
      <SourceProvider source={src}>
        <DataProvider>
          <TaskWindow taskId="t2" />
        </DataProvider>
      </SourceProvider>,
    )
    await act(() => jest.advanceTimersByTimeAsync(0))
    expect(signals[0].aborted).toBe(true)
  })

  it("aborts a body reload in flight when the window closes", async () => {
    const signals: AbortSignal[] = []
    const loadTaskContent = jest.fn((_id: string, signal: AbortSignal) => {
      signals.push(signal)
      return signals.length === 1 ? Promise.resolve(content("Water daily")) : never()
    })
    const loadWorkspace = jest
      .fn()
      .mockResolvedValueOnce(edited("2026-11-29T20:00:00"))
      .mockResolvedValue(edited("2026-11-30T08:59:00"))
    const { unmount } = renderWithData(<TaskWindow taskId="t1" />, {
      kind: "notion",
      loadDocContent: jest.fn(),
      loadTaskTimeLog: jest.fn(),
      loadWorkspace,
      loadTaskContent,
      loadTaskComments: never,
    })
    await act(() => jest.advanceTimersByTimeAsync(0))
    await tick() // Last edited moved: a reload starts and hangs
    expect(signals).toHaveLength(2)
    expect(signals[1].aborted).toBe(false)

    unmount()
    expect(signals[1].aborted).toBe(true)
  })

  it("doesn't read the body in a hidden tab, even when a workspace answer arrives after it was hidden", async () => {
    const late = deferred<Workspace>()
    const loadTaskContent = jest.fn().mockResolvedValue(content("Water daily"))
    const loadWorkspace = jest
      .fn()
      .mockResolvedValueOnce(edited("2026-11-29T20:00:00"))
      .mockReturnValueOnce(late.promise)
      .mockResolvedValue(edited("2026-11-30T08:59:00"))
    await open({ kind: "notion", loadWorkspace, loadTaskContent, loadTaskComments: never })

    await tick() // a workspace check starts while the tab is visible…
    setHidden(true)
    await act(async () => late.resolve(edited("2026-11-30T08:59:00"))) // …and answers once it is hidden
    await act(() => jest.advanceTimersByTimeAsync(CHECK_GAP_MS * 3))
    expect(loadTaskContent).toHaveBeenCalledTimes(1)

    await act(async () => setHidden(false)) // back: the workspace check picks the reload up
    await act(() => jest.advanceTimersByTimeAsync(0))
    expect(loadTaskContent).toHaveBeenCalledTimes(2)
  })

  it("stops checking the comments while the task is missing from the workspace", async () => {
    const loadTaskComments = jest.fn().mockResolvedValue({ comments: [], commentsTruncated: false })
    const loadWorkspace = jest
      .fn()
      .mockResolvedValueOnce(edited("2026-11-29T20:00:00"))
      .mockResolvedValue({ ...workspace("todo"), tasks: [] })
    await open({
      kind: "notion",
      loadWorkspace,
      loadTaskContent: () => Promise.resolve(content("Water daily")),
      loadTaskComments,
    })

    await tick() // the task is gone; the comments check of this focus sees it too late or not at all
    expect(screen.getByRole("heading", { name: "Task not found" })).toBeInTheDocument()
    const calls = loadTaskComments.mock.calls.length
    await tick()
    await tick()
    expect(loadTaskComments).toHaveBeenCalledTimes(calls)
  })
})

describe("live body in an open doc window", () => {
  // Made-up doc (AGENTS.md: no real Notion content in tests).
  const withDoc = (lastEdited: string): Workspace => ({
    ...workspace("todo"),
    docs: [{ id: "d1", name: "Planting notes", projectId: "p1", type: "Notes", lastEdited }],
  })
  const doc = (text: string, bodyReadFailed = false): DocContent => ({
    body: [{ kind: "paragraph", text: [{ text }], children: [] }],
    bodyTruncated: bodyReadFailed,
    bodyReadFailed,
  })
  const src = (loadWorkspace: jest.Mock, loadDocContent: jest.Mock): DataSource => ({
    kind: "notion",
    loadWorkspace,
    loadTaskContent: jest.fn(),
    loadTaskComments: jest.fn(),
    loadTaskTimeLog: jest.fn(),
    loadDocContent,
  })
  const open = async (source: DataSource) => {
    renderWithData(<DocWindow docId="d1" />, source)
    await act(() => jest.advanceTimersByTimeAsync(0))
  }

  // Long after the Last edited in these rows: no follow-up read for the same minute.
  beforeEach(() => jest.setSystemTime(new Date(2026, 10, 30, 9, 0, 0)))

  it("reads the body again when the doc's Last edited changes, keeping the old one on screen meanwhile", async () => {
    let answer!: (c: DocContent) => void
    const loadDocContent = jest
      .fn()
      .mockResolvedValueOnce(doc("Sow in March"))
      .mockReturnValueOnce(new Promise<DocContent>(resolve => (answer = resolve)))
    const loadWorkspace = jest
      .fn()
      .mockResolvedValueOnce(withDoc("2026-11-29T20:00:00"))
      .mockResolvedValue(withDoc("2026-11-30T08:58:00")) // more than 2 min before the reload: no follow-up
    await open(src(loadWorkspace, loadDocContent))
    expect(screen.getByText("Sow in March")).toBeInTheDocument()

    await tick() // Last edited moved
    expect(loadDocContent).toHaveBeenCalledTimes(2)
    expect(screen.getByText("Sow in March")).toBeInTheDocument()
    await act(async () => answer(doc("Sow in April")))
    expect(screen.getByText("Sow in April")).toBeInTheDocument()

    await tick() // nothing changed since: no more reads
    expect(loadDocContent).toHaveBeenCalledTimes(2)
  })

  it("reads a body cut short by a failed read again at the next check, and stops reading once it is complete", async () => {
    const loadDocContent = jest
      .fn()
      .mockResolvedValueOnce(doc("Sow in March", true))
      .mockResolvedValue(doc("Sow in March, then thin out"))
    const loadWorkspace = jest.fn().mockResolvedValue(withDoc("2026-11-29T20:00:00"))
    await open(src(loadWorkspace, loadDocContent))
    expect(screen.getByText(/Part of this doc couldn't be read/)).toBeInTheDocument()

    // Not at once, even though the first workspace check arrived with the partial read.
    await act(() => jest.advanceTimersByTimeAsync(HOUR))
    expect(loadDocContent).toHaveBeenCalledTimes(1)
    await focus()
    expect(loadDocContent).toHaveBeenCalledTimes(2)
    expect(screen.getByText("Sow in March, then thin out")).toBeInTheDocument()
    expect(screen.queryByText(/Part of this doc couldn't be read/)).not.toBeInTheDocument()
    await tick()
    expect(loadDocContent).toHaveBeenCalledTimes(2)
  })

  it("reads a partial first load again at the first check that lists the doc, when the one before didn't", async () => {
    // Opened by a link right after the doc was created: its body comes back partial, and the first
    // workspace answer (an older server snapshot) doesn't list it yet.
    let answer!: (w: Workspace) => void
    const loadDocContent = jest
      .fn()
      .mockResolvedValueOnce(doc("Sow in March", true))
      .mockResolvedValue(doc("Sow in March, then thin out"))
    const loadWorkspace = jest
      .fn()
      .mockReturnValueOnce(new Promise<Workspace>(resolve => (answer = resolve)))
      .mockResolvedValue(withDoc("2026-11-29T20:00:00"))
    await open(src(loadWorkspace, loadDocContent))
    await act(async () => answer(workspace("todo"))) // no doc in it
    expect(loadDocContent).toHaveBeenCalledTimes(1)

    await tick() // the doc is listed: its body is read again at this check
    expect(loadWorkspace).toHaveBeenCalledTimes(2)
    expect(loadDocContent).toHaveBeenCalledTimes(2)
    expect(screen.getByText("Sow in March, then thin out")).toBeInTheDocument()
  })

  it("reads once more at the first check after LAST_EDITED_SLACK_MS when the doc was read in the minute of its Last edited", async () => {
    jest.setSystemTime(new Date(2026, 10, 30, 9, 0, 30))
    const loadDocContent = jest.fn().mockResolvedValue(doc("Sow in March"))
    const loadWorkspace = jest.fn().mockResolvedValue(withDoc("2026-11-30T09:00:00"))
    await open(src(loadWorkspace, loadDocContent))
    expect(loadDocContent).toHaveBeenCalledTimes(1)
    await act(() => jest.advanceTimersByTimeAsync(LAST_EDITED_SLACK_MS - 30_000 - 1)) // 09:01:59.999
    await focus() // a check before the follow-up is due leaves the body alone
    expect(loadWorkspace).toHaveBeenCalledTimes(2)
    expect(loadDocContent).toHaveBeenCalledTimes(1)
    await tick()
    expect(loadDocContent).toHaveBeenCalledTimes(2)
  })
})
