import { act, fireEvent, render, screen, within } from "@testing-library/react"
import { Dashboard } from "@/components/prototype/Dashboard"
import { Modal } from "@/components/prototype/Modal"
import { PrototypeProvider, usePrototype, type DataMode } from "@/components/prototype/PrototypeProvider"
import { TaskList } from "@/components/prototype/TaskList"
import { TaskWindow } from "@/components/prototype/TaskWindow"

const back = jest.fn()
jest.mock("next/navigation", () => ({
  useRouter: () => ({ back }),
  usePathname: () => "/prototype",
}))

beforeEach(() => back.mockClear())

function ModeSwitch({ mode }: { mode: DataMode }) {
  const { setMode } = usePrototype()
  return (
    <button type="button" onClick={() => setMode(mode)}>
      switch to {mode}
    </button>
  )
}

function AgentEdit({ taskId }: { taskId: string }) {
  const { simulateAgentEdit } = usePrototype()
  return (
    <button type="button" onClick={() => simulateAgentEdit(taskId)}>
      agent edit
    </button>
  )
}

describe("TaskList", () => {
  it("groups by status and nests collapsible subtasks under their parent", () => {
    render(
      <PrototypeProvider>
        <TaskList projectId="garden" />
      </PrototypeProvider>,
    )
    const inProgress = screen.getByRole("region", { name: /in progress/ })
    expect(within(inProgress).getByText("Planting calendar view")).toBeInTheDocument()
    const subtasks = screen.getByRole("list", { name: "Subtasks of Planting calendar view" })
    expect(within(subtasks).getAllByRole("listitem")).toHaveLength(3)

    fireEvent.click(screen.getByRole("button", { name: "Collapse 3 subtasks of Planting calendar view" }))
    expect(screen.queryByRole("list", { name: "Subtasks of Planting calendar view" })).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Expand 3 subtasks of Planting calendar view" })).toHaveAttribute(
      "aria-expanded",
      "false",
    )
  })

  it("shows the row details: checklist progress, blocked and blocking", () => {
    render(
      <PrototypeProvider>
        <TaskList projectId="garden" />
      </PrototypeProvider>,
    )
    const calendar = screen.getByTestId("row-g1")
    expect(within(calendar).getByText("3/5")).toBeInTheDocument()
    expect(within(calendar).getByText("Blocking 1")).toBeInTheDocument()
    expect(within(screen.getByTestId("row-g4")).getByText("Blocked")).toBeInTheDocument()
  })

  it("hide done removes the done groups and done subtasks", () => {
    render(
      <PrototypeProvider>
        <TaskList projectId="garden" />
      </PrototypeProvider>,
    )
    expect(screen.getByRole("region", { name: /^done/ })).toBeInTheDocument()
    fireEvent.click(screen.getByRole("checkbox", { name: "Hide done" }))
    expect(screen.queryByRole("region", { name: /^done/ })).not.toBeInTheDocument()
    expect(screen.queryByText("Month grid component")).not.toBeInTheDocument()
    expect(screen.getByText("Frost date markers")).toBeInTheDocument()
  })

  it("shows an empty state with a way out when no task matches the filters", () => {
    render(
      <PrototypeProvider>
        <TaskList projectId="homelab" />
      </PrototypeProvider>,
    )
    fireEvent.click(screen.getByRole("button", { name: "Release" }))
    fireEvent.click(screen.getByRole("checkbox", { name: "R1.0" }))
    expect(screen.getByText("No tasks match these filters")).toBeInTheDocument()
    fireEvent.click(screen.getAllByRole("button", { name: "Clear filters" })[0])
    expect(screen.getByText("Back up the NAS to an external disk")).toBeInTheDocument()
  })

  it("shows skeletons while loading and an empty state without tasks", () => {
    render(
      <PrototypeProvider>
        <ModeSwitch mode="loading" />
        <ModeSwitch mode="empty" />
        <TaskList projectId="garden" />
      </PrototypeProvider>,
    )
    fireEvent.click(screen.getByRole("button", { name: "switch to loading" }))
    expect(screen.getByLabelText("Loading tasks")).toHaveAttribute("aria-busy", "true")
    fireEvent.click(screen.getByRole("button", { name: "switch to empty" }))
    expect(screen.getByText("No tasks in this project yet")).toBeInTheDocument()
  })
})

describe("Dashboard", () => {
  it("opens a status's tasks in a panel from its slice or legend entry, and closes it", () => {
    render(
      <PrototypeProvider>
        <Dashboard />
      </PrototypeProvider>,
    )
    // No panel until a status is chosen.
    expect(screen.queryByRole("region", { name: /^Tasks with status/ })).not.toBeInTheDocument()

    fireEvent.click(screen.getByTestId("slice-merged"))
    const panel = screen.getByRole("region", { name: "Tasks with status merged" })
    expect(within(panel).getByText("Plant catalogue import")).toBeInTheDocument()
    expect(within(panel).getByText("Menu page with allergens")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /^merged/ })).toHaveAttribute("aria-pressed", "true")

    fireEvent.change(screen.getByRole("combobox", { name: "Project" }), { target: { value: "bakery" } })
    expect(within(panel).queryByText("Plant catalogue import")).not.toBeInTheDocument()

    // Clicking the open status again closes the panel.
    fireEvent.click(screen.getByRole("button", { name: /^merged/ }))
    expect(screen.queryByRole("region", { name: /^Tasks with status/ })).not.toBeInTheDocument()
  })

  it("closes the panel and clears the selection with the x button", () => {
    render(
      <PrototypeProvider>
        <Dashboard />
      </PrototypeProvider>,
    )
    fireEvent.click(screen.getByRole("button", { name: /^todo/ }))
    expect(screen.getByRole("region", { name: "Tasks with status todo" })).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Close the list" }))
    expect(screen.queryByRole("region", { name: /^Tasks with status/ })).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: /^todo/ })).toHaveAttribute("aria-pressed", "false")
    expect(screen.queryByRole("button", { name: /^All/ })).not.toBeInTheDocument()
  })

  it("leaves out the status pill in the slice panel, where the status is already clear", () => {
    render(
      <PrototypeProvider>
        <Dashboard />
      </PrototypeProvider>,
    )
    fireEvent.click(screen.getByTestId("slice-merged"))
    const panel = screen.getByRole("region", { name: "Tasks with status merged" })
    // Only the panel's header pill says "merged"; the rows don't repeat it.
    expect(within(panel).getAllByText("merged")).toHaveLength(1)
  })

  it("doesn't reopen a status that the chosen project doesn't have when switching back", () => {
    render(
      <PrototypeProvider>
        <Dashboard />
      </PrototypeProvider>,
    )
    const project = screen.getByRole("combobox", { name: "Project" })
    fireEvent.click(screen.getByRole("button", { name: /^released/ }))
    expect(screen.getByRole("region", { name: "Tasks with status released" })).toBeInTheDocument()

    fireEvent.change(project, { target: { value: "homelab" } })
    fireEvent.change(project, { target: { value: "all" } })
    expect(screen.queryByRole("region", { name: /^Tasks with status/ })).not.toBeInTheDocument()
  })

  it("splits due soon into overdue and next 7 days", () => {
    render(
      <PrototypeProvider>
        <Dashboard />
      </PrototypeProvider>,
    )
    expect(screen.getByText(/^Overdue · \d+$/)).toBeInTheDocument()
    expect(screen.getByText(/^Next 7 days · \d+$/)).toBeInTheDocument()
  })
})

describe("Task window", () => {
  it("toggles side panels from the icons on its right edge", () => {
    render(
      <PrototypeProvider>
        <TaskWindow taskId="g1" variant="page" />
      </PrototypeProvider>,
    )
    expect(screen.getByRole("region", { name: "Comments" })).toBeInTheDocument()
    const rail = screen.getByRole("toolbar", { name: "Side panels" })

    fireEvent.click(within(rail).getByRole("button", { name: /Status history/ }))
    const history = screen.getByRole("region", { name: "Status history" })
    expect(within(history).getByText("in progress")).toBeInTheDocument()

    fireEvent.click(within(rail).getByRole("button", { name: /GitHub/ }))
    expect(screen.getByText("feat/planting-calendar")).toBeInTheDocument()

    fireEvent.click(within(rail).getByRole("button", { name: /Comments/ }))
    expect(screen.queryByRole("region", { name: "Comments" })).not.toBeInTheDocument()
  })

  it("tells when a task was changed by someone else while it is open", () => {
    render(
      <PrototypeProvider>
        <AgentEdit taskId="g1b" />
        <TaskWindow taskId="g1b" variant="page" />
      </PrototypeProvider>,
    )
    fireEvent.click(screen.getByRole("button", { name: "agent edit" }))
    expect(screen.getByRole("status")).toHaveTextContent(
      /Changed in Notion at \d\d:\d\d by .*Status in progress → done/,
    )
    expect(screen.getByRole("status")).toHaveTextContent(/Completed — → \d+ \w+ \d{4}, \d\d:\d\d/)
    fireEvent.click(screen.getByRole("button", { name: "Got it" }))
    expect(screen.queryByText(/Changed in Notion/)).not.toBeInTheDocument()
  })

  it("keeps the close button while loading", () => {
    render(
      <PrototypeProvider>
        <ModeSwitch mode="loading" />
        <TaskWindow taskId="g1" variant="modal" />
      </PrototypeProvider>,
    )
    fireEvent.click(screen.getByRole("button", { name: "switch to loading" }))
    fireEvent.click(screen.getByRole("button", { name: "Close (Esc)" }))
    expect(back).toHaveBeenCalledTimes(1)
  })

  it("names each checklist checkbox with its text", () => {
    render(
      <PrototypeProvider>
        <TaskWindow taskId="g1" variant="page" />
      </PrototypeProvider>,
    )
    expect(screen.getByRole("checkbox", { name: "Month grid layout" })).toBeChecked()
    expect(screen.getByRole("checkbox", { name: "Print styles" })).not.toBeChecked()
  })

  it("builds the fixtures from the day the server passes in", () => {
    render(
      <PrototypeProvider today="2030-01-15">
        <TaskWindow taskId="g2" variant="page" />
      </PrototypeProvider>,
    )
    // g2 is due two days before "today".
    expect(screen.getByText("13 Jan")).toBeInTheDocument()
  })

  it("shows a message for a task that doesn't exist", () => {
    render(
      <PrototypeProvider>
        <TaskWindow taskId="nope" variant="page" />
      </PrototypeProvider>,
    )
    expect(screen.getByRole("heading", { name: "Task not found" })).toBeInTheDocument()
  })
})

describe("Modal", () => {
  it("takes focus, closes on Esc and gives focus back to the opener", () => {
    const opener = document.createElement("button")
    document.body.append(opener)
    opener.focus()

    const { unmount } = render(
      <Modal labelledBy="t">
        <h2 id="t">A task</h2>
      </Modal>,
    )
    const dialog = screen.getByRole("dialog", { name: "A task" })
    expect(dialog).toHaveFocus()

    fireEvent.keyDown(dialog, { key: "Escape" })
    expect(back).toHaveBeenCalledTimes(1)

    act(() => unmount())
    expect(opener).toHaveFocus()
    opener.remove()
  })

  it("keeps extra controls inside the dialog and marks <body> while open", () => {
    const { unmount } = render(
      <Modal labelledBy="t" aside={<button type="button">Demo control</button>}>
        <h2 id="t">A task</h2>
      </Modal>,
    )
    const dialog = screen.getByRole("dialog", { name: "A task" })
    expect(within(dialog).getByRole("button", { name: "Demo control" })).toBeInTheDocument()
    expect(document.body).toHaveAttribute("data-modal-open")
    act(() => unmount())
    expect(document.body).not.toHaveAttribute("data-modal-open")
  })

  it("closes on Esc when focus is outside the dialog (e.g. in the Prototype controls)", () => {
    const outside = document.createElement("button")
    document.body.append(outside)
    render(
      <Modal labelledBy="t">
        <h2 id="t">A task</h2>
      </Modal>,
    )
    outside.focus()
    fireEvent.keyDown(outside, { key: "Escape" })
    expect(back).toHaveBeenCalledTimes(1)
    outside.remove()
  })
})
