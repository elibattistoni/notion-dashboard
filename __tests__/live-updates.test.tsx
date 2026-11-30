import { act, fireEvent, screen } from "@testing-library/react"
import { Dashboard } from "@/components/dashboard/Dashboard"
import { Modal } from "@/components/dashboard/Modal"
import { TaskWindow } from "@/components/dashboard/TaskWindow"
import { useData } from "@/components/dashboard/DataProvider"
import { UpdatedIndicator } from "@/components/dashboard/Shell"
import { POLL_MS } from "@/lib/data/polling"
import { DataSourceError, type DataSource } from "@/lib/data/source"
import type { Task, Workspace } from "@/lib/data/types"
import { renderWithData } from "@/test/render-with-data"

jest.mock("next/navigation", () => jest.requireActual("@/test/render-with-data").navigationMock())

beforeEach(() => jest.useFakeTimers())
afterEach(() => jest.useRealTimers())

// Made-up rows (AGENTS.md: no real Notion content in tests).
const workspace = (status: "todo" | "in progress"): Workspace => ({
  projects: [{ id: "p1", name: "Garden", area: null, type: null }],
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

const tick = () => act(() => jest.advanceTimersByTimeAsync(POLL_MS))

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

  it("keeps the data when a later check fails, says so, and recovers by itself", async () => {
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

    // After a failure the next check waits twice as long.
    await act(() => jest.advanceTimersByTimeAsync(POLL_MS * 2))
    expect(screen.getByTestId("probe")).toHaveTextContent("ready: in progress")
    expect(shown()).toHaveTextContent("Updated just now")
    expect(screen.getByRole("status")).toHaveTextContent(/^Updated again$/)
  })

  it("doesn't announce the minutes passing to screen readers", async () => {
    const load = jest.fn().mockResolvedValue(workspace("todo"))
    renderWithData(<UpdatedIndicator />, source(load))
    await act(() => jest.advanceTimersByTimeAsync(0))
    // The page stays hidden, so no check runs and the data ages.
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

  it("recovers from a failed first load without a click", async () => {
    const load = jest
      .fn()
      .mockRejectedValueOnce(new DataSourceError("Couldn't reach the local server. Is it still running?"))
      .mockResolvedValue(workspace("todo"))
    renderWithData(<Probe />, source(load))
    await act(() => jest.advanceTimersByTimeAsync(0))
    expect(screen.getByTestId("probe")).toHaveTextContent("error")
    await act(() => jest.advanceTimersByTimeAsync(POLL_MS * 2))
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
        { id: "p1", name: "Garden", area: null, type: null },
        { id: "p2", name: "Kitchen", area: null, type: null },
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
