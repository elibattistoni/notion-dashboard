import { render, screen } from "@testing-library/react"
import { PrototypeProvider, nextSimulatedStatus } from "@/components/prototype/PrototypeProvider"
import { TaskWindow } from "@/components/prototype/TaskWindow"

// Expose next/link's `replace` prop so the test can see how each link navigates.
jest.mock("next/link", () => ({
  __esModule: true,
  default: ({ href, replace, children, ...rest }: { href: string; replace?: boolean; children: React.ReactNode }) => (
    <a href={href} data-replace={replace ? "true" : "false"} {...rest}>
      {children}
    </a>
  ),
}))
jest.mock("next/navigation", () => ({ useRouter: () => ({ back: jest.fn() }), usePathname: () => "/prototype" }))

describe("task links in the task window", () => {
  it("replace the history entry inside the modal, so closing returns to the page that opened it", () => {
    render(
      <PrototypeProvider>
        <TaskWindow taskId="g1" variant="modal" />
      </PrototypeProvider>,
    )
    expect(screen.getByRole("link", { name: /Month grid component/ })).toHaveAttribute("data-replace", "true")
  })

  it("add a history entry on the full page", () => {
    render(
      <PrototypeProvider>
        <TaskWindow taskId="g1" variant="page" />
      </PrototypeProvider>,
    )
    expect(screen.getByRole("link", { name: /Month grid component/ })).toHaveAttribute("data-replace", "false")
  })
})

describe("simulated agent edit", () => {
  it("moves todo → in progress → done → merged, then stops (no fake reopen)", () => {
    expect(nextSimulatedStatus("todo")).toBe("in progress")
    expect(nextSimulatedStatus("in progress")).toBe("done")
    expect(nextSimulatedStatus("done")).toBe("merged")
    expect(nextSimulatedStatus("merged")).toBeNull()
    expect(nextSimulatedStatus("released")).toBeNull()
    expect(nextSimulatedStatus("retired")).toBeNull()
  })
})
