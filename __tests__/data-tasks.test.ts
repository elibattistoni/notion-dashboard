import { buildFixtures } from "@/lib/data/fixtures"
import {
  formatDateTime,
  formatMinutes,
  relativeDay,
  relativeTime,
  statusCommentText,
  timeOrDateTime,
} from "@/lib/data/format"
import {
  addDays,
  buildListGroups,
  checklistProgress,
  discussionComments,
  dueSoon,
  groupByArea,
  highPriority,
  isOverdue,
  linkify,
  matchesFilters,
  NO_FILTERS,
  openBlockers,
  sortTasks,
  statusCounts,
  statusHistory,
} from "@/lib/data/tasks"
import type { Project, RichSpan, Task } from "@/lib/data/types"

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

describe("formatMinutes", () => {
  it("writes tracked time as Notion's Time spent does", () => {
    expect(formatMinutes(0)).toBe("0 min")
    expect(formatMinutes(45)).toBe("45 min")
    expect(formatMinutes(60)).toBe("1 h")
    expect(formatMinutes(130)).toBe("2 h 10 min")
    expect(formatMinutes(1501)).toBe("25 h 1 min")
  })
})

describe("dates", () => {
  it("adds days across month and year boundaries", () => {
    expect(addDays("2026-11-28", 3)).toBe("2026-12-01")
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02")
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28")
  })

  it("formats like the Notion status comments", () => {
    expect(formatDateTime("2026-11-28T08:05:00")).toBe("28 Nov 2026, 08:05")
    // A Notion date without a time (e.g. a Start set by hand) shows no time.
    expect(formatDateTime("2026-11-28")).toBe("28 Nov 2026")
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

  it("gives only the time for today, the date too for an earlier day", () => {
    const at = new Date(2026, 10, 30, 18, 6).getTime() // local time
    expect(timeOrDateTime(at, new Date(2026, 10, 30, 23, 59).getTime())).toBe("18:06")
    expect(timeOrDateTime(at, new Date(2026, 11, 1, 0, 1).getTime())).toBe("30 Nov 2026, 18:06")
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

  it("by creation date, newest first, ties by priority", () => {
    const created = [
      task({ id: "old", created: "2026-11-01T09:00:00" }),
      task({ id: "new-low", priority: "low", created: "2026-11-20T09:00:00" }),
      task({ id: "new-high", priority: "high", created: "2026-11-20T09:00:00" }),
    ]
    expect(sortTasks(created, "created").map(t => t.id)).toEqual(["new-high", "new-low", "old"])
    // Turned around: the date only, not the priority that decides between equal dates.
    expect(sortTasks(created, "created", "ascending").map(t => t.id)).toEqual(["old", "new-high", "new-low"])
  })

  it("the other way round, tasks without a value still last", () => {
    expect(sortTasks(list, "priority", "ascending").map(t => t.id)).toEqual([
      "low-soon",
      "urgent-soon",
      "urgent-late",
      "none",
    ])
    expect(sortTasks(list, "due", "descending").map(t => t.id)).toEqual([
      "urgent-late",
      "urgent-soon",
      "low-soon",
      "none",
    ])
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

describe("linkify", () => {
  it("turns bare URLs into links and leaves trailing punctuation outside", () => {
    expect(linkify([{ text: "Notes: https://example.com/a/b. More at (http://x.test/q?y=1)." }])).toEqual([
      { text: "Notes: " },
      { text: "https://example.com/a/b", href: "https://example.com/a/b" },
      { text: ". More at (" },
      { text: "http://x.test/q?y=1", href: "http://x.test/q?y=1" },
      { text: ")." },
    ])
  })

  it("keeps a ) that closes a ( inside the URL, and drops the sentence's punctuation", () => {
    expect(linkify([{ text: "See https://example.com/Guide_(software). Or (https://a.test/x_(y))!" }])).toEqual([
      { text: "See " },
      { text: "https://example.com/Guide_(software)", href: "https://example.com/Guide_(software)" },
      { text: ". Or (" },
      { text: "https://a.test/x_(y)", href: "https://a.test/x_(y)" },
      { text: ")!" },
    ])
    expect(linkify([{ text: "just https:// here" }])).toEqual([{ text: "just https:// here" }])
  })

  it("pairs brackets in order and links short hosts", () => {
    const url = "https://example.com/)/Guide_(software)"
    expect(linkify([{ text: `${url}.` }])).toEqual([{ text: url, href: url }, { text: "." }])
    expect(linkify([{ text: "on http://a now" }])).toEqual([
      { text: "on " },
      { text: "http://a", href: "http://a" },
      { text: " now" },
    ])
  })

  it("keeps existing links, code and text without URLs as they are", () => {
    const spans = [
      { text: "https://a.test", href: "https://b.test" },
      { text: "https://c.test", code: true as const },
      { text: "no link", bold: true as const },
    ]
    expect(linkify(spans)).toEqual(spans)
  })
})

describe("task details", () => {
  it("parses status comments into a newest-first history", () => {
    const t = {
      comments: [
        { id: "1", author: "A", created: "", text: "Status: todo → in progress · 20 Nov 2026, 09:00", rich: [] },
        { id: "2", author: "A", created: "", text: "A normal comment", rich: [] },
        { id: "3", author: "B", created: "", text: "Status: in progress → done · 21 Nov 2026, 18:10", rich: [] },
      ],
    }
    expect(statusHistory(t)).toEqual([
      { from: "in progress", to: "done", when: "21 Nov 2026, 18:10", author: "B" },
      { from: "todo", to: "in progress", when: "20 Nov 2026, 09:00", author: "A" },
    ])
  })

  const comment = (id: string, text: string, rich: RichSpan[] = [{ text }]) => ({
    id,
    author: "A",
    created: "2026-03-03T09:05:00",
    text,
    rich,
  })

  it("reads status dates with a time-zone label, an offset or no time", () => {
    const t = {
      comments: [
        comment("1", "Status: todo → in progress · 3 Mar 2026, 09:05 CET"),
        comment("2", "Status: in progress → done · 14 Jul 2026, 18:10 CEST"),
        comment("3", "Status: done → merged · 15 Jul 2026, 07:00 +02:00"),
        comment("4", "Status: merged → released · 16 Jul 2026, 7:00 UTC+2"),
        comment("5", "Status: released → retired · 17 Jul 2026"),
      ],
    }
    expect(statusHistory(t).map(c => c.when)).toEqual([
      "17 Jul 2026",
      "16 Jul 2026, 7:00 UTC+2",
      "15 Jul 2026, 07:00 +02:00",
      "14 Jul 2026, 18:10 CEST",
      "3 Mar 2026, 09:05 CET",
    ])
    expect(discussionComments(t)).toEqual([])
  })

  it("splits the text after a status comment's date into a comment of its own", () => {
    const text = "Status: in progress → merged · 3 Mar 2026, 09:05 CET · PR #12 merged · Notes updated: example"
    const t = {
      comments: [
        comment("1", text, [
          { text: "Status: in progress → merged · 3 Mar 2026, 09:05 CET · " },
          { text: "PR #12", href: "https://example.test/pr/12" },
          { text: " merged · Notes updated: example" },
        ]),
      ],
    }
    expect(statusHistory(t)).toEqual([
      { from: "in progress", to: "merged", when: "3 Mar 2026, 09:05 CET", author: "A" },
    ])
    expect(discussionComments(t)).toEqual([
      {
        id: "1-rest",
        author: "A",
        created: "2026-03-03T09:05:00",
        text: "PR #12 merged · Notes updated: example",
        rich: [{ text: "PR #12", href: "https://example.test/pr/12" }, { text: " merged · Notes updated: example" }],
      },
    ])
  })

  it("keeps a status comment without a recognised date as a plain comment", () => {
    const t = {
      comments: [
        comment("1", "Status: todo → in progress · sometime last week"),
        comment("2", "Status: todo → in progress"),
        comment("3", "PR opened: PR #12 · Notes updated: example"),
        comment("4", "Status: todo → done · sometime last week · 3 Mar 2026"),
        comment("5", "Status: todo → done\nReviewed with the team · 3 Mar 2026"),
      ],
    }
    expect(statusHistory(t)).toEqual([])
    expect(discussionComments(t).map(c => c.id)).toEqual(["1", "2", "3", "4", "5"])
  })

  it("counts checklist progress", () => {
    expect(checklistProgress([])).toBeNull()
    expect(
      checklistProgress([
        { text: "a", checked: true },
        { text: "b", checked: false },
      ]),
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
  const {
    workspace: { tasks, projects, docs },
    contents,
  } = buildFixtures(TODAY)
  const taskIds = new Set(tasks.map(t => t.id))

  it("have content for every task, and checklist progress that matches it", () => {
    for (const t of tasks) {
      expect(contents[t.id]).toBeDefined()
      expect(t.checklistProgress).toEqual(checklistProgress(contents[t.id].checklist))
    }
    expect(tasks.some(t => t.checklistProgress !== null)).toBe(true)
  })

  it("only reference tasks and projects that exist (docs too)", () => {
    const projectIds = new Set(projects.map(p => p.id))
    for (const t of tasks) {
      expect(t.projectId !== null && projectIds.has(t.projectId)).toBe(true)
      if (t.parentId) expect(taskIds.has(t.parentId)).toBe(true)
      for (const id of [...t.blockedBy, ...t.blocking]) expect(taskIds.has(id)).toBe(true)
    }
    for (const d of docs) expect(d.projectId !== null && projectIds.has(d.projectId)).toBe(true)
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

describe("groupByArea", () => {
  const project = (id: string, area: Project["area"]): Project => ({ id, name: id, area, type: null, stage: null })

  it("groups by Area in the Notion order, projects without an area last", () => {
    const groups = groupByArea([
      project("a", null),
      project("b", "AI & GitHub"),
      project("c", "Portfolio"),
      project("d", "Portfolio"),
    ])
    expect(groups.map(g => [g.label, g.projects.map(p => p.id)])).toEqual([
      ["Portfolio", ["c", "d"]],
      ["AI & GitHub", ["b"]],
      ["No area", ["a"]],
    ])
  })

  it("shows one list without a heading when no project has an area", () => {
    expect(groupByArea([project("a", null)])).toEqual([{ area: null, label: null, projects: [project("a", null)] }])
    expect(groupByArea([])).toEqual([])
  })
})
