import { act, fireEvent, render, renderHook, screen } from "@testing-library/react"
import { ThemeToggle, useStoredTheme } from "@/components/ThemeToggle"
import { THEME_SCRIPT } from "@/lib/theme"

// jsdom has no matchMedia; pretend the system is in light mode.
beforeAll(() => {
  window.matchMedia = jest.fn().mockReturnValue({
    matches: false,
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
  })
})

beforeEach(() => {
  localStorage.clear()
  document.documentElement.classList.remove("dark")
})

describe("ThemeToggle", () => {
  it("follows the system by default and switches to dark and light", () => {
    render(<ThemeToggle />)
    expect(screen.getByRole("button", { name: "System" })).toHaveAttribute("aria-pressed", "true")

    fireEvent.click(screen.getByRole("button", { name: "Dark" }))
    expect(document.documentElement).toHaveClass("dark")
    expect(localStorage.getItem("theme")).toBe("dark")
    expect(screen.getByRole("button", { name: "Dark" })).toHaveAttribute("aria-pressed", "true")

    fireEvent.click(screen.getByRole("button", { name: "Light" }))
    expect(document.documentElement).not.toHaveClass("dark")
    expect(localStorage.getItem("theme")).toBe("light")
  })

  it("forgets the choice when going back to System", () => {
    localStorage.setItem("theme", "dark")
    render(<ThemeToggle />)
    fireEvent.click(screen.getByRole("button", { name: "System" }))
    expect(localStorage.getItem("theme")).toBeNull()
    expect(document.documentElement).not.toHaveClass("dark")
  })

  it("applies a choice made in another tab to the page, not only to the button", () => {
    render(<ThemeToggle />)
    localStorage.setItem("theme", "dark")
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: "theme", newValue: "dark" }))
    })
    expect(document.documentElement).toHaveClass("dark")
    expect(screen.getByRole("button", { name: "Dark" })).toHaveAttribute("aria-pressed", "true")
  })

  it("applies the stored choice on mount, e.g. one made in another tab while no toggle was shown", () => {
    localStorage.setItem("theme", "dark")
    render(<ThemeToggle />)
    expect(document.documentElement).toHaveClass("dark")
  })

  it("startup script: follows a dark OS when reading storage fails", () => {
    const getItem = jest.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked")
    })
    const matchMedia = window.matchMedia
    window.matchMedia = jest.fn().mockReturnValue({ matches: true })
    new Function(THEME_SCRIPT)()
    expect(document.documentElement).toHaveClass("dark")
    window.matchMedia = matchMedia
    getItem.mockRestore()
  })

  it("keeps the button and the page in sync when storage is blocked", () => {
    const setItem = jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked")
    })
    render(<ThemeToggle />)
    fireEvent.click(screen.getByRole("button", { name: "Dark" }))
    expect(document.documentElement).toHaveClass("dark")
    expect(screen.getByRole("button", { name: "Dark" })).toHaveAttribute("aria-pressed", "true")
    setItem.mockRestore()
  })
})

describe("useStoredTheme", () => {
  it("applies the stored choice where the theme script didn't run (the global error page)", () => {
    localStorage.setItem("theme", "dark")
    renderHook(() => useStoredTheme())
    expect(document.documentElement).toHaveClass("dark")
  })
})
