import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { arcPath, Dashboard, pieSlices } from "@/components/dashboard/Dashboard"
import { DocsList, ProjectHeader } from "@/components/dashboard/ProjectViews"
import { TaskList } from "@/components/dashboard/TaskList"
import { TaskWindow } from "@/components/dashboard/TaskWindow"
import { createDemoSource } from "@/lib/data/demo-source"
import { notionPageUrl } from "@/lib/data/links"
import type { DataSource } from "@/lib/data/source"
import { demoUrl } from "@/components/dashboard/CopyLinkButton"
import { DataProvider } from "@/components/dashboard/DataProvider"
import { SourceProvider } from "@/components/sources/SourceContext"
import { navigation, renderWithData } from "@/test/render-with-data"

jest.mock("next/navigation", () => jest.requireActual("@/test/render-with-data").navigationMock())

/** The demo's made-up data, presented as the Notion source: buttons copy Notion URLs. */
const notionLike = (): DataSource => ({ ...createDemoSource(), kind: "notion" })

const writeText = jest.fn<Promise<void>, [string]>()
beforeAll(() => {
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } })
  window.matchMedia = jest
    .fn()
    .mockReturnValue({ matches: false, addEventListener: jest.fn(), removeEventListener: jest.fn() })
})
beforeEach(() => {
  navigation.reset()
  writeText.mockReset().mockResolvedValue(undefined)
})

describe("notionPageUrl", () => {
  it("builds app.notion.com/p/<id> without dashes, lower case", () => {
    expect(notionPageUrl("426542B5-BC6E-81A3-BADF-CD3070836A32")).toBe(
      "https://app.notion.com/p/426542b5bc6e81a3badfcd3070836a32",
    )
    expect(notionPageUrl("garden")).toBe("https://app.notion.com/p/garden")
  })
})

describe("demoUrl", () => {
  const origin = "https://example.test"

  it("puts the demo's base path in front of the app path, keeping query and anchor", () => {
    expect(demoUrl("/project/?id=garden&task=g1", origin, "/demo")).toBe(
      "https://example.test/demo/project/?id=garden&task=g1",
    )
    expect(demoUrl("/project/docs?id=garden#doc-1", origin, "/demo")).toBe(
      "https://example.test/demo/project/docs/?id=garden#doc-1",
    )
    expect(demoUrl("/?task=g1", origin, "/demo")).toBe("https://example.test/demo/?task=g1")
  })

  it("works without a base path", () => {
    expect(demoUrl("/project?id=garden", origin, "")).toBe("https://example.test/project/?id=garden")
    expect(demoUrl("/", origin, "")).toBe("https://example.test/")
  })
})

describe("Copy link", () => {
  it("copies a task's Notion URL from its row without opening the task", async () => {
    renderWithData(<TaskList projectId="garden" />, notionLike())
    const row = await screen.findByTestId("row-g1")
    fireEvent.click(within(row).getByRole("button", { name: "Copy link to Planting calendar view" }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("https://app.notion.com/p/g1"))
    expect(navigation.push).not.toHaveBeenCalled()
    expect(await within(row).findByRole("status")).toHaveTextContent("Link to Planting calendar view copied")
  })

  it("copies subtasks, the open task, the project and docs", async () => {
    renderWithData(
      <>
        <ProjectHeader projectId="garden" tab="list" />
        <TaskList projectId="garden" />
        <DocsList projectId="garden" />
      </>,
      notionLike(),
    )
    fireEvent.click(await screen.findByRole("button", { name: "Copy link to Garden Planner" }))
    await waitFor(() => expect(writeText).toHaveBeenLastCalledWith("https://app.notion.com/p/garden"))

    const subtasks = screen.getByRole("list", { name: "Subtasks of Planting calendar view" })
    fireEvent.click(within(subtasks).getAllByRole("button", { name: /^Copy link to / })[0])
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2))
    expect(writeText.mock.calls[1][0]).toMatch(/^https:\/\/app\.notion\.com\/p\/g1\w+$/)

    fireEvent.click(screen.getByRole("button", { name: "Copy link to Project brief" }))
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(3))
    expect(writeText.mock.calls[2][0]).toMatch(/^https:\/\/app\.notion\.com\/p\//)
  })

  it("has the button in the task window header", async () => {
    renderWithData(<TaskWindow taskId="g1" />, notionLike())
    fireEvent.click(await screen.findByRole("button", { name: "Copy link to Planting calendar view" }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("https://app.notion.com/p/g1"))
  })

  it("copies the demo's own link in the demo build", async () => {
    navigation.pathname = "/project/"
    navigation.search = "id=garden"
    renderWithData(<TaskList projectId="garden" />)
    const row = await screen.findByTestId("row-g1")
    fireEvent.click(within(row).getByRole("button", { name: "Copy link to Planting calendar view" }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("http://localhost/project/?id=garden&task=g1"))
  })

  it("says so when the clipboard is blocked, then goes back to the link icon", async () => {
    jest.useFakeTimers()
    try {
      writeText.mockRejectedValue(new Error("denied"))
      renderWithData(<TaskWindow taskId="g1" />, notionLike())
      const button = await screen.findByRole("button", { name: "Copy link to Planting calendar view" })
      await act(async () => fireEvent.click(button))
      expect(button).toHaveAttribute("title", "Couldn't copy the link")
      expect(
        screen.getAllByRole("status").some(s => s.textContent === "Couldn't copy the link to Planting calendar view"),
      ).toBe(true)
      act(() => jest.advanceTimersByTime(2000))
      expect(button).toHaveAttribute("title", "Copy link")
    } finally {
      jest.useRealTimers()
    }
  })
})

describe("Open in Notion on the project page", () => {
  it("links to the project's Notion page, in a new tab", async () => {
    renderWithData(<ProjectHeader projectId="garden" tab="list" />, notionLike())
    const link = await screen.findByRole("link", { name: "Open Garden Planner in Notion" })
    expect(link).toHaveAttribute("href", "https://app.notion.com/p/garden")
    expect(link).toHaveAttribute("target", "_blank")
  })

  it("is left out of the demo, which has no Notion pages", async () => {
    renderWithData(<ProjectHeader projectId="garden" tab="list" />)
    await screen.findByRole("button", { name: "Copy link to Garden Planner" })
    expect(screen.queryByRole("link", { name: /in Notion$/ })).not.toBeInTheDocument()
  })
})

describe("Doc links in the demo", () => {
  it("copies a link that opens the doc's window over the Docs tab", async () => {
    navigation.pathname = "/project/docs"
    navigation.search = "id=garden"
    renderWithData(<DocsList projectId="garden" />)
    fireEvent.click(await screen.findByRole("button", { name: "Copy link to Project brief" }))
    await waitFor(() => expect(writeText).toHaveBeenCalled())
    const copied = new URL(writeText.mock.calls[0][0])
    expect(copied.pathname + copied.search).toBe("/project/docs/?id=garden&doc=d-garden-brief")
    expect(copied.hash).toBe("")
  })

  it("still highlights the row an older link (#doc-<id>) points at", async () => {
    Element.prototype.scrollIntoView = jest.fn()
    window.history.replaceState(null, "", "/project/docs/?id=garden#doc-d-garden-brief")
    renderWithData(<DocsList projectId="garden" />)
    const row = await screen.findByRole("link", { name: "Project brief" })
    await waitFor(() => expect(row.closest("tr")).toHaveClass("bg-amber-50"))
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled()
    // Focus follows, as for a normal anchor: on the doc's name, which Tab alone doesn't reach.
    expect(document.activeElement).toBe(row.closest("[data-doc-name]"))
    expect(document.activeElement).toHaveAttribute("tabindex", "-1")
    window.history.replaceState(null, "", "/")
  })

  it("still lists the docs when the anchor is malformed", async () => {
    Element.prototype.scrollIntoView = jest.fn()
    window.history.replaceState(null, "", "/project/docs/?id=garden#doc-%E0%A4%A")
    renderWithData(<DocsList projectId="garden" />)
    expect(await screen.findByText("Project brief")).toBeInTheDocument()
    expect(screen.getByRole("table")).toBeInTheDocument()
    expect(document.querySelector("tr.bg-amber-50")).toBeNull()
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled()
    window.history.replaceState(null, "", "/")
  })
})

describe("Copy link feedback", () => {
  it("doesn't carry a copy of one task over to the next one opened in the window", async () => {
    const { rerender } = renderWithData(<TaskWindow taskId="g1" />, notionLike())
    fireEvent.click(await screen.findByRole("button", { name: "Copy link to Planting calendar view" }))
    expect(await screen.findByText("Link to Planting calendar view copied")).toBeInTheDocument()

    rerender(
      <SourceProvider source={notionLike()}>
        <DataProvider>
          <TaskWindow taskId="g1a" />
        </DataProvider>
      </SourceProvider>,
    )
    const button = await screen.findByRole("button", { name: "Copy link to Month grid component" })
    expect(button).toHaveAttribute("title", "Copy link")
    expect(screen.queryByText(/ copied$/)).not.toBeInTheDocument()
  })
})

describe("Status chart", () => {
  const C = 2 * Math.PI * 60
  const MIN = C * (6 / 360)

  it("draws a 1-of-140 slice at the minimum size and keeps the circle closed", () => {
    const slices = pieSlices(
      [
        { status: "todo", count: 139 },
        { status: "retired", count: 1 },
        { status: "done", count: 0 },
      ],
      C,
      MIN,
    )
    expect(slices.map(s => s.status)).toEqual(["todo", "retired"])
    expect(slices[1].length).toBeCloseTo(MIN)
    expect(slices[1].offset + slices[1].length).toBeCloseTo(C)
  })

  it("keeps every slice at the minimum after the others shrink, and the circle closed", () => {
    const counts = [114, 2, 1, 1, 1, 1].map((count, i) => ({ status: `s${i}`, count }))
    const slices = pieSlices(counts, C, MIN)
    for (const s of slices) expect(s.length).toBeGreaterThanOrEqual(MIN - 1e-9)
    expect(slices.reduce((n, s) => n + s.length, 0)).toBeCloseTo(C)
  })

  it("leaves proportions alone when no slice is tiny, and a single status fills the circle", () => {
    const slices = pieSlices(
      [
        { status: "todo", count: 3 },
        { status: "done", count: 1 },
      ],
      C,
      MIN,
    )
    expect(slices[0].length).toBeCloseTo(C * 0.75)
    expect(pieSlices([{ status: "todo", count: 1 }], C, MIN)[0].length).toBeCloseTo(C)
  })

  it("marks the selected slice with a ring and keeps its width", async () => {
    renderWithData(<Dashboard />)
    const slice = await screen.findByTestId("slice-merged")
    fireEvent.click(slice)
    expect(slice).toHaveAttribute("stroke-width", "24")
    expect(screen.getByTestId("ring-merged")).toBeInTheDocument()
    fireEvent.click(slice)
    expect(screen.queryByTestId("ring-merged")).not.toBeInTheDocument()
  })

  it("draws each slice as its own open arc, the last one ending where the first starts", () => {
    // A quarter from the top (0) and the last slice ending on the full turn (1): no closing join.
    expect(arcPath(60, 0, 0.25)).toBe("M 140.000 80.000 A 60 60 0 0 1 80.000 140.000")
    expect(arcPath(60, 0.98, 1)).toMatch(/^M [\d. ]+ A 60 60 0 0 1 140\.000 80\.000$/)
    expect(arcPath(60, 0, 0.75)).toContain(" 0 1 1 ") // more than half a turn: the large arc
    // A single status fills the whole ring: two half arcs.
    expect(arcPath(60, 0, 1)).toBe("M 140.000 80.000 A 60 60 0 1 1 20.000 80.000 A 60 60 0 1 1 140.000 80.000")
  })

  it("draws the chart and its legend without style attributes (the production CSP blocks them)", async () => {
    const { container } = renderWithData(<Dashboard />)
    fireEvent.click(await screen.findByTestId("slice-merged")) // the selection ring too
    expect(screen.getByTestId("ring-merged")).toHaveAttribute("pointer-events", "none")
    expect(screen.getByTestId("slice-merged")).toHaveAttribute("pointer-events", "stroke")
    expect(container.querySelector('rect[fill="var(--st-merged-dot)"]')).toBeInTheDocument() // legend swatch
    // Retired is an empty square in the legend, like its empty dot in the pill.
    expect(container.querySelector('rect[fill="none"][stroke="var(--st-retired-dot)"]')).toBeInTheDocument()
    expect(container.querySelectorAll("[style]")).toHaveLength(0)
  })

  it("uses the theme's colours for the slices (light grey for retired)", async () => {
    renderWithData(<Dashboard />)
    expect(await screen.findByTestId("slice-retired")).toHaveAttribute("stroke", "var(--st-retired-chart)")
    expect(screen.getByTestId("slice-merged")).toHaveAttribute("stroke", "var(--st-merged-dot)")
  })

  it("marks a selected retired slice with the darker dot grey, so the ring shows next to the pale slice", async () => {
    renderWithData(<Dashboard />)
    fireEvent.click(await screen.findByTestId("slice-retired"))
    expect(screen.getByTestId("ring-retired")).toHaveAttribute("stroke", "var(--st-retired-dot)")
  })
})
