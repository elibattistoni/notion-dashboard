import {
  activeTab,
  appHref,
  closeTab,
  createTabsStore,
  followLocation,
  MAX_TABS,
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

/** Saved tabs on these pages, with ids t0, t1… */
const savedOn = (pages: string[], active = 0) => ({ tabs: pages.map((href, i) => ({ id: `t${i}`, href })), active })

/** Tabs on these pages (ids t0, t1…), the `at`th active. */
function tabsOn(pages: string[], at = 0): TabsState {
  return restore(savedOn(pages, at), pages[at]).state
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
  const hrefsOf = (value: string) => parseSaved(value)?.tabs.map(t => t.href)

  it("reads the saved tabs and drops the ones that aren't pages of the app", () => {
    const saved = JSON.stringify({
      tabs: [
        { id: "a", href: A },
        { id: "x", href: "javascript:alert(1)" },
        { id: "b", href: B },
      ],
      active: 2,
    })
    expect(parseSaved(saved)).toEqual({
      tabs: [
        { id: "a", href: A },
        { id: "b", href: B },
      ],
      active: 1,
    })
  })

  it("gives new ids to tabs saved without one, or with a broken or repeated one", () => {
    const saved = parseSaved(
      JSON.stringify({ tabs: [A, { id: "<b>", href: B }, { id: "c", href: C }, { id: "c", href: A }] }),
    )
    expect(saved?.tabs.map(t => t.href)).toEqual([A, B, C, A])
    const ids = saved!.tabs.map(t => t.id)
    expect(new Set(ids).size).toBe(4)
    expect(ids[2]).toBe("c")
    expect(ids[1]).not.toBe("<b>")
  })

  it("never repeats an id, also when a saved one looks like the next new id", () => {
    // Loaded at 2,000 ms, the module's first new id is tab-1jk-1.
    const now = jest.spyOn(Date, "now").mockReturnValue(2000)
    jest.isolateModules(() => {
      const tabs: typeof import("@/lib/tabs") = jest.requireActual("@/lib/tabs")
      const saved = tabs.parseSaved(
        JSON.stringify({
          tabs: [
            { id: "<bad>", href: A },
            { id: "tab-1jk-1", href: B },
            { id: "tab-1jk-1", href: C },
          ],
        }),
      )!
      const ids = saved.tabs.map(t => t.id)
      expect(ids[1]).toBe("tab-1jk-1")
      expect(new Set(ids).size).toBe(3)
      const state = tabs.restore(saved, B).state
      const opened = tabs.openTab(state, A)
      expect(new Set(opened.tabs.map(t => t.id)).size).toBe(4)
    })
    now.mockRestore()
  })

  it("is null when nothing usable is saved", () => {
    expect(parseSaved(null)).toBeNull()
    expect(parseSaved("not json")).toBeNull()
    expect(parseSaved(JSON.stringify({ tabs: ["https://example.com"] }))).toBeNull()
    expect(parseSaved(JSON.stringify([A]))).toBeNull()
  })

  it("falls back to the first tab when the active one is gone", () => {
    expect(parseSaved(JSON.stringify({ tabs: [A, B], active: 7 }))?.active).toBe(0)
    expect(hrefsOf(JSON.stringify({ tabs: [A, B], active: 7 }))).toEqual([A, B])
  })
})

describe("restore", () => {
  const saved = savedOn(["/", A, B], 2)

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

  it("keeps the tab a reload's history entry belongs to, also on the Dashboard or a shared page", () => {
    const twice = savedOn([A, "/", A], 0)
    expect(restore(twice, A, "t2").state.activeId).toBe("t2")
    const home = restore(twice, "/", "t1")
    expect(home.state.activeId).toBe("t1")
    expect(home.navigateTo).toBeNull()
  })

  it("opens a page from outside in the last active tab when the most tabs are open", () => {
    const pages = Array.from({ length: MAX_TABS }, (_, i) => `/project?id=p${i}`)
    const { state } = restore(savedOn(pages, 3), C)
    expect(state.tabs).toHaveLength(MAX_TABS)
    expect(state.activeId).toBe("t3")
    expect(active(state)).toBe(C)
  })
})

describe("followLocation", () => {
  it("moves the active tab when a link is followed (a new history entry)", () => {
    const state = followLocation(tabsOn([A, B]), C)
    expect(hrefs(state)).toEqual([C, B])
    expect(active(state)).toBe(C)
  })

  it("switches to the tab whose history entry Back or Forward lands on, at that entry's page", () => {
    const state = followLocation(tabsOn([`${A}&task=t`, B], 1), A, "t0")
    expect(hrefs(state)).toEqual([A, B])
    expect(state.activeId).toBe("t0")
  })

  it("tells two tabs on the same project apart", () => {
    // t0 has a task open, t1 shows the list; Back from t1 lands on t0's entry.
    const state = followLocation(tabsOn([`${A}&task=t`, A], 1), `${A}&task=t`, "t0")
    expect(hrefs(state)).toEqual([`${A}&task=t`, A])
    expect(state.activeId).toBe("t0")
  })

  it("stays in the tab when Back moves through its own entries, even if another tab shows that page", () => {
    const state = followLocation(tabsOn([`${A}&task=t`, A]), A, "t0")
    expect(hrefs(state)).toEqual([A, A])
    expect(state.activeId).toBe("t0")
  })

  it("moves the active tab when the entry's tab was closed", () => {
    const state = followLocation(tabsOn([A, B]), C, "gone")
    expect(hrefs(state)).toEqual([C, B])
  })

  it("changes nothing when the active tab already shows the page", () => {
    const before = tabsOn([A, B])
    expect(followLocation(before, A)).toBe(before)
    expect(followLocation(before, A, "t0")).toBe(before)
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

  it("opens no more than the most tabs", () => {
    const full = tabsOn(Array.from({ length: MAX_TABS }, (_, i) => `/project?id=p${i}`))
    expect(openTab(full, C)).toBe(full)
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

  const saved = () => JSON.parse(localStorage.getItem(TABS_STORAGE_KEY)!)

  it("restores once, then follows the window and saves every change, with the tabs' ids", () => {
    localStorage.setItem(TABS_STORAGE_KEY, JSON.stringify(savedOn([A, B], 1)))
    const store = createTabsStore("/")
    expect(hrefs(store.get())).toEqual(["/"])

    expect(store.sync("/")).toBe(B)
    expect(hrefs(store.get())).toEqual([A, B])

    expect(store.sync(B)).toBeNull()
    expect(store.apply(s => openTab(s, C))).toBe(C)
    const { tabs, active } = saved()
    expect(tabs.slice(0, 2)).toEqual([
      { id: "t0", href: A },
      { id: "t1", href: B },
    ])
    expect(tabs[2]).toEqual({ id: store.get().activeId, href: C })
    expect(active).toBe(2)
  })

  it("keeps the restored tab while the window still shows the page it started on", () => {
    // React runs effects twice in development: the second sync of the start page comes before the
    // page restoring asked for.
    localStorage.setItem(TABS_STORAGE_KEY, JSON.stringify(savedOn([A, B], 1)))
    const store = createTabsStore("/")
    expect(store.sync("/")).toBe(B)
    expect(store.sync("/")).toBeNull()
    expect(hrefs(store.get())).toEqual([A, B])
    expect(saved().tabs.map((t: { href: string }) => t.href)).toEqual([A, B])

    // Once the window shows it, the start page is just a page again.
    store.sync(B)
    store.sync("/")
    expect(hrefs(store.get())).toEqual([A, "/"])
  })

  it("tells nothing to show when a change keeps the page", () => {
    const store = createTabsStore(A)
    store.sync(A)
    expect(store.apply(s => openTab(s, A))).toBeNull()
    expect(store.get().tabs).toHaveLength(2)
  })

  it("works without storage", () => {
    const store = createTabsStore(A, () => {
      throw new Error("blocked")
    })
    expect(store.sync(A)).toBeNull()
    expect(store.apply(s => openTab(s, B))).toBe(B)
  })
})
