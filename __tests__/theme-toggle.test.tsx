import { fireEvent, render, screen } from "@testing-library/react"
import { ThemeToggle } from "@/components/ThemeToggle"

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
})
