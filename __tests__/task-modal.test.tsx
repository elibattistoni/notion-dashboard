import { fireEvent, render, screen } from "@testing-library/react"
import { Modal } from "@/components/dashboard/Modal"
import { TaskLink } from "@/components/dashboard/TaskLink"
import { TaskWindow } from "@/components/dashboard/TaskWindow"
import { navigation, renderWithData } from "@/test/render-with-data"

// Expose next/link's `replace` prop so the test can see how each link navigates, and call onNavigate
// the way next/link does: on a plain click only, not on a Cmd-click (which opens a new tab).
jest.mock("next/link", () => ({
  __esModule: true,
  default: ({
    href,
    replace,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- kept off the <a> (not a DOM attribute)
    scroll: _scroll,
    onNavigate,
    children,
    ...rest
  }: {
    href: string
    replace?: boolean
    scroll?: boolean
    onNavigate?: () => void
    children: React.ReactNode
  }) => (
    <a
      href={href}
      data-replace={replace ? "true" : "false"}
      onClick={e => {
        e.preventDefault()
        if (!e.metaKey) onNavigate?.()
      }}
      {...rest}
    >
      {children}
    </a>
  ),
}))
jest.mock("next/navigation", () => jest.requireActual("@/test/render-with-data").navigationMock())

beforeEach(() => navigation.reset())

describe("links in the task window", () => {
  it("open a task on top with a new history entry, so closing it shows the task that opened it", async () => {
    navigation.pathname = "/project"
    navigation.search = "id=garden&task=g1"
    renderWithData(<TaskWindow taskId="g1" />)
    const link = await screen.findByRole("link", { name: /Month grid component/ })
    expect(link).toHaveAttribute("href", "/project?id=garden&task=g1a")
    expect(link).toHaveAttribute("data-replace", "false")
  })

  it("link the project to its page, which closes the modal", async () => {
    navigation.search = "task=g1"
    renderWithData(<TaskWindow taskId="g1" />)
    expect(await screen.findByRole("link", { name: "Garden Planner" })).toHaveAttribute("href", "/project?id=garden")
  })
})

describe("closing in a browser without the Navigation API (e.g. Safari before 26.2)", () => {
  const open = () =>
    render(
      <>
        <TaskLink taskId="t">Open</TaskLink>
        <Modal labelledBy="t">
          <h2 id="t">A task</h2>
        </Modal>
      </>,
    )

  it("goes back after a task link in this tab opened the modal", () => {
    navigation.search = "task=t"
    open()
    fireEvent.click(screen.getByRole("link", { name: "Open" }))
    fireEvent.keyDown(document.body, { key: "Escape" })
    expect(navigation.back).toHaveBeenCalledTimes(1)
    expect(navigation.replace).not.toHaveBeenCalled()
  })

  it("goes back once per task link, then replaces (two tasks stacked, closed one at a time)", () => {
    navigation.search = "task=t"
    open()
    fireEvent.click(screen.getByRole("link", { name: "Open" }))
    fireEvent.click(screen.getByRole("link", { name: "Open" }))
    fireEvent.keyDown(document.body, { key: "Escape" })
    fireEvent.keyDown(document.body, { key: "Escape" })
    expect(navigation.back).toHaveBeenCalledTimes(2)
    fireEvent.keyDown(document.body, { key: "Escape" })
    expect(navigation.replace).toHaveBeenCalledTimes(1)
  })

  it("replaces after a shared link or a reload (no link was clicked)", () => {
    navigation.search = "task=t"
    open()
    fireEvent.keyDown(document.body, { key: "Escape" })
    expect(navigation.replace).toHaveBeenCalledWith("/", { scroll: false })
    expect(navigation.back).not.toHaveBeenCalled()
  })

  it("ignores a Cmd-click, which opened the task in a new tab", () => {
    navigation.search = "task=t"
    open()
    fireEvent.click(screen.getByRole("link", { name: "Open" }), { metaKey: true })
    fireEvent.keyDown(document.body, { key: "Escape" })
    expect(navigation.replace).toHaveBeenCalledTimes(1)
    expect(navigation.back).not.toHaveBeenCalled()
  })
})
