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
  // The fallback's count lives in the module. The mocked router's back() fires no popstate, so two
  // popstates start each test as a fresh tab: the first ends a close's pending Back, the second resets.
  beforeEach(() => {
    window.dispatchEvent(new PopStateEvent("popstate"))
    window.dispatchEvent(new PopStateEvent("popstate"))
  })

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

  it("replaces after the browser's own Back, which it can't follow, so Esc never leaves the dashboard", () => {
    navigation.search = "task=t"
    open()
    fireEvent.click(screen.getByRole("link", { name: "Open" })) // a subtask on top
    window.dispatchEvent(new PopStateEvent("popstate")) // the browser's Back
    fireEvent.keyDown(document.body, { key: "Escape" })
    expect(navigation.back).not.toHaveBeenCalled()
    expect(navigation.replace).toHaveBeenCalledTimes(1)
  })

  it("keeps the count across its own Back (the popstate a close causes)", () => {
    navigation.search = "task=t"
    open()
    fireEvent.click(screen.getByRole("link", { name: "Open" }))
    fireEvent.click(screen.getByRole("link", { name: "Open" }))
    fireEvent.keyDown(document.body, { key: "Escape" })
    window.dispatchEvent(new PopStateEvent("popstate")) // caused by that close
    fireEvent.keyDown(document.body, { key: "Escape" })
    expect(navigation.back).toHaveBeenCalledTimes(2)
    expect(navigation.replace).not.toHaveBeenCalled()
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
