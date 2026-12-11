// Made-up data for the demo source. Nothing here comes from Notion (AGENTS.md: no real content in
// fixtures). Dates are relative to "today", so the overdue and due-soon lists always have rows.

import { statusCommentText } from "./format"
import { addDays, checklistOf, checklistProgress } from "./tasks"
import type {
  BodyBlock,
  ChecklistItem,
  Comment,
  Doc,
  DocContent,
  Project,
  RichSpan,
  Task,
  TaskContent,
  TimeEntry,
  TimeSource,
  Workspace,
} from "./types"

/**
 * A task as written below: properties and content together, split by buildFixtures. Most tasks give
 * their body as plain paragraphs and a checklist (drawn in that order); a task can give a full `body`.
 */
type FixtureTask = Omit<Task, "checklistProgress" | "timeSpentMin" | "timeSpentPartial"> &
  Pick<TaskContent, "comments"> & { description: string[]; checklist: ChecklistItem[]; body?: BodyBlock[] }

/** Plain text as rich text. */
const plain = (text: string): RichSpan[] => [{ text }]

// Doc bodies are written with these: a heading, a paragraph, a list item, a table row.
const h = (level: 1 | 2 | 3 | 4, text: string): BodyBlock => ({
  kind: "heading",
  level,
  text: plain(text),
  children: [],
})
const p = (text: string): BodyBlock => ({ kind: "paragraph", text: plain(text), children: [] })
const li = (text: string): BodyBlock => ({ kind: "bulleted", text: plain(text), children: [] })
const row = (...cells: string[]): RichSpan[][] => cells.map(plain)

/**
 * Made-up doc bodies by doc id. The garden brief uses every kind of block a doc window draws,
 * including the lines for an image, an embed and a sub-page (without links: the demo has no Notion
 * pages).
 */
function docBodies(): Record<string, BodyBlock[]> {
  return {
    "d-garden-brief": [
      h(1, "Why"),
      {
        kind: "paragraph",
        text: [
          { text: "Plan what to sow and when, for a small garden on a " },
          { text: "balcony", color: "green" },
          { text: " and two raised beds. " },
          { text: "The calendar comes first; everything else waits for it.", color: "yellow_background" },
        ],
        children: [],
      },
      h(2, "Goals"),
      li("A planting calendar for the year, by month."),
      li("Reminders for watering on hot days."),
      li("A seed list shared with the family."),
      h(2, "Decisions so far"),
      {
        kind: "table",
        columnHeader: true,
        rowHeader: false,
        rows: [
          row("Topic", "Decision", "Why"),
          row("Data", "One list of plants, each with sowing months", "Easy to edit by hand"),
          row("Reminders", "A weekly summary, not one per plant", "Fewer notifications"),
        ],
      },
      { kind: "inNotion", what: "image" },
      h(3, "Raised beds"),
      {
        kind: "callout",
        text: plain("Bed A gets the morning sun; bed B is in the shade after 3 pm."),
        children: [],
        color: "blue_background",
      },
      h(4, "Measurements"),
      p("Each bed is 120 × 80 cm and 40 cm deep."),
      { kind: "inNotion", what: "embed" },
      {
        kind: "toggle",
        text: plain("Ideas for later"),
        children: [li("Track the harvest by weight."), li("Photos of each bed, once a month.")],
      },
      { kind: "divider" },
      { kind: "inNotion", what: "sub-page", title: "Seed list" },
    ],
    "d-garden-spec": [
      h(2, "Calendar view"),
      p("One row per plant, one column per month. A cell is filled when the plant can be sown that month."),
      h(3, "Rules"),
      li("Months follow the local season: the year starts in March."),
      li("A plant without sowing months is listed at the end, greyed out."),
      { kind: "code", code: "sow: [3, 4, 5]\nharvest: [7, 8]", language: "yaml" },
    ],
    "d-garden-log": [
      p("One entry per decision, newest last."),
      h(3, "Store the plant list as a JSON file"),
      p("A database is more than the app needs; a file is easy to back up and to read in a diff."),
      h(3, "No accounts"),
      p("The app runs on one device; sharing happens by exporting the seed list."),
    ],
    "d-garden-review": [
      h(2, "Findings"),
      li("Dependencies: no known vulnerabilities in the lock file."),
      li("The export file can contain notes: it stays on the device unless shared."),
      h(2, "Next review"),
      p("After the reminders feature is merged."),
    ],
    "d-recipes-brief": [
      h(2, "Why"),
      p("Keep family recipes in one place, searchable by ingredient."),
      h(2, "Scope"),
      li("In: import, search, a shopping list."),
      li("Out for now: meal plans, nutrition data."),
    ],
    "d-recipes-notes": [
      p("Notes on the import format, from three recipe sites tried so far."),
      {
        kind: "table",
        columnHeader: true,
        rowHeader: true,
        rows: [
          row("Site", "Format", "Notes"),
          row("Site A", "JSON-LD", "Clean"),
          row("Site B", "HTML only", "Needs a parser"),
        ],
      },
    ],
    "d-bakery-plan": [
      h(2, "Launch week"),
      { kind: "todo", text: plain("Final check of the opening hours"), checked: true, children: [] },
      { kind: "todo", text: plain("Photos of the new pastries"), checked: false, children: [] },
      { kind: "todo", text: plain("Announce the site on social media"), checked: false, children: [] },
    ],
    "d-bakery-brief": [
      h(2, "The client"),
      p("A neighbourhood bakery that wants opening hours, a menu and a map on one page."),
      h(2, "Must have"),
      li("Works well on phones."),
      li("The menu is easy for the owner to update."),
    ],
  }
}

export interface Fixtures {
  workspace: Workspace
  /** Body and comments by task id. */
  contents: Record<string, TaskContent>
  /** Body by doc id. */
  docContents: Record<string, DocContent>
  /** Time log entries by task id, newest first; a task without any is left out. */
  timeLogs: Record<string, TimeEntry[]>
}

export function buildFixtures(today: string): Fixtures {
  const day = (offset: number) => addDays(today, offset)
  const at = (offset: number, time: string) => `${day(offset)}T${time}:00`

  let commentSeq = 0
  const comment = (offset: number, time: string, text: string, author = "Elisa"): Comment => ({
    id: `c${++commentSeq}`,
    author,
    created: at(offset, time),
    text,
    rich: plain(text),
  })
  const statusComment = (offset: number, time: string, from: string, to: string) =>
    comment(offset, time, statusCommentText(from, to, at(offset, time)))

  // One task created per day, in the order below, all before the oldest comment and time entry.
  let taskSeq = 0
  const task = (t: Partial<FixtureTask> & Pick<FixtureTask, "id" | "name" | "projectId">): FixtureTask => ({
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
    description: [],
    checklist: [],
    comments: [],
    created: at(-60 + taskSeq++, "09:30"),
    lastEdited: at(-3, "10:00"),
    ...t,
  })

  const projects: Project[] = [
    { id: "garden", name: "Garden Planner", area: "Portfolio", type: "Personal", stage: "active" },
    { id: "recipes", name: "Recipe Box", area: "Portfolio", type: "Personal", stage: "active" },
    { id: "bakery", name: "Bakery website", area: "Freelance", type: "Client", stage: "active" },
    { id: "homelab", name: "Home lab", area: "AI & GitHub", type: "Personal", stage: "backlog" },
  ]

  const docs: Doc[] = [
    { id: "d-garden-brief", name: "Project brief", projectId: "garden", type: "Brief", lastEdited: at(-1, "18:20") },
    {
      id: "d-garden-spec",
      name: "Planting calendar spec",
      projectId: "garden",
      type: "Spec",
      lastEdited: at(-4, "11:05"),
    },
    {
      id: "d-garden-log",
      name: "Decision log",
      projectId: "garden",
      type: "Decision log",
      lastEdited: at(-6, "09:40"),
    },
    {
      id: "d-garden-review",
      name: "Security review, November",
      projectId: "garden",
      type: "Review",
      lastEdited: at(-9, "16:00"),
    },
    { id: "d-recipes-brief", name: "Project brief", projectId: "recipes", type: "Brief", lastEdited: at(-12, "14:30") },
    {
      id: "d-recipes-notes",
      name: "Import format notes",
      projectId: "recipes",
      type: "Notes",
      lastEdited: at(-2, "08:15"),
    },
    { id: "d-bakery-plan", name: "Launch plan", projectId: "bakery", type: "Plan", lastEdited: at(-1, "12:00") },
    { id: "d-bakery-brief", name: "Client brief", projectId: "bakery", type: "Brief", lastEdited: at(-20, "10:10") },
    // Home lab has no docs, to show the empty Docs tab.
  ]

  const tasks: FixtureTask[] = [
    // Garden Planner: the busiest project, with subtasks, dependencies and every status.
    task({
      id: "g1",
      name: "Planting calendar view",
      projectId: "garden",
      status: "in progress",
      priority: "high",
      release: "R0.1",
      due: day(2),
      start: at(-4, "09:10"),
      branch: "feat/planting-calendar",
      prLink: "https://github.com/example/garden-planner/pull/14",
      // A full body, so the demo shows every kind of block the task window draws.
      body: [
        {
          kind: "paragraph",
          text: [
            { text: "Show each plant's " },
            { text: "sowing and harvest windows", bold: true },
            { text: " on a month grid, so " },
            { text: "the next two weeks of work", color: "yellow_background" },
            { text: " are visible " },
            { text: "at a glance", color: "red" },
            { text: "." },
          ],
          children: [],
        },
        { kind: "heading", level: 2, text: plain("Data"), children: [] },
        {
          kind: "bulleted",
          text: [{ text: "Plants from the " }, { text: "plant catalogue", href: "https://example.com/catalogue" }],
          children: [{ kind: "bulleted", text: plain("Sowing and harvest months per variety"), children: [] }],
        },
        {
          kind: "bulleted",
          text: [{ text: "Frost dates from " }, { text: "settings.frost", code: true }],
          children: [],
        },
        {
          kind: "table",
          columnHeader: true,
          rowHeader: false,
          rows: [
            [plain("Window"), plain("Colour")],
            [plain("Sowing"), plain("Green")],
            [plain("Harvest"), plain("Amber")],
          ],
        },
        { kind: "heading", level: 2, text: plain("Steps"), children: [] },
        { kind: "todo", text: plain("Month grid layout"), checked: true, children: [] },
        { kind: "todo", text: plain("Sowing and harvest bars"), checked: true, children: [] },
        { kind: "todo", text: plain("Frost date markers"), checked: true, children: [] },
        { kind: "todo", text: plain("Empty state for a new garden"), checked: false, children: [] },
        { kind: "todo", text: plain("Print styles"), checked: false, children: [] },
        { kind: "code", code: "const weeks = monthGrid(year, month)", language: "typescript" },
      ],
      comments: [
        statusComment(-4, "09:10", "todo", "in progress"),
        comment(-3, "17:45", "Month grid works; bars overlap when two windows share a week. Stacking them for now."),
        comment(-1, "11:20", "Opened the PR. Print styles can move to a follow-up if needed.", "Scorcio"),
      ],
      blocking: ["g4"],
      lastEdited: at(-1, "11:20"),
    }),
    task({
      id: "g1a",
      name: "Month grid component",
      projectId: "garden",
      parentId: "g1",
      status: "done",
      priority: "high",
      release: "R0.1",
      completed: at(-2, "16:30"),
      comments: [statusComment(-3, "10:00", "todo", "in progress"), statusComment(-2, "16:30", "in progress", "done")],
      blocking: ["g1c"],
    }),
    task({
      id: "g1b",
      name: "Frost date markers",
      projectId: "garden",
      parentId: "g1",
      status: "in progress",
      priority: "normal",
      release: "R0.1",
      due: day(1),
      comments: [statusComment(-1, "09:00", "todo", "in progress")],
      blocking: ["g12"],
    }),
    task({
      id: "g1c",
      name: "Print styles for the calendar",
      projectId: "garden",
      parentId: "g1",
      status: "todo",
      priority: "low",
      release: "R0.1",
      blockedBy: ["g1a"],
    }),
    task({
      id: "g2",
      name: "Fix watering reminders sent twice",
      projectId: "garden",
      type: "bug",
      status: "todo",
      priority: "urgent",
      release: "R0.1",
      due: day(-2),
      description: ["Two reminders arrive for the same bed when the schedule crosses midnight."],
      checklist: [
        { text: "Reproduce with a schedule at 23:30", checked: true },
        { text: "Write a failing test", checked: false },
        { text: "Fix the date comparison", checked: false },
      ],
      comments: [comment(-3, "08:05", "Seen again this morning: two reminders at 23:30 and 00:00.")],
    }),
    task({
      id: "g3",
      name: "Store the API key for the weather service in the Keychain",
      projectId: "garden",
      status: "todo",
      priority: "high",
      release: "R0.1",
      tags: ["security"],
      due: day(5),
      checklist: [
        { text: "Read the key from the Keychain", checked: false },
        { text: "Remove it from the example config", checked: false },
      ],
      blocking: ["g4", "g11"],
    }),
    task({
      id: "g4",
      name: "Rain forecast on the dashboard",
      projectId: "garden",
      status: "todo",
      priority: "normal",
      release: "R0.2",
      due: day(9),
      blockedBy: ["g1", "g3", "g11"],
      description: ["Skip watering reminders when more than 5 mm of rain is forecast."],
    }),
    task({
      id: "g10",
      name: "Weather release: R0.2",
      projectId: "garden",
      type: "milestone",
      status: "todo",
      release: "R0.2",
      priority: null,
    }),
    task({
      id: "g11",
      name: "Weather service client",
      projectId: "garden",
      parentId: "g10",
      status: "todo",
      priority: "normal",
      release: "R0.2",
      blockedBy: ["g3"],
      blocking: ["g4", "g12"],
    }),
    task({
      id: "g12",
      name: "Frost alerts on the phone",
      projectId: "garden",
      parentId: "g10",
      status: "todo",
      priority: "high",
      release: "R0.2",
      blockedBy: ["g11", "g1b"],
    }),
    task({
      id: "g5",
      name: "Plant catalogue import",
      projectId: "garden",
      status: "merged",
      priority: "normal",
      release: "R0.0",
      completed: at(-6, "15:40"),
      branch: "feat/catalogue-import",
      prLink: "https://github.com/example/garden-planner/pull/9",
      comments: [
        statusComment(-10, "09:00", "todo", "in progress"),
        statusComment(-7, "18:10", "in progress", "done"),
        statusComment(-6, "15:40", "done", "merged"),
      ],
    }),
    task({
      id: "g6",
      name: "First release: R0.0",
      projectId: "garden",
      type: "milestone",
      status: "released",
      release: "R0.0",
      priority: null,
      completed: at(-5, "10:00"),
    }),
    task({
      id: "g7",
      name: "Learn the CSS anchor positioning API",
      projectId: "garden",
      status: "todo",
      priority: "low",
      release: "Later",
      tags: ["learning"],
    }),
    task({
      id: "g8",
      name: "Hand-drawn garden map",
      projectId: "garden",
      status: "retired",
      priority: "low",
      release: "Later",
      description: ["Replaced by the planting calendar."],
      comments: [statusComment(-8, "12:00", "todo", "retired")],
    }),
    task({
      id: "g9",
      name: "Seed inventory list",
      projectId: "garden",
      status: "done",
      priority: "normal",
      release: "R0.1",
      completed: at(-1, "19:05"),
      checklist: [
        { text: "List view", checked: true },
        { text: "Low-stock badge", checked: true },
      ],
    }),

    // Recipe Box: smaller, some overdue work.
    task({
      id: "r1",
      name: "Import recipes from a JSON export",
      projectId: "recipes",
      status: "in progress",
      priority: "high",
      release: "R0.1",
      due: day(-1),
      start: at(-5, "14:00"),
      branch: "feat/json-import",
      checklist: [
        { text: "Parse the export", checked: true },
        { text: "Map units", checked: false },
        { text: "Skip duplicates", checked: false },
        { text: "Import report", checked: false },
      ],
      comments: [statusComment(-5, "14:00", "todo", "in progress")],
      blocking: ["r2"],
    }),
    task({
      id: "r2",
      name: "Shopping list from a week of meals",
      projectId: "recipes",
      status: "todo",
      priority: "normal",
      release: "R0.2",
      due: day(6),
      blockedBy: ["r1"],
    }),
    task({
      id: "r3",
      name: "Unit conversion rounds 1/3 cup wrong",
      projectId: "recipes",
      type: "bug",
      status: "todo",
      priority: "high",
      release: "R0.1",
      due: day(3),
    }),
    task({
      id: "r4",
      name: "Recipe photos",
      projectId: "recipes",
      status: "todo",
      priority: "low",
      release: "Later",
    }),
    task({
      id: "r5",
      name: "Search by ingredient",
      projectId: "recipes",
      status: "done",
      priority: "normal",
      release: "R0.1",
      completed: at(-3, "17:00"),
    }),

    // Bakery website: a client project close to launch.
    task({
      id: "b1",
      name: "Launch the new website",
      projectId: "bakery",
      type: "milestone",
      status: "todo",
      priority: "urgent",
      release: "R1.0",
      due: day(4),
      blockedBy: ["b2", "b3"],
    }),
    task({
      id: "b2",
      name: "Opening hours page",
      projectId: "bakery",
      status: "in progress",
      priority: "high",
      release: "R1.0",
      due: day(0),
      start: at(-2, "10:30"),
      branch: "feat/opening-hours",
      prLink: "https://github.com/example/bakery-site/pull/31",
      checklist: [
        { text: "Weekly hours table", checked: true },
        { text: "Holiday closures", checked: true },
        { text: "Copy approved by the client", checked: false },
      ],
      comments: [
        statusComment(-2, "10:30", "todo", "in progress"),
        comment(-1, "15:15", "Waiting for the holiday dates from the client."),
      ],
      blocking: ["b1"],
    }),
    task({
      id: "b3",
      name: "Set up DMARC for the contact form domain",
      projectId: "bakery",
      status: "todo",
      priority: "high",
      release: "R1.0",
      tags: ["security"],
      due: day(-4),
      blocking: ["b1"],
    }),
    task({
      id: "b4",
      name: "Menu page with allergens",
      projectId: "bakery",
      status: "merged",
      priority: "normal",
      release: "R1.0",
      completed: at(-2, "12:45"),
      prLink: "https://github.com/example/bakery-site/pull/28",
    }),
    task({
      id: "b4a",
      name: "Allergen icons",
      projectId: "bakery",
      parentId: "b4",
      status: "done",
      priority: "normal",
      release: "R1.0",
    }),
    task({
      id: "b4b",
      name: "Print-friendly menu",
      projectId: "bakery",
      parentId: "b4",
      status: "todo",
      priority: "low",
      release: "R1.0",
      due: day(7),
    }),
    task({
      id: "b5",
      name: "Photo gallery",
      projectId: "bakery",
      status: "done",
      priority: "normal",
      release: "R1.0",
      completed: at(-1, "09:30"),
    }),

    // Home lab: a quiet project with no docs.
    task({
      id: "h1",
      name: "Back up the NAS to an external disk",
      projectId: "homelab",
      status: "todo",
      priority: "normal",
      tags: ["security"],
      due: day(12),
      checklist: [
        { text: "Buy the disk", checked: true },
        { text: "Schedule the weekly job", checked: false },
      ],
    }),
    task({
      id: "h2",
      name: "Read about WireGuard",
      projectId: "homelab",
      status: "todo",
      priority: "low",
      tags: ["learning"],
    }),
  ]

  // Time log entries: a few stretches of work on the busier tasks, as the agents and Elisa log them.
  let entrySeq = 0
  const entry = (offset: number, time: string, minutes: number, source: TimeSource): TimeEntry => ({
    id: `e${++entrySeq}`,
    start: at(offset, time),
    minutes,
    source,
  })
  const timeLogs: Record<string, TimeEntry[]> = {
    g1: [
      entry(0, "08:40", 35, "Claude"),
      entry(-1, "14:05", 95, "Claude"),
      entry(-2, "10:20", 50, "Codex"),
      entry(-4, "09:10", 45, "manual"),
    ],
    g1a: [entry(-2, "15:10", 70, "Claude")],
    g5: [entry(-6, "13:00", 120, "Claude"), entry(-7, "16:30", 25, "Codex")],
    r1: [entry(-1, "20:15", 40, "manual"), entry(-5, "14:00", 65, "Claude")],
    b2: [entry(-2, "10:30", 150, "Claude")],
    b4: [entry(-2, "11:00", 85, "Claude"), entry(-3, "09:15", 30, "Codex")],
  }

  const contents: Record<string, TaskContent> = {}
  const rows = tasks.map(({ description, checklist: items, body: fullBody, comments, ...props }): Task => {
    const body: BodyBlock[] = fullBody ?? [
      ...description.map((p): BodyBlock => ({ kind: "paragraph", text: plain(p), children: [] })),
      ...items.map((c): BodyBlock => ({ kind: "todo", text: plain(c.text), checked: c.checked, children: [] })),
    ]
    const checklist = checklistOf(body)
    contents[props.id] = {
      body,
      checklist,
      comments,
      bodyTruncated: false,
      bodyReadFailed: false,
      commentsTruncated: false,
    }
    const timeSpentMin = (timeLogs[props.id] ?? []).reduce((sum, e) => sum + (e.minutes ?? 0), 0)
    return { ...props, checklistProgress: checklistProgress(checklist), timeSpentMin, timeSpentPartial: false }
  })
  const bodies = docBodies()
  const docContents: Record<string, DocContent> = Object.fromEntries(
    docs.map(d => [d.id, { body: bodies[d.id] ?? [], bodyTruncated: false, bodyReadFailed: false }]),
  )
  return { workspace: { projects, tasks: rows, docs }, contents, docContents, timeLogs }
}
