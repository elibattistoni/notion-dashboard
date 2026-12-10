import {
  activeTab,
  appHref,
  closeTab,
  createTabsStore,
  followLocation,
  openTab,
  parseSaved,
  restore,
  stepTab,
  tabNumber,
  TABS_STORAGE_KEY,
  type TabsState,
} from "@/lib/tabs"

const A = "/project?id=a"
const B = "/project?id=b"
const C = "/project/graph?id=c"

const hrefs = (s: TabsState) => s.tabs.map(t => t.href)
const active = (s: TabsState) => activeTab(s).href

/** Tabs on these pages, the `at`th active. */
function tabsOn(pages: string[], at = 0): TabsState {
  return restore({ hrefs: pages, active: at }, pages[at]).state
}

describe("appHref", () => {
  it("keeps the app's pages, in one spelling", () => {
    expect(appHref("/")).toBe("/")
    expect(appHref("/project/?id=a")).toBe(A)
    expect(appHref("/project/docs?doc=d&id=a&utm=x")).toBe("/project/docs?id=a&doc=d")
    expect(appHref("/project?id=a&task=t")).toBe("/project?id=a&task=t")
  })

  it("refuses anything that isn't a page of the app", () => {
    for (const bad of [
      "javascript:alert(1)",
      "https://example.com/",
      "//example.com/project",
      "/\\example.com",
      "/api/workspace",
      "/settings",
      "project?id=a",
      42,
      null,
    ]) {
      expect(appHref(bad)).toBeNull()
    }
  })
})

describe("parseSaved", () => {
  it("reads the saved tabs and drops the ones that aren't pages of the app", () => {
    const saved = JSON.stringify({ tabs: [A, "javascript:alert(1)", B], active: 2 })
    expect(parseSaved(saved)).toEqual({ hrefs: [A, B], active: 1 })
  })

  it("is null when nothing usable is saved", () => {
    expect(parseSaved(null)).toBeNull()
    expect(parseSaved("not json")).toBeNull()
    expect(parseSaved(JSON.stringify({ tabs: ["https://example.com"] }))).toBeNull()
    expect(parseSaved(JSON.stringify([A]))).toBeNull()
  })

  it("falls back to the first tab when the active one is gone", () => {
    expect(parseSaved(JSON.stringify({ tabs: [A, B], active: 7 }))).toEqual({ hrefs: [A, B], active: 0 })
  })
})

describe("restore", () => {
  const saved = { hrefs: ["/", A, B], active: 2 }

  it("reopens the last active tab when the window starts on the Dashboard", () => {
    const { state, navigateTo } = restore(saved, "/")
    expect(hrefs(state)).toEqual(["/", A, B])
    expect(active(state)).toBe(B)
    expect(navigateTo).toBe(B)
  })

  it("keeps the tab a reload shows", () => {
    const { state, navigateTo } = restore(saved, A)
    expect(active(state)).toBe(A)
    expect(navigateTo).toBeNull()
  })

  it("opens a page from outside in a new tab", () => {
    const { state, navigateTo } = restore(saved, C)
    expect(hrefs(state)).toEqual(["/", A, B, C])
    expect(active(state)).toBe(C)
    expect(navigateTo).toBeNull()
  })

  it("starts with one tab when nothing is saved", () => {
    const { state, navigateTo } = restore(null, A)
    expect(hrefs(state)).toEqual([A])
    expect(navigateTo).toBeNull()
  })
})

describe("followLocation", () => {
  it("moves the active tab when a link is followed", () => {
    const state = followLocation(tabsOn([A, B]), C, false)
    expect(hrefs(state)).toEqual([C, B])
    expect(active(state)).toBe(C)
  })

  it("switches back to the tab Back or Forward lands on", () => {
    const state = followLocation(tabsOn([A, B], 1), A, true)
    expect(hrefs(state)).toEqual([A, B])
    expect(active(state)).toBe(A)
  })

  it("stays in the tab when Back only closes its task window, even if another tab shows that page", () => {
    const state = followLocation(tabsOn([`${A}&task=t`, A]), A, true)
    expect(hrefs(state)).toEqual([A, A])
    expect(state.activeId).toBe(state.tabs[0].id)
  })

  it("changes nothing when the active tab already shows the page", () => {
    const before = tabsOn([A, B])
    expect(followLocation(before, A, false)).toBe(before)
  })
})

describe("tab changes", () => {
  it("opens a tab after the others and shows it", () => {
    const state = openTab(tabsOn([A, B]), C)
    expect(hrefs(state)).toEqual([A, B, C])
    expect(active(state)).toBe(C)
  })

  it("steps to the next and previous tab, wrapping around", () => {
    const start = tabsOn([A, B, C], 2)
    expect(active(stepTab(start, 1))).toBe(A)
    expect(active(stepTab(start, -1))).toBe(B)
  })

  it("goes to a tab by number, and to the last one", () => {
    const start = tabsOn([A, B, C])
    expect(active(tabNumber(start, 2))).toBe(B)
    expect(active(tabNumber(start, Infinity))).toBe(C)
    expect(tabNumber(start, 5)).toBe(start)
  })

  it("closing the active tab shows the one on its right, or on its left at the end", () => {
    const middle = tabsOn([A, B, C], 1)
    expect(active(closeTab(middle, middle.activeId))).toBe(C)
    const last = tabsOn([A, B, C], 2)
    expect(active(closeTab(last, last.activeId))).toBe(B)
  })

  it("closing another tab keeps the active one", () => {
    const start = tabsOn([A, B, C], 0)
    const state = closeTab(start, start.tabs[2].id)
    expect(hrefs(state)).toEqual([A, B])
    expect(active(state)).toBe(A)
  })

  it("closing the only tab goes back to the Dashboard", () => {
    const start = tabsOn([A])
    const state = closeTab(start, start.activeId)
    expect(hrefs(state)).toEqual(["/"])
    const home = tabsOn(["/"])
    expect(closeTab(home, home.activeId)).toBe(home)
  })
})

describe("createTabsStore", () => {
  beforeEach(() => localStorage.clear())

  it("restores once, then follows the window and saves every change", () => {
    localStorage.setItem(TABS_STORAGE_KEY, JSON.stringify({ tabs: [A, B], active: 1 }))
    const store = createTabsStore("/")
    expect(hrefs(store.get())).toEqual(["/"])

    expect(store.sync("/", false)).toBe(B)
    expect(hrefs(store.get())).toEqual([A, B])

    expect(store.sync(B, false)).toBeNull()
    expect(store.apply(s => openTab(s, C))).toBe(C)
    expect(JSON.parse(localStorage.getItem(TABS_STORAGE_KEY)!)).toEqual({ tabs: [A, B, C], active: 2 })
  })

  it("tells nothing to show when a change keeps the page", () => {
    const store = createTabsStore(A)
    store.sync(A, false)
    expect(store.apply(s => openTab(s, A))).toBeNull()
    expect(store.get().tabs).toHaveLength(2)
  })

  it("works without storage", () => {
    const store = createTabsStore(A, () => {
      throw new Error("blocked")
    })
    expect(store.sync(A, false)).toBeNull()
    expect(store.apply(s => openTab(s, B))).toBe(B)
  })
})
