import { act, fireEvent, screen, within } from "@testing-library/react"
import { useEffect, useState } from "react"
import { AppShell } from "@/components/dashboard/Shell"
import { TABS_STORAGE_KEY } from "@/lib/tabs"
import { navigation, renderWithData } from "@/test/render-with-data"

jest.mock("next/navigation", () => jest.requireActual("@/test/render-with-data").navigationMock())

const GARDEN = "/project?id=garden"
const RECIPES = "/project?id=recipes"
const platform = jest.spyOn(navigator, "platform", "get")

beforeAll(() => {
  // jsdom has no matchMedia (the theme toggle in the sidebar reads it).
  window.matchMedia = jest
    .fn()
    .mockReturnValue({ matches: false, addEventListener: jest.fn(), removeEventListener: jest.fn() })
})

/** Renders the shell again after the fake router moved (the real one re-renders its users). */
const moved = new Set<() => void>()

/** Moves the fake router to `href`, as a navigation would. */
function setLocation(href: string) {
  const url = new URL(href, "http://localhost")
  navigation.pathname = url.pathname
  navigation.search = url.search.slice(1)
  moved.forEach(rerender => rerender())
}

function Harness() {
  const [, setN] = useState(0)
  useEffect(() => {
    const rerender = () => setN(n => n + 1)
    moved.add(rerender)
    return () => void moved.delete(rerender)
  }, [])
  return <AppShell>page</AppShell>
}

beforeEach(() => {
  navigation.reset()
  localStorage.clear()
  platform.mockReturnValue("MacIntel")
  navigation.push.mockImplementation(setLocation)
  navigation.replace.mockImplementation(setLocation)
})

const tabBar = () => within(screen.getByRole("navigation", { name: "Open tabs" }))
const tabNames = () =>
  tabBar()
    .getAllByRole("link")
    .map(l => l.textContent)
const activeTabName = () => tabBar().getByRole("link", { current: "page" }).textContent
const sidebarLink = (name: string) =>
  within(screen.getByRole("navigation", { name: "Projects" })).getByRole("link", { name: new RegExp(name) })

async function renderAt(href: string) {
  const url = new URL(href, "http://localhost")
  navigation.pathname = url.pathname
  navigation.search = url.search.slice(1)
  renderWithData(<Harness />)
  await within(screen.getByRole("navigation", { name: "Projects" })).findByRole("link", { name: /Recipe Box/ })
}

describe("tabs", () => {
  it("starts with one tab on the page the window opened on", async () => {
    await renderAt(GARDEN)
    expect(tabNames()).toEqual(["Garden Planner"])
    expect(tabBar().getByRole("button", { name: "Close Garden Planner" })).toBeInTheDocument()
  })

  it("has nothing to close when the only tab is on the Dashboard", async () => {
    await renderAt("/")
    expect(tabNames()).toEqual(["Dashboard"])
    expect(tabBar().queryByRole("button")).not.toBeInTheDocument()
  })

  it("opens a project in a new tab with ⌘-click, Shift-click or a middle-click", async () => {
    await renderAt("/")
    fireEvent.click(sidebarLink("Garden Planner"), { metaKey: true })
    expect(navigation.push).toHaveBeenLastCalledWith(GARDEN)
    expect(tabNames()).toEqual(["Dashboard", "Garden Planner"])
    expect(activeTabName()).toBe("Garden Planner")

    fireEvent.click(sidebarLink("Recipe Box"), { shiftKey: true })
    fireEvent(sidebarLink("Bakery website"), new MouseEvent("auxclick", { bubbles: true, button: 1 }))
    expect(tabNames()).toEqual(["Dashboard", "Garden Planner", "Recipe Box", "Bakery website"])
  })

  it("follows a plain click in the active tab", async () => {
    await renderAt(GARDEN)
    // A plain click: next/link moves the router.
    act(() => setLocation(RECIPES))
    expect(tabNames()).toEqual(["Recipe Box"])
  })

  it("names the project view after the project", async () => {
    await renderAt("/project/graph?id=garden")
    expect(tabNames()).toEqual(["Garden Planner · Graph"])
  })

  it("switches tabs with a click and with the shortcuts, and closes them with ⌘W", async () => {
    await renderAt("/")
    fireEvent.click(sidebarLink("Garden Planner"), { metaKey: true })
    fireEvent.click(sidebarLink("Recipe Box"), { metaKey: true })

    fireEvent.click(tabBar().getByRole("link", { name: "Dashboard" }))
    expect(navigation.push).toHaveBeenLastCalledWith("/")
    expect(activeTabName()).toBe("Dashboard")

    fireEvent.keyDown(window, { key: "2", code: "Digit2", metaKey: true })
    expect(activeTabName()).toBe("Garden Planner")
    fireEvent.keyDown(window, { key: "9", code: "Digit9", metaKey: true })
    expect(activeTabName()).toBe("Recipe Box")
    fireEvent.keyDown(window, { key: "Tab", code: "Tab", ctrlKey: true })
    expect(activeTabName()).toBe("Dashboard")
    fireEvent.keyDown(window, { key: "{", code: "BracketLeft", metaKey: true, shiftKey: true })
    expect(activeTabName()).toBe("Recipe Box")

    fireEvent.keyDown(window, { key: "w", code: "KeyW", metaKey: true })
    expect(tabNames()).toEqual(["Dashboard", "Garden Planner"])
    expect(activeTabName()).toBe("Garden Planner")
    expect(navigation.push).toHaveBeenLastCalledWith(GARDEN)

    // Held down, ⌘W doesn't repeat.
    fireEvent.keyDown(window, { key: "w", code: "KeyW", metaKey: true, repeat: true })
    expect(tabNames()).toEqual(["Dashboard", "Garden Planner"])

    fireEvent.click(tabBar().getByRole("button", { name: "Close Dashboard" }))
    expect(tabNames()).toEqual(["Garden Planner"])
    // The last tab goes back to the Dashboard.
    fireEvent.keyDown(window, { key: "w", code: "KeyW", metaKey: true })
    expect(tabNames()).toEqual(["Dashboard"])
    expect(navigation.push).toHaveBeenLastCalledWith("/")
  })

  it("switches back to the tab Back lands on", async () => {
    await renderAt(GARDEN)
    fireEvent.click(sidebarLink("Recipe Box"), { metaKey: true })
    expect(activeTabName()).toBe("Recipe Box")

    // Back: the router renders the new page while the browser's Navigation API reports a traversal.
    Object.defineProperty(window, "navigation", {
      configurable: true,
      value: { transition: { navigationType: "traverse" } },
    })
    act(() => setLocation(GARDEN))
    delete (window as { navigation?: unknown }).navigation
    expect(tabNames()).toEqual(["Garden Planner", "Recipe Box"])
    expect(activeTabName()).toBe("Garden Planner")

    // The same move by a link moves the active tab instead.
    act(() => setLocation(RECIPES))
    act(() => setLocation(GARDEN))
    expect(tabNames()).toEqual(["Garden Planner", "Recipe Box"])
    fireEvent.click(tabBar().getByRole("link", { name: "Recipe Box" }))
    act(() => setLocation(GARDEN))
    expect(tabNames()).toEqual(["Garden Planner", "Garden Planner"])
  })

  it("keeps the open tabs, and reopens the last active one on the Dashboard", async () => {
    localStorage.setItem(
      TABS_STORAGE_KEY,
      JSON.stringify({ tabs: [GARDEN, RECIPES, "javascript:alert(1)"], active: 1 }),
    )
    await renderAt("/")
    expect(navigation.replace).toHaveBeenCalledWith(RECIPES)
    expect(tabNames()).toEqual(["Garden Planner", "Recipe Box"])
    expect(activeTabName()).toBe("Recipe Box")

    fireEvent.click(sidebarLink("Bakery website"), { metaKey: true })
    expect(JSON.parse(localStorage.getItem(TABS_STORAGE_KEY)!)).toEqual({
      tabs: [GARDEN, RECIPES, "/project?id=bakery"],
      active: 2,
    })
  })
})

describe("the sidebar's right-click menu", () => {
  it("opens at the project, moves with the arrow keys and hands focus back on Esc", async () => {
    await renderAt("/")
    const link = sidebarLink("Recipe Box")
    link.focus()
    fireEvent.contextMenu(link)
    const menu = screen.getByRole("menu", { name: "Recipe Box" })
    const [open, copy] = within(menu).getAllByRole("menuitem")
    expect(open).toHaveTextContent("Open in new tab")
    expect(open).toHaveFocus()
    fireEvent.keyDown(menu, { key: "ArrowDown" })
    expect(copy).toHaveFocus()
    fireEvent.keyDown(menu, { key: "ArrowDown" })
    expect(open).toHaveFocus()

    fireEvent.keyDown(menu, { key: "Escape" })
    expect(screen.queryByRole("menu")).not.toBeInTheDocument()
    expect(link).toHaveFocus()
  })

  it("opens the project in a new tab", async () => {
    await renderAt(GARDEN)
    fireEvent.contextMenu(sidebarLink("Recipe Box"))
    fireEvent.click(screen.getByRole("menuitem", { name: "Open in new tab" }))
    expect(screen.queryByRole("menu")).not.toBeInTheDocument()
    expect(tabNames()).toEqual(["Garden Planner", "Recipe Box"])
  })

  it("copies the project's link (in the demo, the demo's own link)", async () => {
    const writeText = jest.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } })
    await renderAt("/")
    fireEvent.contextMenu(sidebarLink("Recipe Box"))
    fireEvent.click(screen.getByRole("menuitem", { name: "Copy link" }))
    expect(await screen.findByRole("menuitem", { name: "Link copied" })).toBeInTheDocument()
    expect(writeText).toHaveBeenCalledWith("http://localhost/project/?id=recipes")
  })

  it("closes on a click elsewhere, without taking focus back", async () => {
    await renderAt("/")
    fireEvent.contextMenu(sidebarLink("Recipe Box"))
    const other = sidebarLink("Garden Planner")
    fireEvent.pointerDown(other)
    expect(screen.queryByRole("menu")).not.toBeInTheDocument()
  })
})
