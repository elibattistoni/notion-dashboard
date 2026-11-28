import { buildFixtures } from "@/lib/prototype/fixtures"
import { formatDateTime, relativeDay, relativeTime, statusCommentText } from "@/lib/prototype/format"
import { applyStatusChange } from "@/lib/prototype/status-change"
import {
  addDays,
  buildListGroups,
  checklistProgress,
  dueSoon,
  highPriority,
  isOverdue,
  matchesFilters,
  NO_FILTERS,
  openBlockers,
  sortTasks,
  statusCounts,
  statusHistory,
} from "@/lib/prototype/tasks"
import type { Task } from "@/lib/prototype/types"

const TODAY = "2026-11-28"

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
    branch: null,
    prLink: null,
    description: [],
    checklist: [],
    comments: [],
    docIds: [],
    lastEdited: "2026-11-27T10:00:00",
    ...t,
  }
}

describe("dates", () => {
  it("adds days across month and year boundaries", () => {
    expect(addDays("2026-11-28", 3)).toBe("2026-12-01")
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02")
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28")
  })

  it("formats like the Notion status comments", () => {
    expect(formatDateTime("2026-11-28T08:05:00")).toBe("28 Nov 2026, 08:05")
    expect(statusCommentText("todo", "in progress", "2026-11-28T08:05:00")).toBe(
      "Status: todo → in progress · 28 Nov 2026, 08:05",
    )
  })

  it("describes relative days and times", () => {
    expect(relativeDay("2026-11-28", TODAY)).toBe("today")
    expect(relativeDay("2026-12-01", TODAY)).toBe("in 3 days")
    expect(relativeDay("2026-11-26", TODAY)).toBe("2 days ago")
    expect(relativeTime(0, 59_000)).toBe("just now")
    expect(relativeTime(0, 5 * 60_000)).toBe("5 min ago")
  })
})

describe("dashboard lists", () => {
  const tasks = [
    task({ id: "overdue", due: "2026-11-25" }),
    task({ id: "today", due: TODAY, status: "in progress" }),
    task({ id: "day7", due: "2026-12-05" }),
    task({ id: "day8", due: "2026-12-06" }),
    task({ id: "done-overdue", due: "2026-11-20", status: "done" }),
    task({ id: "no-due" }),
  ]

  it("due soon = open tasks overdue or due within 7 days, earliest first", () => {
    expect(dueSoon(tasks, TODAY).map(t => t.id)).toEqual(["overdue", "today", "day7"])
  })

  it("only open tasks are overdue", () => {
    expect(isOverdue(tasks[0], TODAY)).toBe(true)
    expect(isOverdue(tasks[4], TODAY)).toBe(false)
    expect(isOverdue(tasks[1], TODAY)).toBe(false)
  })

  it("high priority = open urgent and high tasks, urgent first", () => {
    const list = [
      task({ id: "h", priority: "high" }),
      task({ id: "u", priority: "urgent" }),
      task({ id: "n", priority: "normal" }),
      task({ id: "u-done", priority: "urgent", status: "merged" }),
    ]
    expect(highPriority(list).map(t => t.id)).toEqual(["u", "h"])
  })

  it("counts tasks per status in chart order, without empty statuses", () => {
    expect(statusCounts(tasks)).toEqual([
      { status: "in progress", count: 1 },
      { status: "todo", count: 4 },
      { status: "done", count: 1 },
    ])
  })
})

describe("sorting", () => {
  const list = [
    task({ id: "low-soon", priority: "low", due: "2026-11-29" }),
    task({ id: "urgent-late", priority: "urgent", due: "2026-12-20" }),
    task({ id: "none", priority: null }),
    task({ id: "urgent-soon", priority: "urgent", due: "2026-11-30" }),
  ]

  it("by priority, ties by due date, no priority last", () => {
    expect(sortTasks(list, "priority").map(t => t.id)).toEqual(["urgent-soon", "urgent-late", "low-soon", "none"])
  })

  it("by due date, no due date last", () => {
    expect(sortTasks(list, "due").map(t => t.id)).toEqual(["low-soon", "urgent-soon", "urgent-late", "none"])
  })
})

describe("filters and grouping", () => {
  const list = [
    task({ id: "parent", status: "in progress", release: "R0.1", priority: "high" }),
    task({ id: "child-done", parentId: "parent", status: "done", release: "R0.1" }),
    task({ id: "child-todo", parentId: "parent", status: "todo", release: "R0.2", tags: ["security"] }),
    task({ id: "solo-done", status: "done", release: "R0.2" }),
  ]

  it("ORs values inside a filter and ANDs the filters", () => {
    const f = { ...NO_FILTERS, releases: ["R0.1" as const, "R0.2" as const], tags: ["security" as const] }
    expect(list.filter(t => matchesFilters(t, f)).map(t => t.id)).toEqual(["child-todo"])
  })

  it("nests subtasks under their parent and groups top-level tasks by status", () => {
    const groups = buildListGroups(list, NO_FILTERS, "priority")
    expect(groups.map(g => g.status)).toEqual(["in progress", "done"])
    expect(groups[0].rows[0].children.map(c => c.id)).toEqual(["child-done", "child-todo"])
    expect(groups.flatMap(g => g.rows.map(r => r.task.id))).toEqual(["parent", "solo-done"])
  })

  it("hide done removes done subtasks and done tasks", () => {
    const groups = buildListGroups(list, { ...NO_FILTERS, hideDone: true }, "priority")
    expect(groups.map(g => g.status)).toEqual(["in progress"])
    expect(groups[0].rows[0].children.map(c => c.id)).toEqual(["child-todo"])
  })

  it("keeps a non-matching parent, dimmed, when one of its subtasks matches", () => {
    const groups = buildListGroups(list, { ...NO_FILTERS, tags: ["security"] }, "priority")
    expect(groups).toHaveLength(1)
    expect(groups[0].rows[0]).toMatchObject({ matches: false, task: { id: "parent" } })
    expect(groups[0].rows[0].children.map(c => c.id)).toEqual(["child-todo"])
  })
})

describe("task details", () => {
  it("parses status comments into a newest-first history", () => {
    const t = task({
      id: "t",
      comments: [
        { id: "1", author: "A", created: "", text: "Status: todo → in progress · 20 Nov 2026, 09:00" },
        { id: "2", author: "A", created: "", text: "A normal comment" },
        { id: "3", author: "B", created: "", text: "Status: in progress → done · 21 Nov 2026, 18:10" },
      ],
    })
    expect(statusHistory(t)).toEqual([
      { from: "in progress", to: "done", when: "21 Nov 2026, 18:10", author: "B" },
      { from: "todo", to: "in progress", when: "20 Nov 2026, 09:00", author: "A" },
    ])
  })

  it("counts checklist progress", () => {
    expect(checklistProgress(task({ id: "t" }))).toBeNull()
    expect(
      checklistProgress(
        task({
          id: "t",
          checklist: [
            { text: "a", checked: true },
            { text: "b", checked: false },
          ],
        }),
      ),
    ).toEqual({ done: 1, total: 2 })
  })

  it("is blocked only while a blocker is open", () => {
    const blocker = task({ id: "b", status: "in progress" })
    const doneBlocker = task({ id: "d", status: "merged" })
    const t = task({ id: "t", blockedBy: ["b", "d", "missing"] })
    const byId = new Map([blocker, doneBlocker, t].map(x => [x.id, x]))
    expect(openBlockers(t, byId).map(x => x.id)).toEqual(["b"])
  })
})

describe("fixtures", () => {
  const { tasks, projects, docs } = buildFixtures(TODAY)
  const taskIds = new Set(tasks.map(t => t.id))

  it("only reference tasks, projects and docs that exist", () => {
    const projectIds = new Set(projects.map(p => p.id))
    const docIds = new Set(docs.map(d => d.id))
    for (const t of tasks) {
      expect(projectIds.has(t.projectId)).toBe(true)
      if (t.parentId) expect(taskIds.has(t.parentId)).toBe(true)
      for (const id of [...t.blockedBy, ...t.blocking]) expect(taskIds.has(id)).toBe(true)
      for (const id of t.docIds) expect(docIds.has(id)).toBe(true)
    }
  })

  it("keep Blocked by and Blocking two-way, like the Notion relation", () => {
    const byId = new Map(tasks.map(t => [t.id, t]))
    for (const t of tasks) {
      for (const id of t.blockedBy) expect(byId.get(id)!.blocking).toContain(t.id)
      for (const id of t.blocking) expect(byId.get(id)!.blockedBy).toContain(t.id)
    }
  })

  it("cover every status and have overdue and due-soon rows", () => {
    expect(new Set(tasks.map(t => t.status)).size).toBe(6)
    const soon = dueSoon(tasks, TODAY)
    expect(soon.some(t => isOverdue(t, TODAY))).toBe(true)
    expect(soon.some(t => !isOverdue(t, TODAY))).toBe(true)
  })
})

describe("status changes", () => {
  const NOW = "2026-11-28T10:12:00"

  it("fills Start when a task moves to in progress, and writes the status comment", () => {
    const { task: t, changes } = applyStatusChange(task({ id: "t" }), "in progress", NOW, "A", "c1")
    expect(t).toMatchObject({ status: "in progress", start: NOW, completed: null, lastEdited: NOW })
    expect(t.comments.at(-1)).toEqual({
      id: "c1",
      author: "A",
      created: NOW,
      text: "Status: todo → in progress · 28 Nov 2026, 10:12",
    })
    expect(changes).toEqual([
      { field: "Status", from: "todo", to: "in progress" },
      { field: "Start", from: "—", to: "28 Nov 2026, 10:12" },
    ])
  })

  it("keeps the first Start on a restart", () => {
    const { task: t, changes } = applyStatusChange(
      task({ id: "t", status: "todo", start: "2026-11-20T09:00:00" }),
      "in progress",
      NOW,
      "A",
      "c1",
    )
    expect(t.start).toBe("2026-11-20T09:00:00")
    expect(changes.map(c => c.field)).toEqual(["Status"])
  })

  it("clears Completed when a done task is reopened", () => {
    const { task: t, changes } = applyStatusChange(
      task({ id: "t", status: "merged", completed: "2026-11-22T15:40:00" }),
      "todo",
      NOW,
      "A",
      "c1",
    )
    expect(t).toMatchObject({ status: "todo", completed: null })
    expect(changes).toContainEqual({ field: "Completed", from: "22 Nov 2026, 15:40", to: "—" })
  })

  it("sets Completed when a task moves to a done status", () => {
    const { task: t, changes } = applyStatusChange(
      task({ id: "t", status: "in progress", start: "2026-11-20T09:00:00" }),
      "done",
      NOW,
      "A",
      "c1",
    )
    expect(t).toMatchObject({ status: "done", start: "2026-11-20T09:00:00", completed: NOW })
    expect(changes).toContainEqual({ field: "Completed", from: "—", to: "28 Nov 2026, 10:12" })
  })
})
