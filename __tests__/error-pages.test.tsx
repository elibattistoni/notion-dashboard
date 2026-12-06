import { fireEvent, render, screen } from "@testing-library/react"
import { renderToStaticMarkup } from "react-dom/server"
import ErrorPage from "@/app/error"
import GlobalError from "@/app/global-error"
import { errorDigest } from "@/components/ErrorView"

// Next.js's built-in error pages use style attributes and an inline <style>, which the production CSP
// blocks (lib/security.ts). These are the app's own, styled with classes.

const serverError = Object.assign(new Error("hidden in production"), { digest: "1234567890" })

describe("errorDigest", () => {
  it("reads a server error's digest and ignores anything else", () => {
    expect(errorDigest(serverError)).toBe("1234567890")
    expect(errorDigest(new Error("client"))).toBeUndefined()
    expect(errorDigest({ digest: 42 })).toBeUndefined()
    expect(errorDigest("a thrown string")).toBeUndefined()
    expect(errorDigest(null)).toBeUndefined()
  })
})

describe("app/error.tsx", () => {
  it("shows a server error's digest, not its message, and retries", () => {
    const retry = jest.fn()
    render(<ErrorPage error={serverError} retry={retry} />)
    expect(screen.getByRole("heading", { name: "Something went wrong" })).toBeInTheDocument()
    expect(screen.getByText("Error 1234567890")).toBeInTheDocument()
    expect(screen.queryByText(/hidden in production/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(retry).toHaveBeenCalledTimes(1)
    expect(screen.getByRole("link", { name: "Back to the dashboard" })).toHaveAttribute("href", "/")
  })

  it("shows no digest for an error thrown in the browser", () => {
    render(<ErrorPage error={new Error("client")} retry={() => {}} />)
    expect(screen.getByText(/couldn't be shown/)).toBeInTheDocument()
    expect(screen.queryByText(/^Error /)).not.toBeInTheDocument()
  })
})

describe("app/global-error.tsx", () => {
  it("renders its own document with a title and no inline styles", () => {
    const html = renderToStaticMarkup(<GlobalError error={serverError} retry={() => {}} />)
    // The class sets Sora's CSS variable (next/font; "variable" is Jest's stand-in for the generated name).
    expect(html).toMatch(/^<html lang="en" class="[^"]+">/)
    expect(html).toContain("<title>Something went wrong · Scorcio</title>")
    expect(html).toContain("Error 1234567890")
    expect(html).not.toMatch(/\sstyle=/)
    expect(html).not.toContain("<style")
  })
})
