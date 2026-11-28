/** @jest-environment node */
import { titleOf } from "@/lib/notion/tasks"

jest.mock("@/lib/notion/client", () => ({ readWithNotion: jest.fn() }))

describe("titleOf", () => {
  it("finds the title by type, even if the column was renamed", () => {
    expect(titleOf({ Task: { type: "title", title: [{ plain_text: "Write the brief" }] } })).toBe("Write the brief")
  })

  it('shows "Untitled task" for an empty title', () => {
    expect(titleOf({ Name: { type: "title", title: [] } })).toBe("Untitled task")
    expect(titleOf({ Name: { type: "title", title: [{ plain_text: "  " }] } })).toBe("Untitled task")
    expect(titleOf({})).toBe("Untitled task")
  })
})
