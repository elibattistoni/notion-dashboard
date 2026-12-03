import { render, screen } from "@testing-library/react"
import GlobalError from "@/app/global-error"

// A separate file because the <html> shell is replaced here: jsdom can't mount a second <html> inside a
// <div>, and this test is about what GlobalError itself does in the browser, not about the shell
// (__tests__/error-pages.test.tsx renders the real one).
jest.mock("@/components/RootDocument", () => ({
  RootDocument: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))

beforeAll(() => {
  window.matchMedia = jest
    .fn()
    .mockReturnValue({ matches: false, addEventListener: jest.fn(), removeEventListener: jest.fn() })
})
beforeEach(() => {
  localStorage.clear()
  document.documentElement.classList.remove("dark")
})

describe("app/global-error.tsx in the browser", () => {
  // The browser draws this page itself, so the inline theme script never runs: GlobalError applies it.
  it("applies the stored dark theme", () => {
    localStorage.setItem("theme", "dark")
    render(<GlobalError error={new Error("client")} retry={() => {}} />)
    expect(screen.getByRole("heading", { name: "Something went wrong" })).toBeInTheDocument()
    expect(document.documentElement).toHaveClass("dark")
  })

  it("stays light when the stored choice is light", () => {
    localStorage.setItem("theme", "light")
    render(<GlobalError error={new Error("client")} retry={() => {}} />)
    expect(document.documentElement).not.toHaveClass("dark")
  })
})
