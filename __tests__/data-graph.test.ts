import { buildFixtures } from "@/lib/data/fixtures"
import {
  buildProjectGraph,
  DONE_COLUMN,
  edgePath,
  GRAPH,
  graphGeometry,
  NO_MILESTONE,
  OTHER_PROJECTS,
  stronglyConnected,
} from "@/lib/data/graph"
import type { Task } from "@/lib/data/types"

function task(t: Partial<Task> & Pick<Task, "id">): Task {
  return {
    name: t.id,
    projectId: "p",
    status: "todo",
    priority: "normal",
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
    timeSpentMin: null,
    timeSpentPartial: false,
    created: "2026-11-20T09:00:00",
    lastEdited: "2026-11-27T10:00:00",
    ...t,
  }
}

const place = (tasks: Task[], options?: { showClosed?: boolean }) => {
  const graph = buildProjectGraph(tasks, "p", options)
  const at = Object.fromEntries(graph.cards.map(c => [c.task.id, { lane: c.lane, column: c.column, row: c.row }]))
  return { graph, at }
}

describe("buildProjectGraph: cards", () => {
  it("shows only the project's open tasks, without milestones", () => {
    const { graph } = place([
      task({ id: "a" }),
      task({ id: "b", status: "in progress" }),
      task({ id: "c", status: "done" }),
      task({ id: "d", status: "retired" }),
      task({ id: "m", type: "milestone" }),
      task({ id: "x", projectId: "q" }),
    ])
    expect(graph.cards.map(c => c.task.id).sort()).toEqual(["a", "b"])
    expect(graph.hasLinks).toBe(false)
    expect(graph.columns).toBe(1)
  })

  it("has no columns when the project has no open task", () => {
    const { graph } = place([task({ id: "a", status: "done" })])
    expect(graph.cards).toEqual([])
    expect(graph.columns).toBe(0)
    expect(graphGeometry(graph).width).toBe(0)
  })
})

describe("buildProjectGraph: lanes", () => {
  it("puts a task in its nearest milestone above it, through parent tasks", () => {
    const { at } = place([
      task({ id: "m", type: "milestone", name: "M" }),
      task({ id: "parent", parentId: "m" }),
      task({ id: "child", parentId: "parent" }),
    ])
    expect(at.parent.lane).toBe("m")
    expect(at.child.lane).toBe("m")
  })

  it("falls back to a milestone with the same release, open ones first, marked byRelease", () => {
    const { graph, at } = place([
      task({ id: "m-old", type: "milestone", name: "A old", release: "R0.1", status: "done" }),
      task({ id: "m-open", type: "milestone", name: "B open", release: "R0.1" }),
      task({ id: "t", release: "R0.1" }),
      task({ id: "u", release: "R0.2" }),
    ])
    expect(at.t.lane).toBe("m-open")
    expect(graph.cards.find(c => c.task.id === "t")?.byRelease).toBe(true)
    expect(at.u.lane).toBe(NO_MILESTONE)
  })

  it("survives a loop in Parent task", () => {
    const { at } = place([task({ id: "a", parentId: "b" }), task({ id: "b", parentId: "a" })])
    expect(at.a.lane).toBe(NO_MILESTONE)
  })

  it("orders lanes by release, then name, then No milestone and Other projects", () => {
    const { graph } = place([
      task({ id: "m2", type: "milestone", name: "Second", release: "R0.2" }),
      task({ id: "m1b", type: "milestone", name: "Beta", release: "R0.1" }),
      task({ id: "m1a", type: "milestone", name: "Alpha", release: "R0.1" }),
      task({ id: "a", parentId: "m2", blockedBy: ["ext"] }),
      task({ id: "b", parentId: "m1b" }),
      task({ id: "c", parentId: "m1a" }),
      task({ id: "d" }),
      task({ id: "ext", projectId: "q" }),
    ])
    expect(graph.lanes.map(l => l.key)).toEqual(["m1a", "m1b", "m2", NO_MILESTONE, OTHER_PROJECTS])
  })

  it("counts a milestone's sub-tasks and its own open blockers, and leaves out empty lanes", () => {
    const { graph } = place([
      task({ id: "m", type: "milestone", status: "done", blockedBy: ["x", "y"] }),
      task({ id: "n", type: "milestone" }),
      task({ id: "x" }),
      task({ id: "y", status: "done" }),
      task({ id: "s1", parentId: "m" }),
      task({ id: "s2", parentId: "m", status: "done" }),
      task({ id: "s3", parentId: "m", status: "merged" }),
    ])
    const lane = graph.lanes.find(l => l.key === "m")!
    expect(lane.subtasks).toEqual({ closed: 2, total: 3 })
    expect(lane.milestoneBlockers).toBe(1)
    expect(graph.lanes.some(l => l.key === "n")).toBe(false)
  })
})

describe("buildProjectGraph: columns", () => {
  it("places each task after the longest chain of open blockers", () => {
    // a → b → d, a → c, c → d: d waits two steps.
    const { graph, at } = place([
      task({ id: "a" }),
      task({ id: "b", blockedBy: ["a"] }),
      task({ id: "c", blockedBy: ["a"] }),
      task({ id: "d", blockedBy: ["b", "c"] }),
      task({ id: "e" }),
    ])
    expect([at.a.column, at.b.column, at.c.column, at.d.column, at.e.column]).toEqual([0, 1, 1, 2, 0])
    expect(graph.columns).toBe(3)
    expect(graph.hasLinks).toBe(true)
    expect(graph.edges).toHaveLength(4)
  })

  it("lets closed blockers free a task: it is ready, the blocker shows in Done", () => {
    const { graph, at } = place([
      task({ id: "closed", status: "done" }),
      task({ id: "t", blockedBy: ["closed"] }),
      task({ id: "unrelated", status: "done" }),
    ])
    expect(at.t.column).toBe(0)
    expect(at.closed.column).toBe(DONE_COLUMN)
    expect(at.unrelated).toBeUndefined()
    expect(graph.hasDoneColumn).toBe(true)
    expect(graph.edges).toEqual([{ from: "closed", to: "t", closed: true, crossLane: false, loop: false }])
  })

  it("hides closed blockers on request, but still counts them and their links", () => {
    const { graph, at } = place([task({ id: "closed", status: "done" }), task({ id: "t", blockedBy: ["closed"] })], {
      showClosed: false,
    })
    expect(at.closed).toBeUndefined()
    expect(graph.hasDoneColumn).toBe(false)
    expect(graph.closedBlockerCount).toBe(1)
    expect(graph.edges).toEqual([])
    expect(graph.hasLinks).toBe(true)
  })

  it("shows an open blocker of another project in its own lane, counted as column 0", () => {
    const { graph, at } = place([
      task({ id: "ext", projectId: "q", blockedBy: ["far"] }),
      task({ id: "far", projectId: "q" }),
      task({ id: "t", blockedBy: ["ext"] }),
    ])
    expect(at.ext).toEqual({ lane: OTHER_PROJECTS, column: 0, row: 0 })
    expect(at.far).toBeUndefined()
    expect(at.t.column).toBe(1)
    expect(graph.cards.find(c => c.task.id === "ext")?.external).toBe(true)
    expect(graph.edges[0].crossLane).toBe(true)
  })

  it("draws no arrow for a milestone in Blocked by, but keeps a task waiting on an open one out of Ready now", () => {
    const { graph, at } = place([
      task({ id: "m", type: "milestone", name: "M" }),
      task({ id: "done-m", type: "milestone", status: "done" }),
      task({ id: "t", blockedBy: ["m", "missing"] }),
      task({ id: "u", blockedBy: ["done-m"] }),
      task({ id: "v", blockedBy: ["t"] }),
    ])
    expect(at.t.column).toBe(1)
    expect(at.u.column).toBe(0)
    expect(at.v.column).toBe(2)
    expect(graph.cards.find(c => c.task.id === "t")?.milestoneBlockers.map(m => m.name)).toEqual(["M"])
    expect(graph.edges.map(e => `${e.from}>${e.to}`)).toEqual(["t>v"])
  })

  it("says there are links when the only blocker is a milestone or a Blocked by list is partial", () => {
    expect(place([task({ id: "m", type: "milestone" }), task({ id: "t", blockedBy: ["m"] })]).graph.hasLinks).toBe(true)
    expect(place([task({ id: "t", blockedByTruncated: true })]).graph.hasLinks).toBe(true)
    expect(place([task({ id: "t", blockedBy: ["missing"] })]).graph.hasLinks).toBe(false)
  })

  it("keeps a loop with nothing before it out of Ready now", () => {
    const { at } = place([
      task({ id: "a", blockedBy: ["b"] }),
      task({ id: "b", blockedBy: ["a"] }),
      task({ id: "self", blockedBy: ["self"] }),
    ])
    expect([at.a.column, at.b.column, at.self.column]).toEqual([1, 1, 1])
  })

  it("stays fast when many tasks wait on one blocker", () => {
    const n = 10000
    const tasks = [
      task({ id: "root" }),
      ...Array.from({ length: n }, (_, i) => task({ id: `t${i}`, blockedBy: ["root"] })),
    ]
    const started = performance.now()
    const { graph } = place(tasks)
    expect(graph.columns).toBe(2)
    expect(graph.lanes[0].rows).toBe(n)
    expect(performance.now() - started).toBeLessThan(1000)
  })

  it("puts tasks that wait on each other in one column, reports the loop and doesn't hang", () => {
    const { graph, at } = place([
      task({ id: "a", name: "A", blockedBy: ["b"] }),
      task({ id: "b", name: "B", blockedBy: ["a"] }),
      task({ id: "c", blockedBy: ["b"] }),
      task({ id: "self", name: "Self", blockedBy: ["self"] }),
    ])
    expect(at.a.column).toBe(at.b.column)
    expect(at.c.column).toBe(at.a.column + 1)
    expect(graph.loops.map(l => l.map(t => t.name))).toEqual(expect.arrayContaining([["A", "B"], ["Self"]]))
    expect(
      graph.cards
        .filter(c => c.inLoop)
        .map(c => c.task.id)
        .sort(),
    ).toEqual(["a", "b", "self"])
    expect(graph.edges.filter(e => e.loop)).toHaveLength(3)
  })

  it("handles a long chain without recursion", () => {
    const n = 5000
    const tasks = Array.from({ length: n }, (_, i) => task({ id: `t${i}`, blockedBy: i === 0 ? [] : [`t${i - 1}`] }))
    const { graph } = place(tasks)
    expect(graph.columns).toBe(n)
  })
})

describe("buildProjectGraph: rows and order", () => {
  it("stacks a cell in progress first, then by priority, then by name, and lists cards column by column", () => {
    const { graph, at } = place([
      task({ id: "z", name: "Zeta", priority: "urgent" }),
      task({ id: "y", name: "Yak", status: "in progress", priority: "low" }),
      task({ id: "x", name: "Xi", priority: "urgent" }),
      task({ id: "w", name: "Wait", blockedBy: ["x"] }),
    ])
    expect([at.y.row, at.x.row, at.z.row]).toEqual([0, 1, 2])
    expect(graph.lanes[0].rows).toBe(3)
    expect(graph.cards.map(c => c.task.id)).toEqual(["y", "x", "z", "w"])
  })
})

describe("graph geometry", () => {
  it("places columns, lanes and cards from the fixed sizes", () => {
    const { graph } = place([
      task({ id: "m", type: "milestone", release: "R0.1" }),
      task({ id: "closed", status: "done", parentId: "m" }),
      task({ id: "a", parentId: "m", blockedBy: ["closed"] }),
      task({ id: "b", parentId: "m" }),
      task({ id: "c", blockedBy: ["a"] }),
    ])
    const geo = graphGeometry(graph)
    const step = GRAPH.cardWidth + GRAPH.columnGap
    expect(geo.columns.map(c => c.title)).toEqual(["Done", "Ready now", "After 1 step"])
    expect(geo.width).toBe(GRAPH.sidePadding + 3 * GRAPH.cardWidth + 2 * GRAPH.columnGap + GRAPH.endPadding)
    const laneHeight = 2 * GRAPH.lanePadding + 2 * GRAPH.cardHeight + GRAPH.rowGap
    expect(geo.lanes[0]).toEqual({ top: GRAPH.headerHeight, height: laneHeight })
    expect(geo.cards.get("closed")).toEqual({ x: GRAPH.sidePadding, y: GRAPH.headerHeight + GRAPH.lanePadding })
    expect(geo.cards.get("b")).toEqual({
      x: GRAPH.sidePadding + step,
      y: GRAPH.headerHeight + GRAPH.lanePadding + GRAPH.cardHeight + GRAPH.rowGap,
    })
    expect(geo.cards.get("c")?.x).toBe(GRAPH.sidePadding + 2 * step)
    expect(geo.height).toBe(GRAPH.headerHeight + laneHeight + 2 * GRAPH.lanePadding + GRAPH.cardHeight)
  })

  it("gives a lane whose header shows chips room for them", () => {
    const { graph } = place([
      task({ id: "m", type: "milestone", status: "done" }),
      task({ id: "a", parentId: "m" }),
      task({ id: "b" }),
    ])
    expect(graph.lanes.map(l => l.badges)).toEqual([1, 0])
    const geo = graphGeometry(graph)
    expect(geo.lanes[0].height).toBe(GRAPH.laneHeightWithBadges)
    expect(geo.lanes[1].height).toBe(2 * GRAPH.lanePadding + GRAPH.cardHeight)
  })

  it("routes an arrow that skips a column above the cards in between", () => {
    // A → B → C and A → C, all in the first row: A → C must not run through B.
    const { graph } = place([
      task({ id: "a" }),
      task({ id: "b", blockedBy: ["a"] }),
      task({ id: "c", blockedBy: ["a", "b"] }),
    ])
    const geo = graphGeometry(graph)
    const [a, b, c] = ["a", "b", "c"].map(id => geo.cards.get(id)!)
    const direct = edgePath(a, c)
    const above = a.y - GRAPH.rowGap / 2
    expect(above).toBeLessThan(b.y)
    expect(direct).toContain(`L ${c.x - GRAPH.columnGap / 2} ${above}`)
    expect(direct).not.toBe(edgePath(a, b))
    expect(edgePath(a, b)).not.toContain(" L ")
  })

  it("keeps a loop's arrow in the last column inside the graph", () => {
    const { graph } = place([task({ id: "self", blockedBy: ["self"] })])
    const geo = graphGeometry(graph)
    const card = geo.cards.get("self")!
    const xs = edgePath(card, card)
      .split(/[ MCL]+/)
      .filter(Boolean)
      .map(Number)
      .filter((_, i) => i % 2 === 0)
    // A cubic curve never goes past its control points.
    expect(Math.max(...xs)).toBeLessThanOrEqual(geo.width)
  })

  it("draws forward arrows through the gap and loop arrows round the cards", () => {
    expect(edgePath({ x: 0, y: 0 }, { x: 296, y: 0 })).toBe(`M 232 42 C 264 42 264 42 296 42`)
    expect(edgePath({ x: 0, y: 0 }, { x: 0, y: 0 })).toMatch(/^M 232 42 C .* L 0 \d+ C .* 0 42$/)
  })
})

describe("stronglyConnected", () => {
  it("lists a group after the groups it reaches", () => {
    const groups = stronglyConnected(
      ["a", "b", "c"],
      new Map([
        ["a", ["b"]],
        ["b", ["c"]],
      ]),
    )
    expect(groups).toEqual([["c"], ["b"], ["a"]])
  })
})

describe("demo fixtures", () => {
  it("draw a graph for every project without loops", () => {
    const { workspace } = buildFixtures("2026-11-28")
    for (const project of workspace.projects) {
      const graph = buildProjectGraph(workspace.tasks, project.id)
      expect(graph.loops).toEqual([])
    }
  })
})
