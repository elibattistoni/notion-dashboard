import { render, screen } from "@testing-library/react"
import { getLatestTask } from "@/lib/notion/tasks"
import { NotionTokenError } from "@/lib/notion/token"
import Home from "@/app/page"

jest.mock("@/lib/notion/tasks", () => ({ getLatestTask: jest.fn() }))
const mockGetLatestTask = jest.mocked(getLatestTask)

describe("Home", () => {
  it("shows the latest edited task", async () => {
    mockGetLatestTask.mockResolvedValue({
      id: "1",
      url: "https://app.notion.com/p/1",
      name: "Set up the notion-dashboard repo",
      status: "in progress",
      lastEdited: "2026-11-28T05:22:00.000Z",
    })
    render(await Home())
    expect(screen.getByRole("heading", { level: 1, name: "Notion Dashboard" })).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Set up the notion-dashboard repo" })).toHaveAttribute(
      "href",
      "https://app.notion.com/p/1",
    )
    expect(screen.getByText("in progress")).toBeInTheDocument()
  })

  it("shows the token error message", async () => {
    mockGetLatestTask.mockRejectedValue(new NotionTokenError("No Notion token in the Keychain"))
    render(await Home())
    expect(screen.getByRole("alert")).toHaveTextContent("No Notion token in the Keychain")
  })

  it("hides details of unexpected errors", async () => {
    mockGetLatestTask.mockRejectedValue(new Error("socket hang up: internal detail"))
    render(await Home())
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't reach Notion.")
    expect(screen.queryByText(/internal detail/)).not.toBeInTheDocument()
  })
})
