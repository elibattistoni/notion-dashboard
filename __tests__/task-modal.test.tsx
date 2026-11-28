import { screen } from "@testing-library/react"
import { TaskWindow } from "@/components/dashboard/TaskWindow"
import { navigation, renderWithData } from "@/test/render-with-data"

// Expose next/link's `replace` prop so the test can see how each link navigates.
jest.mock("next/link", () => ({
  __esModule: true,
  default: ({
    href,
    replace,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- kept off the <a> (not a DOM attribute)
    scroll: _scroll,
    children,
    ...rest
  }: {
    href: string
    replace?: boolean
    scroll?: boolean
    children: React.ReactNode
  }) => (
    <a href={href} data-replace={replace ? "true" : "false"} {...rest}>
      {children}
    </a>
  ),
}))
jest.mock("next/navigation", () => jest.requireActual("@/test/render-with-data").navigationMock())

beforeEach(() => navigation.reset())

describe("links in the task window", () => {
  it("open a task in the same window and replace the history entry, so closing returns to the opener", async () => {
    navigation.pathname = "/project"
    navigation.search = "id=garden&task=g1"
    renderWithData(<TaskWindow taskId="g1" />)
    const link = await screen.findByRole("link", { name: /Month grid component/ })
    expect(link).toHaveAttribute("href", "/project?id=garden&task=g1a")
    expect(link).toHaveAttribute("data-replace", "true")
  })

  it("link the project to its page, which closes the modal", async () => {
    navigation.search = "task=g1"
    renderWithData(<TaskWindow taskId="g1" />)
    expect(await screen.findByRole("link", { name: "Garden Planner" })).toHaveAttribute("href", "/project?id=garden")
  })
})
