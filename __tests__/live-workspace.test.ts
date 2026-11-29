/** @jest-environment node */
import type { Task, Workspace } from "@/lib/data/types"
import {
  createLiveWorkspace,
  FULL_READ_MS,
  MIN_CHECK_GAP_MS,
  sinceOf,
  SINCE_OVERLAP_MS,
} from "@/lib/notion/live-workspace"

// The real module reads Notion through workspace.ts; these tests give it a fake `read` and clock.
jest.mock("@/lib/notion/workspace", () => ({ readWorkspace: jest.fn() }))

// Made-up rows (AGENTS.md: no real Notion content in tests).
const task = (id: string, over: Partial<Task> = {}): Task => ({
  id,
  name: `Task ${id}`,
  projectId: null,
  status: "todo",
  priority: null,
  type: "task",
  release: null,
  tags: [],
  due: null,
  start: null,
  completed: null,
  parentId: null,
  blockedBy: [],
  blocking: [],
  blockedByTruncated: false,
  blockingTruncated: false,
  branch: null,
  prLink: null,
  checklistProgress: null,
  lastEdited: "2026-11-29T20:00:00",
  ...over,
})
const ws = (tasks: Task[], over: Partial<Workspace> = {}): Workspace => ({ projects: [], tasks, docs: [], ...over })

// 29 Nov 2026, 19:30:30 UTC: half a minute past the minute, to see the rounding.
const T0 = Date.UTC(2026, 10, 29, 19, 30, 30)

function setup() {
  let clock = T0
  const read = jest.fn<Promise<Workspace>, [string?]>()
  const live = createLiveWorkspace({ read, now: () => clock })
  return { live, read, advance: (ms: number) => (clock += ms) }
}

describe("sinceOf", () => {
  it("starts a full minute before the check, rounded down to the minute, in UTC", () => {
    expect(SINCE_OVERLAP_MS).toBe(60_000)
    expect(sinceOf(T0)).toBe("2026-11-29T19:29:00.000Z")
    expect(sinceOf(Date.UTC(2026, 10, 29, 19, 30, 0))).toBe("2026-11-29T19:29:00.000Z")
  })
})

describe("live workspace", () => {
  it("reads everything first, then only the rows changed since the previous check", async () => {
    const { live, read, advance } = setup()
    read.mockResolvedValueOnce(ws([task("a"), task("b")]))
    expect((await live.load()).tasks.map(t => t.id)).toEqual(["a", "b"])
    expect(read).toHaveBeenLastCalledWith()

    advance(20_000)
    read.mockResolvedValueOnce(ws([task("b", { status: "in progress" }), task("c")]))
    const next = await live.load()
    expect(read).toHaveBeenLastCalledWith(sinceOf(T0))
    // b replaced in place with its new values, c added, a kept.
    expect(next.tasks.map(t => [t.id, t.status])).toEqual([
      ["a", "todo"],
      ["b", "in progress"],
      ["c", "todo"],
    ])
  })

  it("asks Notion at most once per gap: a request in the gap gets the snapshot", async () => {
    const { live, read, advance } = setup()
    read.mockResolvedValue(ws([task("a")]))
    const first = await live.load()
    advance(MIN_CHECK_GAP_MS - 1)
    expect(await live.load()).toBe(first)
    expect(read).toHaveBeenCalledTimes(1)
    advance(1)
    await live.load()
    expect(read).toHaveBeenCalledTimes(2)
  })

  it("shares a check that is still running (two tabs, a quick reload)", async () => {
    const { live, read } = setup()
    let release!: (w: Workspace) => void
    read.mockReturnValueOnce(new Promise(r => (release = r)))
    const a = live.load()
    const b = live.load()
    expect(b).toBe(a)
    release(ws([task("a")]))
    await Promise.all([a, b])
    expect(read).toHaveBeenCalledTimes(1)
  })

  it("reads everything again after FULL_READ_MS, which drops rows moved to the trash", async () => {
    const { live, read, advance } = setup()
    read.mockResolvedValueOnce(ws([task("a"), task("b")]))
    await live.load()
    advance(FULL_READ_MS - 1)
    read.mockResolvedValueOnce(ws([]))
    expect((await live.load()).tasks).toHaveLength(2) // changed rows only: b's absence says nothing
    advance(MIN_CHECK_GAP_MS) // past FULL_READ_MS since the first read
    read.mockResolvedValueOnce(ws([task("a")]))
    expect((await live.load()).tasks.map(t => t.id)).toEqual(["a"])
    expect(read).toHaveBeenLastCalledWith()
  })

  it("merges projects and docs too, projects sorted by name", async () => {
    const { live, read, advance } = setup()
    const project = (id: string, name: string) => ({ id, name, area: null, type: null })
    read.mockResolvedValueOnce(ws([], { projects: [project("p1", "Beta")] }))
    await live.load()
    advance(MIN_CHECK_GAP_MS)
    const doc = { id: "d1", name: "Brief", projectId: "p1", type: null, lastEdited: "2026-11-29T20:00:00" }
    read.mockResolvedValueOnce(ws([], { projects: [project("p2", "Alpha")], docs: [doc] }))
    const next = await live.load()
    expect(next.projects.map(p => p.name)).toEqual(["Alpha", "Beta"])
    expect(next.docs).toEqual([doc])
  })

  it("after a failed check: the same error during the gap, then it asks again from the last good check", async () => {
    const { live, read, advance } = setup()
    read.mockResolvedValueOnce(ws([task("a")]))
    await live.load()

    advance(20_000)
    const error = new Error("rate_limited")
    read.mockRejectedValueOnce(error)
    await expect(live.load()).rejects.toBe(error)
    advance(MIN_CHECK_GAP_MS - 1)
    await expect(live.load()).rejects.toBe(error)
    expect(read).toHaveBeenCalledTimes(2)

    advance(1)
    read.mockResolvedValueOnce(ws([task("a", { status: "done" })]))
    expect((await live.load()).tasks[0].status).toBe("done")
    // The failed check moved nothing: "changed since" still counts from the first one.
    expect(read).toHaveBeenLastCalledWith(sinceOf(T0))
  })

  it("keeps trying a full read until the first one works", async () => {
    const { live, read, advance } = setup()
    read.mockRejectedValueOnce(new Error("no token"))
    await expect(live.load()).rejects.toThrow("no token")
    advance(MIN_CHECK_GAP_MS)
    read.mockResolvedValueOnce(ws([task("a")]))
    await live.load()
    expect(read).toHaveBeenLastCalledWith()
  })
})
