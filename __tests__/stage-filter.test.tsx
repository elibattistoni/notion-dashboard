import { act, fireEvent, screen, within } from "@testing-library/react"
import { hydrateRoot } from "react-dom/client"
import { renderToString } from "react-dom/server"
import { StageFilter } from "@/components/dashboard/StageFilter"
import { ProjectPage } from "@/components/dashboard/ProjectViews"
import { AppShell } from "@/components/dashboard/Shell"
import { filterByStage } from "@/lib/data/stage-filter"
import type { Project, Workspace } from "@/lib/data/types"
import { fixedSource, navigation, renderWithData } from "@/test/render-with-data"

jest.mock("next/navigation", () => jest.requireActual("@/test/render-with-data").navigationMock())

beforeAll(() => {
  window.matchMedia = jest.fn().mockReturnValue({
    matches: false,
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
  })
})

beforeEach(() => {
  navigation.reset()
  localStorage.clear()
})

const project = (id: string, stage: Project["stage"]): Project => ({ id, name: id, area: null, type: null, stage })

describe("filterByStage", () => {
  const projects = [project("a", "active"), project("b", "backlog"), project("c", "paused"), project("d", null)]

  it("lists one stage; a project without a stage counts as active", () => {
    expect(filterByStage(projects, "active").map(p => p.id)).toEqual(["a", "d"])
    expect(filterByStage(projects, "backlog").map(p => p.id)).toEqual(["b"])
    expect(filterByStage(projects, "paused").map(p => p.id)).toEqual(["c"])
  })

  it("lists everything for All", () => {
    expect(filterByStage(projects, "all")).toHaveLength(4)
  })
})

describe("sidebar stage filter", () => {
  const workspace: Workspace = {
    projects: [project("Garden", "active"), project("Attic", "backlog"), project("Shed", "paused")],
    tasks: [],
    docs: [],
  }
  const links = () => screen.queryAllByRole("link").map(l => l.textContent ?? "")
  const has = (name: string) => links().some(t => t.includes(name))

  it("shows the active projects by default and the chosen stage after a click", async () => {
    renderWithData(<AppShell>page</AppShell>, fixedSource(workspace))
    await screen.findByRole("link", { name: /Garden/ })
    expect(has("Attic")).toBe(false)
    expect(has("Shed")).toBe(false)
    expect(screen.getByRole("button", { name: "Active" })).toHaveAttribute("aria-pressed", "true")

    fireEvent.click(screen.getByRole("button", { name: "Backlog" }))
    expect(has("Attic")).toBe(true)
    expect(has("Garden")).toBe(false)

    fireEvent.click(screen.getByRole("button", { name: "All" }))
    expect(["Garden", "Attic", "Shed"].every(has)).toBe(true)
  })

  it("remembers the choice after a reload", async () => {
    const first = renderWithData(<AppShell>page</AppShell>, fixedSource(workspace))
    await screen.findByRole("link", { name: /Garden/ })
    fireEvent.click(screen.getByRole("button", { name: "Paused" }))
    first.unmount()

    renderWithData(<AppShell>page</AppShell>, fixedSource(workspace))
    await screen.findByRole("link", { name: /Shed/ })
    expect(screen.getByRole("button", { name: "Paused" })).toHaveAttribute("aria-pressed", "true")
    expect(has("Garden")).toBe(false)
  })

  it("ignores a stored value that is not a choice", async () => {
    localStorage.setItem("project-stage-filter", "someday")
    renderWithData(<AppShell>page</AppShell>, fixedSource(workspace))
    await screen.findByRole("link", { name: /Garden/ })
    expect(screen.getByRole("button", { name: "Active" })).toHaveAttribute("aria-pressed", "true")
  })

  it("says so when no project has the chosen stage", async () => {
    renderWithData(
      <AppShell>page</AppShell>,
      fixedSource({ projects: [project("Garden", "active")], tasks: [], docs: [] }),
    )
    await screen.findByRole("link", { name: /Garden/ })
    fireEvent.click(screen.getByRole("button", { name: "Paused" }))
    expect(screen.getByText("No paused projects.")).toBeInTheDocument()
  })

  it("says nothing about an empty stage before the data has loaded, or when the load failed", async () => {
    const failing = { ...fixedSource(null), loadWorkspace: () => Promise.reject(new Error("offline")) }
    renderWithData(<AppShell>page</AppShell>, failing)
    expect(await screen.findByRole("alert")).toHaveTextContent("Try again")
    expect(screen.queryByText(/No .*projects/)).not.toBeInTheDocument()
  })

  it("says No projects. (not No all projects.) when All is empty", async () => {
    renderWithData(<AppShell>page</AppShell>, fixedSource({ projects: [], tasks: [], docs: [] }))
    fireEvent.click(await screen.findByRole("button", { name: "All" }))
    expect(screen.getByText("No projects.").closest("[role=status]")).not.toBeNull()
  })

  it("is strict: the open project of another stage is not listed, and is listed and highlighted under its own", async () => {
    navigation.pathname = "/project"
    navigation.search = "?id=Shed"
    renderWithData(
      <AppShell>
        <ProjectPage tab="list" />
      </AppShell>,
      fixedSource(workspace),
    )
    const sidebar = screen.getByRole("navigation", { name: "Projects" })
    const listed = () =>
      within(sidebar)
        .queryAllByRole("link")
        .map(l => l.textContent ?? "")
    const current = () =>
      within(sidebar)
        .queryAllByRole("link")
        .filter(l => l.getAttribute("aria-current") === "page")
    const pageStays = () => expect(screen.getByRole("heading", { level: 1, name: /Shed/ })).toBeInTheDocument()

    await within(sidebar).findByRole("link", { name: /Garden/ })
    pageStays()
    expect(listed().some(t => t.includes("Shed"))).toBe(false)
    expect(current()).toEqual([])

    fireEvent.click(within(sidebar).getByRole("button", { name: "Paused" }))
    expect(within(sidebar).getByRole("link", { name: /Shed/ })).toHaveAttribute("aria-current", "page")
    expect(listed().some(t => t.includes("Garden"))).toBe(false)
    pageStays()

    fireEvent.click(within(sidebar).getByRole("button", { name: "Backlog" }))
    expect(listed().some(t => t.includes("Shed"))).toBe(false)
    pageStays()
    // Switching the filter never navigates away from the open project.
    expect(navigation.push).not.toHaveBeenCalled()
    expect(navigation.replace).not.toHaveBeenCalled()
  })
})

describe("stage filter hydration", () => {
  it("hydrates a saved choice without a mismatch: the server's Active first, the saved one after", async () => {
    const container = document.createElement("div")
    document.body.append(container)
    container.innerHTML = renderToString(<StageFilter />)
    expect(container.querySelector('[aria-pressed="true"]')).toHaveTextContent("Active")

    localStorage.setItem("project-stage-filter", "paused")
    const errors: unknown[] = []
    const consoleError = jest.spyOn(console, "error").mockImplementation(() => {})
    let root!: ReturnType<typeof hydrateRoot>
    await act(async () => {
      root = hydrateRoot(container, <StageFilter />, { onRecoverableError: e => errors.push(e) })
    })
    expect(errors).toEqual([])
    expect(consoleError).not.toHaveBeenCalled()
    expect(container.querySelector('[aria-pressed="true"]')).toHaveTextContent("Paused")

    act(() => root.unmount())
    consoleError.mockRestore()
    container.remove()
  })
})
