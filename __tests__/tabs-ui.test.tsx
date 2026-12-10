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

/** Moves the fake router to `href`: its users render the page. */
function setLocation(href: string) {
  const url = new URL(href, "http://localhost")
  navigation.pathname = url.pathname
  navigation.search = url.search.slice(1)
  moved.forEach(rerender => rerender())
}

/**
 * The window's history as the browser and Next.js keep it: each entry's page and history.state. The
 * router writes a new entry with a fresh state before the page renders, and Back or Forward brings an
 * entry's state back before the popstate event, the page following when the router has rendered it.
 */
const fakeHistory = {
  entries: [] as { href: string; state: unknown }[],
  at: 0,
  start(href: string) {
    window.history.replaceState({ __NA: true }, "", href)
    this.entries = [{ href, state: null }]
    this.at = 0
  },
  push(href: string) {
    this.entries[this.at].state = window.history.state
    this.entries.splice(this.at + 1, Infinity, { href, state: null })
    this.at++
    window.history.replaceState({ __NA: true }, "", href)
    setLocation(href)
  },
  replace(href: string) {
    this.entries[this.at] = { href, state: null }
    window.history.replaceState({ __NA: true }, "", href)
    setLocation(href)
  },
  /** Back (-1) or Forward (1); `render: false` leaves the page to a later setLocation. */
  go(delta: number, { render = true } = {}) {
    this.entries[this.at].state = window.history.state
    this.at += delta
    const { href, state } = this.entries[this.at]
    window.history.replaceState(state, "", href)
    window.dispatchEvent(new PopStateEvent("popstate", { state }))
    if (render) setLocation(href)
  },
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
  navigation.push.mockImplementation(href => fakeHistory.push(href))
  navigation.replace.mockImplementation(href => fakeHistory.replace(href))
})

const tabBar = () => within(screen.getByRole("navigation", { name: "Open tabs" }))
const tabNames = () =>
  tabBar()
    .getAllByRole("link")
    .map(l => l.textContent)
const activeTabName = () => tabBar().getByRole("link", { current: "page" }).textContent
const sidebarLink = (name: string) =>
  within(screen.getByRole("navigation", { name: "Projects" })).getByRole("link", { name: new RegExp(name) })

const savedHrefs = () => JSON.parse(localStorage.getItem(TABS_STORAGE_KEY)!).tabs.map((t: { href: string }) => t.href)

async function renderAt(href: string) {
  const url = new URL(href, "http://localhost")
  navigation.pathname = url.pathname
  navigation.search = url.search.slice(1)
  fakeHistory.start(href)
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
    act(() => fakeHistory.push(RECIPES))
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

  it("switches back to the tab Back lands on, and forward again", async () => {
    await renderAt(GARDEN)
    fireEvent.click(sidebarLink("Recipe Box"), { metaKey: true })
    expect(activeTabName()).toBe("Recipe Box")

    act(() => fakeHistory.go(-1))
    expect(tabNames()).toEqual(["Garden Planner", "Recipe Box"])
    expect(activeTabName()).toBe("Garden Planner")
    act(() => fakeHistory.go(1))
    expect(activeTabName()).toBe("Recipe Box")

    // The same move by a link moves the active tab instead.
    act(() => fakeHistory.push(GARDEN))
    expect(tabNames()).toEqual(["Garden Planner", "Garden Planner"])
  })

  it("switches tabs on Back also when the router shows the page after the popstate event", async () => {
    await renderAt(GARDEN)
    fireEvent.click(sidebarLink("Recipe Box"), { metaKey: true })

    // The page needs loading: the router renders it later, outside the event.
    act(() => fakeHistory.go(-1, { render: false }))
    expect(activeTabName()).toBe("Recipe Box")
    act(() => setLocation(GARDEN))
    expect(tabNames()).toEqual(["Garden Planner", "Recipe Box"])
    expect(activeTabName()).toBe("Garden Planner")
    expect(savedHrefs()).toEqual([GARDEN, RECIPES])
  })

  it("tells apart two tabs on the same project on Back", async () => {
    await renderAt(GARDEN)
    act(() => fakeHistory.push(`${GARDEN}&task=t`)) // a task opened in the first tab
    fireEvent.click(sidebarLink("Garden Planner"), { metaKey: true })
    expect(savedHrefs()).toEqual([`${GARDEN}&task=t`, GARDEN])

    act(() => fakeHistory.go(-1))
    expect(savedHrefs()).toEqual([`${GARDEN}&task=t`, GARDEN])
    expect(JSON.parse(localStorage.getItem(TABS_STORAGE_KEY)!).active).toBe(0)
    // Back inside the first tab closes its task.
    act(() => fakeHistory.go(-1))
    expect(savedHrefs()).toEqual([GARDEN, GARDEN])
  })

  it("switches tabs on Back between two entries of the same page", async () => {
    await renderAt(GARDEN)
    fireEvent.click(sidebarLink("Recipe Box"), { metaKey: true })
    act(() => fakeHistory.push(GARDEN)) // a link in the second tab
    expect(JSON.parse(localStorage.getItem(TABS_STORAGE_KEY)!).active).toBe(1)

    // The page stays the same, so only the entry tells which tab it was.
    act(() => fakeHistory.go(-2))
    expect(JSON.parse(localStorage.getItem(TABS_STORAGE_KEY)!).active).toBe(0)
  })

  it("moves focus to the tab shown when the focused close button goes", async () => {
    await renderAt(GARDEN)
    fireEvent.click(sidebarLink("Recipe Box"), { metaKey: true })
    const close = tabBar().getByRole("button", { name: "Close Recipe Box" })
    close.focus()
    fireEvent.click(close)
    expect(tabBar().getByRole("link", { name: "Garden Planner" })).toHaveFocus()

    // The last tab goes back to the Dashboard and loses its button.
    tabBar().getByRole("button", { name: "Close Garden Planner" }).focus()
    fireEvent.click(tabBar().getByRole("button", { name: "Close Garden Planner" }))
    expect(tabBar().getByRole("link", { name: "Dashboard" })).toHaveFocus()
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
    expect(savedHrefs()).toEqual([GARDEN, RECIPES, "/project?id=bakery"])
    expect(JSON.parse(localStorage.getItem(TABS_STORAGE_KEY)!).active).toBe(2)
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

  it("closes before a page shortcut, which then runs", async () => {
    await renderAt(GARDEN)
    fireEvent.click(sidebarLink("Recipe Box"), { metaKey: true })
    const link = sidebarLink("Bakery website")
    link.focus()
    fireEvent.contextMenu(link)
    const [open] = within(screen.getByRole("menu")).getAllByRole("menuitem")
    fireEvent.keyDown(open, { key: "1", code: "Digit1", metaKey: true })
    expect(screen.queryByRole("menu")).not.toBeInTheDocument()
    expect(activeTabName()).toBe("Garden Planner")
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
