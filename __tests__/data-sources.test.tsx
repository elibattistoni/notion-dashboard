import { act, render, screen } from "@testing-library/react"
import { useToday } from "@/components/dashboard/DataProvider"
import { createDemoSource } from "@/lib/data/demo-source"
import { createNotionSource, isDocContent, isTaskComments, isTaskContent, isWorkspace } from "@/lib/data/notion-source"
import { DataSourceError } from "@/lib/data/source"
import { msUntilNextDay } from "@/lib/data/today"

describe("demo source", () => {
  it("builds the fixtures on the first load, from the clock at that moment", async () => {
    const now = jest.fn(() => new Date(2030, 0, 15, 9, 0))
    const source = createDemoSource(now)
    expect(now).not.toHaveBeenCalled() // creating the source builds nothing (it runs at build time too)

    const workspace = await source.loadWorkspace()
    expect(now).toHaveBeenCalledTimes(1)
    expect(workspace.tasks.find(t => t.id === "g2")?.due).toBe("2030-01-13")

    // The same data afterwards, even on a later day.
    now.mockReturnValue(new Date(2030, 0, 16, 9, 0))
    expect(await source.loadWorkspace()).toBe(workspace)
  })

  it("serves task content and says when a task doesn't exist", async () => {
    const source = createDemoSource()
    expect((await source.loadTaskContent("g1")).checklist).toHaveLength(5)
    await expect(source.loadTaskContent("nope")).rejects.toEqual(new DataSourceError("Task not found."))
  })

  it("serves a task's comments alone, the same as in its content", async () => {
    const source = createDemoSource()
    const content = await source.loadTaskContent("g1")
    expect(await source.loadTaskComments("g1")).toEqual({
      comments: content.comments,
      commentsTruncated: content.commentsTruncated,
    })
    await expect(source.loadTaskComments("nope")).rejects.toMatchObject({ permanent: true })
  })

  it("serves a body for every doc, and says when a doc doesn't exist", async () => {
    const source = createDemoSource()
    const { docs } = await source.loadWorkspace()
    for (const doc of docs) expect((await source.loadDocContent(doc.id)).body.length).toBeGreaterThan(0)
    // The garden brief shows every block a doc window draws, the "open in Notion" lines included.
    const kinds = new Set((await source.loadDocContent("d-garden-brief")).body.map(b => b.kind))
    expect(kinds).toEqual(
      new Set(["heading", "paragraph", "bulleted", "table", "inNotion", "toggle", "divider", "callout"]),
    )
    await expect(source.loadDocContent("nope")).rejects.toEqual(new DataSourceError("Doc not found.", true))
  })
})

describe("Notion source (browser side)", () => {
  const realFetch = global.fetch
  afterEach(() => {
    global.fetch = realFetch
  })
  const answer = (status: number, body: unknown) =>
    jest.fn().mockResolvedValue({ ok: status < 400, status, json: () => Promise.resolve(body) })
  const CONTENT = {
    body: [],
    checklist: [],
    comments: [],
    bodyTruncated: false,
    bodyReadFailed: false,
    commentsTruncated: false,
  }

  it("treats a successful answer it can't read, or of the wrong shape, as a failed load", async () => {
    // E.g. the response was cut off after the 200 headers.
    global.fetch = jest.fn().mockResolvedValue({ ok: true, status: 200, json: () => Promise.reject(new SyntaxError()) })
    await expect(createNotionSource().loadWorkspace()).rejects.toThrow("The local server sent an incomplete answer.")

    for (const body of [null, { projects: [], tasks: [] }, { projects: [], tasks: {}, docs: [] }]) {
      global.fetch = answer(200, body)
      await expect(createNotionSource().loadWorkspace()).rejects.toBeInstanceOf(DataSourceError)
    }
    global.fetch = answer(200, { ...CONTENT, commentsTruncated: undefined })
    await expect(createNotionSource().loadTaskContent("abc")).rejects.toBeInstanceOf(DataSourceError)
    for (const body of [{ comments: [] }, { comments: {}, commentsTruncated: false }]) {
      global.fetch = answer(200, body)
      await expect(createNotionSource().loadTaskComments("abc")).rejects.toBeInstanceOf(DataSourceError)
    }
    for (const body of [
      { body: [], bodyTruncated: false },
      { body: {}, bodyTruncated: false, bodyReadFailed: false },
    ]) {
      global.fetch = answer(200, body)
      await expect(createNotionSource().loadDocContent("abc")).rejects.toBeInstanceOf(DataSourceError)
    }
  })

  it("accepts the shapes both sources produce", async () => {
    const demo = createDemoSource()
    expect(isWorkspace(await demo.loadWorkspace())).toBe(true)
    expect(isTaskContent(await demo.loadTaskContent("g1"))).toBe(true)
    expect(isTaskComments(await demo.loadTaskComments("g1"))).toBe(true)
    expect(isDocContent(await demo.loadDocContent("d-garden-brief"))).toBe(true)
  })

  it("reads the local API without caching", async () => {
    global.fetch = answer(200, { projects: [], tasks: [], docs: [] })
    await createNotionSource().loadWorkspace()
    expect(global.fetch).toHaveBeenCalledWith("/api/workspace", expect.objectContaining({ cache: "no-store" }))

    global.fetch = answer(200, CONTENT)
    await createNotionSource().loadTaskContent("abc")
    expect(global.fetch).toHaveBeenLastCalledWith("/api/tasks/abc/content", expect.anything())

    global.fetch = answer(200, { comments: [], commentsTruncated: false })
    await createNotionSource().loadTaskComments("abc")
    expect(global.fetch).toHaveBeenLastCalledWith(
      "/api/tasks/abc/comments",
      expect.objectContaining({ cache: "no-store" }),
    )

    global.fetch = answer(200, { body: [], bodyTruncated: false, bodyReadFailed: false })
    await createNotionSource().loadDocContent("abc")
    expect(global.fetch).toHaveBeenLastCalledWith(
      "/api/docs/abc/content",
      expect.objectContaining({ cache: "no-store" }),
    )
  })

  it("passes on the server's error message, and marks a 404 as permanent", async () => {
    global.fetch = answer(503, { error: "No Notion token in the Keychain" })
    await expect(createNotionSource().loadWorkspace()).rejects.toEqual(
      new DataSourceError("No Notion token in the Keychain"),
    )

    global.fetch = answer(404, { error: "Not found in Notion" })
    await expect(createNotionSource().loadTaskContent("x")).rejects.toMatchObject({ permanent: true })
  })

  it("explains a server that doesn't answer or answers without JSON", async () => {
    global.fetch = jest.fn().mockRejectedValue(new TypeError("Failed to fetch"))
    await expect(createNotionSource().loadWorkspace()).rejects.toThrow("Couldn't reach the local server")

    global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 500, json: () => Promise.reject(new Error()) })
    await expect(createNotionSource().loadWorkspace()).rejects.toThrow("The local server answered 500.")
  })
})

describe("today", () => {
  afterEach(() => jest.useRealTimers())

  it("waits until just after the next local midnight", () => {
    expect(msUntilNextDay(new Date(2026, 10, 28, 23, 59, 0))).toBe(61_000)
    expect(msUntilNextDay(new Date(2026, 11, 31, 12, 0, 0))).toBe(12 * 3_600_000 + 1000)
  })

  it("moves to the new day at midnight while the page stays open", () => {
    jest.useFakeTimers({ now: new Date(2026, 10, 28, 23, 59, 30) })
    function Today() {
      return <p>{useToday()}</p>
    }
    render(<Today />)
    expect(screen.getByText("2026-11-28")).toBeInTheDocument()
    act(() => jest.advanceTimersByTime(31_000))
    expect(screen.getByText("2026-11-29")).toBeInTheDocument()
  })

  it("catches up when the window comes back (timers don't run while a laptop sleeps)", () => {
    jest.useFakeTimers({ now: new Date(2026, 10, 28, 22, 0) })
    function Today() {
      return <p>{useToday()}</p>
    }
    render(<Today />)
    jest.setSystemTime(new Date(2026, 10, 29, 8, 0)) // the clock jumps, no timer fired
    act(() => {
      window.dispatchEvent(new Event("focus"))
    })
    expect(screen.getByText("2026-11-29")).toBeInTheDocument()
  })
})
