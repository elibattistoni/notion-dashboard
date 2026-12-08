import { readFileSync } from "node:fs"
import { join } from "node:path"
import { act, fireEvent, render, screen } from "@testing-library/react"
import { SidebarResizer } from "@/components/dashboard/SidebarResizer"
import { clampSidebarWidth, parseSidebarWidth, SIDEBAR_SCRIPT, SIDEBAR_WIDTH } from "@/lib/sidebar"

const KEY = "sidebar-width"
const cssWidth = () => document.documentElement.style.getPropertyValue("--sidebar-width")
const handle = () => screen.getByRole("separator", { name: "Resize sidebar" })
const runScript = () => new Function(SIDEBAR_SCRIPT)()

// jsdom has no PointerEvent: fireEvent.pointer* would then drop pointerId and clientX. A MouseEvent
// with a pointerId is all the resizer reads.
beforeAll(() => {
  class PointerEventStub extends MouseEvent {
    pointerId: number
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init)
      this.pointerId = init.pointerId ?? 0
    }
  }
  window.PointerEvent ??= PointerEventStub as unknown as typeof PointerEvent
})

beforeEach(() => {
  localStorage.clear()
  document.documentElement.style.removeProperty("--sidebar-width")
})

describe("sidebar width values", () => {
  it("clamps to the limits and rounds to whole pixels", () => {
    expect(clampSidebarWidth(10)).toBe(SIDEBAR_WIDTH.min)
    expect(clampSidebarWidth(9999)).toBe(SIDEBAR_WIDTH.max)
    expect(clampSidebarWidth(250.6)).toBe(251)
  })

  it("reads a stored value: clamped when out of range, null when it isn't a positive number", () => {
    expect(parseSidebarWidth("300")).toBe(300)
    expect(parseSidebarWidth("1000")).toBe(SIDEBAR_WIDTH.max)
    expect(parseSidebarWidth("50")).toBe(SIDEBAR_WIDTH.min)
    for (const junk of [null, "", "0", "-5", "abc", "Infinity", "300px"]) expect(parseSidebarWidth(junk)).toBeNull()
  })

  it("the default matches --sidebar-width in app/globals.css", () => {
    const css = readFileSync(join(__dirname, "../app/globals.css"), "utf8")
    expect(css).toMatch(new RegExp(`--sidebar-width: ${SIDEBAR_WIDTH.default}px;`))
  })
})

describe("startup script", () => {
  it("applies the saved width before the first paint", () => {
    localStorage.setItem(KEY, "320")
    runScript()
    expect(cssWidth()).toBe("320px")
  })

  it("follows the same rules as parseSidebarWidth", () => {
    for (const value of ["1000", "50", "", "abc", "-5", "Infinity", "300px", "250.6"]) {
      document.documentElement.style.removeProperty("--sidebar-width")
      localStorage.setItem(KEY, value)
      runScript()
      const parsed = parseSidebarWidth(value)
      expect(cssWidth()).toBe(parsed === null ? "" : `${parsed}px`)
    }
  })

  it("leaves the default when nothing is saved or storage is blocked", () => {
    runScript()
    expect(cssWidth()).toBe("")
    const getItem = jest.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked")
    })
    expect(runScript).not.toThrow()
    expect(cssWidth()).toBe("")
    getItem.mockRestore()
  })
})

describe("SidebarResizer", () => {
  it("is a focusable vertical separator with its value and limits", () => {
    localStorage.setItem(KEY, "304")
    render(<SidebarResizer />)
    const sep = handle()
    expect(sep).toHaveAttribute("aria-orientation", "vertical")
    expect(sep).toHaveAttribute("aria-controls", "sidebar")
    expect(sep).toHaveAttribute("aria-valuenow", "304")
    expect(sep).toHaveAttribute("aria-valuemin", String(SIDEBAR_WIDTH.min))
    expect(sep).toHaveAttribute("aria-valuemax", String(SIDEBAR_WIDTH.max))
    expect(sep).toHaveAttribute("tabindex", "0")
  })

  it("resizes with the arrow keys, Home and End, within the limits, and saves the width", () => {
    render(<SidebarResizer />)
    const sep = handle()
    fireEvent.keyDown(sep, { key: "ArrowRight" })
    expect(sep).toHaveAttribute("aria-valuenow", String(SIDEBAR_WIDTH.default + SIDEBAR_WIDTH.step))
    expect(localStorage.getItem(KEY)).toBe(String(SIDEBAR_WIDTH.default + SIDEBAR_WIDTH.step))
    expect(cssWidth()).toBe(`${SIDEBAR_WIDTH.default + SIDEBAR_WIDTH.step}px`)

    fireEvent.keyDown(sep, { key: "End" })
    fireEvent.keyDown(sep, { key: "ArrowRight" })
    expect(sep).toHaveAttribute("aria-valuenow", String(SIDEBAR_WIDTH.max))

    fireEvent.keyDown(sep, { key: "Home" })
    fireEvent.keyDown(sep, { key: "ArrowLeft" })
    expect(sep).toHaveAttribute("aria-valuenow", String(SIDEBAR_WIDTH.min))
    expect(localStorage.getItem(KEY)).toBe(String(SIDEBAR_WIDTH.min))
  })

  it("follows a drag, clamped to the limits, and saves the width when the drag ends", () => {
    render(<SidebarResizer />)
    const sep = handle()
    fireEvent.pointerDown(sep, { pointerId: 1, button: 0, clientX: 240 })
    fireEvent.pointerMove(sep, { pointerId: 1, clientX: 300 })
    expect(sep).toHaveAttribute("aria-valuenow", "300")
    expect(cssWidth()).toBe("300px")
    expect(localStorage.getItem(KEY)).toBeNull() // not while dragging

    fireEvent.pointerMove(sep, { pointerId: 1, clientX: 2000 })
    expect(sep).toHaveAttribute("aria-valuenow", String(SIDEBAR_WIDTH.max))
    fireEvent.pointerUp(sep, { pointerId: 1, clientX: 2000 })
    expect(localStorage.getItem(KEY)).toBe(String(SIDEBAR_WIDTH.max))

    fireEvent.pointerMove(sep, { pointerId: 1, clientX: 100 }) // drag over: no change
    expect(sep).toHaveAttribute("aria-valuenow", String(SIDEBAR_WIDTH.max))
  })

  it("ignores buttons other than the main one", () => {
    render(<SidebarResizer />)
    const sep = handle()
    fireEvent.pointerDown(sep, { pointerId: 1, button: 2, clientX: 240 })
    fireEvent.pointerMove(sep, { pointerId: 1, clientX: 300 })
    expect(sep).toHaveAttribute("aria-valuenow", String(SIDEBAR_WIDTH.default))
  })

  it("goes back to the default on double-click and forgets the saved width", () => {
    localStorage.setItem(KEY, "352")
    render(<SidebarResizer />)
    fireEvent.doubleClick(handle())
    expect(handle()).toHaveAttribute("aria-valuenow", String(SIDEBAR_WIDTH.default))
    expect(localStorage.getItem(KEY)).toBeNull()
    expect(cssWidth()).toBe(`${SIDEBAR_WIDTH.default}px`)
  })

  it("applies a width chosen in another tab", () => {
    render(<SidebarResizer />)
    localStorage.setItem(KEY, "288")
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: KEY, newValue: "288" }))
    })
    expect(handle()).toHaveAttribute("aria-valuenow", "288")
    expect(cssWidth()).toBe("288px")
  })

  it("ignores a second pointer during a drag: the first one finishes and saves", () => {
    render(<SidebarResizer />)
    const sep = handle()
    fireEvent.pointerDown(sep, { pointerId: 1, button: 0, clientX: 240 })
    fireEvent.pointerMove(sep, { pointerId: 1, clientX: 280 })
    fireEvent.pointerDown(sep, { pointerId: 2, button: 0, clientX: 280 }) // a second finger
    fireEvent.pointerUp(sep, { pointerId: 2, clientX: 280 })
    expect(sep).toHaveAttribute("aria-valuenow", "280")
    expect(localStorage.getItem(KEY)).toBeNull()

    fireEvent.pointerUp(sep, { pointerId: 1, clientX: 280 })
    expect(sep).toHaveAttribute("aria-valuenow", "280")
    expect(localStorage.getItem(KEY)).toBe("280")
    expect(cssWidth()).toBe("280px")
  })

  it("a width set in another tab during a drag doesn't move the sidebar, and shows if the drag changes nothing", () => {
    render(<SidebarResizer />)
    const sep = handle()
    fireEvent.pointerDown(sep, { pointerId: 1, button: 0, clientX: 240 })
    fireEvent.pointerMove(sep, { pointerId: 1, clientX: 300 })
    localStorage.setItem(KEY, "352")
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: KEY, newValue: "352" }))
    })
    expect(cssWidth()).toBe("300px") // the drag keeps the visible width
    expect(sep).toHaveAttribute("aria-valuenow", "300")

    fireEvent.pointerMove(sep, { pointerId: 1, clientX: 240 }) // back to where it started
    fireEvent.pointerUp(sep, { pointerId: 1, clientX: 240 })
    expect(cssWidth()).toBe("352px")
    expect(sep).toHaveAttribute("aria-valuenow", "352")
    expect(localStorage.getItem(KEY)).toBe("352")
  })

  it("ignores resize keys during a drag: the pointer owns the width", () => {
    render(<SidebarResizer />)
    const sep = handle()
    fireEvent.pointerDown(sep, { pointerId: 1, button: 0, clientX: 240 })
    fireEvent.pointerMove(sep, { pointerId: 1, clientX: 280 })
    fireEvent.keyDown(sep, { key: "End" })
    expect(cssWidth()).toBe("280px")
    expect(localStorage.getItem(KEY)).toBeNull()
    fireEvent.pointerUp(sep, { pointerId: 1, clientX: 280 })
    expect(localStorage.getItem(KEY)).toBe("280")
  })

  it("unmounted in the middle of a drag: shows the saved width again, and a remount follows other tabs", () => {
    localStorage.setItem(KEY, "304")
    const { unmount } = render(<SidebarResizer />)
    fireEvent.pointerDown(handle(), { pointerId: 1, button: 0, clientX: 304 })
    fireEvent.pointerMove(handle(), { pointerId: 1, clientX: 280 })
    expect(cssWidth()).toBe("280px")
    unmount()
    expect(cssWidth()).toBe("304px")

    render(<SidebarResizer />)
    localStorage.setItem(KEY, "352")
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: KEY, newValue: "352" }))
    })
    expect(handle()).toHaveAttribute("aria-valuenow", "352")
    expect(cssWidth()).toBe("352px")
  })

  it("keeps working for this page view when storage is blocked", () => {
    const setItem = jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked")
    })
    render(<SidebarResizer />)
    fireEvent.keyDown(handle(), { key: "End" })
    expect(handle()).toHaveAttribute("aria-valuenow", String(SIDEBAR_WIDTH.max))
    expect(cssWidth()).toBe(`${SIDEBAR_WIDTH.max}px`)
    setItem.mockRestore()
  })
})
