import { act, fireEvent, render, screen } from "@testing-library/react"
import { SidebarToggle } from "@/components/dashboard/SidebarToggle"
import { SIDEBAR_SCRIPT } from "@/lib/sidebar"

const KEY = "sidebar-collapsed"
const hidden = () => document.documentElement.hasAttribute("data-sidebar-collapsed")
const runScript = () => new Function(SIDEBAR_SCRIPT)()
const platform = jest.spyOn(navigator, "platform", "get")

beforeEach(() => {
  localStorage.clear()
  document.documentElement.removeAttribute("data-sidebar-collapsed")
  platform.mockReturnValue("MacIntel")
})

describe("SIDEBAR_SCRIPT", () => {
  it("hides the sidebar before the first paint when it was hidden", () => {
    localStorage.setItem(KEY, "1")
    runScript()
    expect(hidden()).toBe(true)
  })

  it("leaves it shown otherwise", () => {
    localStorage.setItem(KEY, "yes")
    runScript()
    expect(hidden()).toBe(false)
  })
})

describe("SidebarToggle", () => {
  it("hides and shows the sidebar, and remembers the choice", () => {
    render(<SidebarToggle />)
    fireEvent.click(screen.getByRole("button", { name: "Hide sidebar" }))
    expect(hidden()).toBe(true)
    expect(localStorage.getItem(KEY)).toBe("1")
    const show = screen.getByRole("button", { name: "Show sidebar" })
    expect(show).toHaveAttribute("aria-expanded", "false")
    expect(show).toHaveAttribute("aria-controls", "sidebar")

    fireEvent.click(show)
    expect(hidden()).toBe(false)
    expect(localStorage.getItem(KEY)).toBeNull()
  })

  it("toggles with ⌘\\ on a Mac, and ignores it with other modifiers", () => {
    render(<SidebarToggle />)
    fireEvent.keyDown(window, { key: "\\", metaKey: true, altKey: true })
    fireEvent.keyDown(window, { key: "\\", ctrlKey: true })
    expect(hidden()).toBe(false)

    fireEvent.keyDown(window, { key: "\\", metaKey: true })
    expect(hidden()).toBe(true)
    expect(screen.getByRole("button", { name: "Show sidebar" })).toHaveAttribute("title", "Show sidebar (⌘\\)")
    fireEvent.keyDown(window, { key: "\\", metaKey: true })
    expect(hidden()).toBe(false)
  })

  it("uses Ctrl+\\ on other systems", () => {
    platform.mockReturnValue("Win32")
    render(<SidebarToggle />)
    fireEvent.keyDown(window, { key: "\\", metaKey: true })
    expect(hidden()).toBe(false)
    fireEvent.keyDown(window, { key: "\\", ctrlKey: true })
    expect(hidden()).toBe(true)
  })

  it("moves focus out of the sidebar before hiding it", () => {
    render(
      <>
        <aside id="sidebar">
          <a href="#x">A project</a>
        </aside>
        <SidebarToggle />
      </>,
    )
    screen.getByRole("link", { name: "A project" }).focus()
    fireEvent.keyDown(window, { key: "\\", metaKey: true })
    expect(screen.getByRole("button", { name: "Show sidebar" })).toHaveFocus()
  })

  it("names the shortcut by its character for assistive technology", () => {
    render(<SidebarToggle />)
    expect(screen.getByRole("button", { name: "Hide sidebar" })).toHaveAttribute("aria-keyshortcuts", "Meta+\\")
  })

  it("ignores the shortcut while the button is hidden (small screens)", () => {
    render(<SidebarToggle />)
    screen.getByRole("button", { name: "Hide sidebar" }).style.display = "none"
    const e = new KeyboardEvent("keydown", { key: "\\", metaKey: true, cancelable: true })
    window.dispatchEvent(e)
    expect(e.defaultPrevented).toBe(false)
    expect(hidden()).toBe(false)
    expect(localStorage.getItem(KEY)).toBeNull()
  })

  it("ignores the shortcut while a task or doc window makes the page inert", () => {
    render(
      <div id="app-frame" inert>
        <SidebarToggle />
      </div>,
    )
    fireEvent.keyDown(window, { key: "\\", metaKey: true })
    expect(hidden()).toBe(false)
    expect(localStorage.getItem(KEY)).toBeNull()
  })

  it("applies a choice stored after the head script ran, before the button appeared", () => {
    runScript()
    localStorage.setItem(KEY, "1")
    render(<SidebarToggle />)
    expect(hidden()).toBe(true)
    fireEvent.click(screen.getByRole("button", { name: "Show sidebar" }))
    expect(hidden()).toBe(false)
  })

  it("moves focus out of the sidebar when another tab hides it", () => {
    render(
      <>
        <aside id="sidebar">
          <a href="#x">A project</a>
        </aside>
        <SidebarToggle />
      </>,
    )
    screen.getByRole("link", { name: "A project" }).focus()
    localStorage.setItem(KEY, "1")
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: KEY }))
    })
    expect(screen.getByRole("button", { name: "Show sidebar" })).toHaveFocus()
  })

  it("follows a choice made in another browser tab", () => {
    render(<SidebarToggle />)
    localStorage.setItem(KEY, "1")
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: KEY }))
    })
    expect(hidden()).toBe(true)
    expect(screen.getByRole("button", { name: "Show sidebar" })).toBeInTheDocument()
  })
})
