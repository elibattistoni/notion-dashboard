/** @jest-environment node */
import { APIErrorCode, APIResponseError } from "@notionhq/client"
import { readWithNotion } from "@/lib/notion/client"
import { currentReadSignal } from "@/lib/notion/read-signal"
import {
  DOC_LIMITS,
  DocCache,
  isDocPage,
  isTaskPage,
  loadChildren,
  loadDocContent,
  loadTaskComments,
  loadTaskContent,
  mapBlocks,
  mapComments,
  MAX_CHILD_LISTS,
  MAX_DEPTH,
  MAX_PAGES,
  NESTED_BUDGET_MS,
  safeHref,
  type BlockLike,
} from "@/lib/notion/content"
import { compactId, DOCUMENTS_DS, isCompactId, TASK_STATUS_PROPERTY_ID, TASKS_DS } from "@/lib/notion/ids"
import { createPacer, QUERY_INTERVAL_MS, type Pacer } from "@/lib/notion/pacing"
import { discussionComments } from "@/lib/data/tasks"
import { notionErrorResponse } from "@/lib/notion/api"
import { NotionTokenError } from "@/lib/notion/token"
import {
  completeRelations,
  MAX_RELATION_REQUESTS,
  type NotionRead,
  readRelation,
  localDate,
  mapDoc,
  mapProject,
  mapTask,
  queryAll,
  readWorkspace,
  titleOf,
  type PageLike,
} from "@/lib/notion/workspace"
import { toLocalISO } from "@/lib/data/format"

jest.mock("@/lib/notion/client", () => ({ readWithNotion: jest.fn() }))
// Queries start right away in these tests; the pacing has its own tests below.
jest.mock("@/lib/notion/pacing", () => ({
  ...jest.requireActual("@/lib/notion/pacing"),
  paceQuery: (call: () => Promise<unknown>) => call(),
  paceBlockRead: (call: () => Promise<unknown>) => call(),
}))
const mockedRead = jest.mocked(readWithNotion) as unknown as jest.Mock<
  Promise<unknown>,
  [(notion: unknown) => Promise<unknown>]
>

// Made-up rows in the shape the Notion API returns (AGENTS.md: no real Notion content in tests).
const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`
const text = (s: string) => [{ plain_text: s }]
const rel = (...ids: number[]) => ({ type: "relation", relation: ids.map(i => ({ id: ID(i) })) })
const select = (name: string | null) => ({ type: "select", select: name === null ? null : { name } })
const date = (start: string | null) => ({ type: "date", date: start === null ? null : { start } })

function taskPage(properties: PageLike["properties"] = {}): PageLike {
  return {
    id: ID(1),
    created_time: "2026-11-20T08:30:00.000Z",
    last_edited_time: "2026-11-28T10:04:00.000Z",
    properties: {
      Name: { type: "title", title: text("Water the tomatoes") },
      Status: { id: TASK_STATUS_PROPERTY_ID, type: "status", status: { name: "in progress" } },
      ...properties,
    },
  }
}

describe("titleOf", () => {
  it("finds the title by type, even if the column was renamed", () => {
    expect(titleOf({ Task: { type: "title", title: text("Write the brief") } })).toBe("Write the brief")
  })

  it('shows "Untitled task" for an empty title', () => {
    expect(titleOf({ Name: { type: "title", title: [] } })).toBe("Untitled task")
    expect(titleOf({ Name: { type: "title", title: text("  ") } })).toBe("Untitled task")
    expect(titleOf({})).toBe("Untitled task")
  })
})

describe("ids", () => {
  it("uses Notion's URL form (no dashes) everywhere", () => {
    expect(compactId(ID(7))).toBe("00000000000040008000000000000007")
    expect(isCompactId(compactId(ID(7)))).toBe(true)
    expect(isCompactId(ID(7))).toBe(false)
    expect(isCompactId("../../v1/users")).toBe(false)
  })
})

describe("mapTask", () => {
  it("maps every column the app uses", () => {
    const task = mapTask(
      taskPage({
        Project: rel(2),
        Priority: select("high"),
        Type: select("bug"),
        Release: select("R0.1"),
        Tags: { type: "multi_select", multi_select: [{ name: "security" }] },
        Due: date("2026-12-01"),
        Start: date("2026-11-28T09:05:00.000+01:00"),
        Completed: date(null),
        "Parent task": rel(3),
        "Blocked by": rel(4, 5),
        Blocking: rel(6),
        Branch: { type: "rich_text", rich_text: text("feat/tomatoes") },
        "PR link": { type: "url", url: "https://github.com/example/garden/pull/1" },
        "Time spent (min)": { type: "rollup", rollup: { type: "number", number: 130 } },
        "Time log": rel(7, 8),
      }),
    )
    expect(task).toEqual({
      id: compactId(ID(1)),
      name: "Water the tomatoes",
      projectId: compactId(ID(2)),
      status: "in progress",
      priority: "high",
      type: "bug",
      release: "R0.1",
      tags: ["security"],
      due: "2026-12-01",
      start: toLocalISO(new Date("2026-11-28T09:05:00.000+01:00")),
      completed: null,
      parentId: compactId(ID(3)),
      blockedBy: [compactId(ID(4)), compactId(ID(5))],
      blocking: [compactId(ID(6))],
      blockedByTruncated: false,
      blockingTruncated: false,
      branch: "feat/tomatoes",
      prLink: "https://github.com/example/garden/pull/1",
      checklistProgress: null,
      timeSpentMin: 130,
      timeSpentPartial: false,
      created: toLocalISO(new Date("2026-11-20T08:30:00.000Z")),
      lastEdited: toLocalISO(new Date("2026-11-28T10:04:00.000Z")),
    })
  })

  it("reads Time spent only from a number result, and marks it partial past 25 Time log entries", () => {
    const spent = (rollup: unknown, log: object = rel()) =>
      mapTask(taskPage({ "Time spent (min)": { type: "rollup", rollup } as never, "Time log": log as never }))
    expect(spent({ type: "number", number: 0 }).timeSpentMin).toBe(0)
    expect(spent({ type: "number", number: 44.6 }).timeSpentMin).toBe(45)
    // Results Notion couldn't work out, and values that can't be minutes, are unknown.
    expect(spent({ type: "unsupported" }).timeSpentMin).toBeNull()
    expect(spent({ type: "incomplete" }).timeSpentMin).toBeNull()
    expect(spent({ type: "number", number: null }).timeSpentMin).toBeNull()
    expect(spent({ type: "number", number: -5 }).timeSpentMin).toBeNull()
    expect(mapTask(taskPage()).timeSpentMin).toBeNull()
    // The page loads at most 25 related entries; the rollup may leave the rest out.
    const many = spent({ type: "number", number: 600 }, { ...rel(7), has_more: true })
    expect(many).toMatchObject({ timeSpentMin: 600, timeSpentPartial: true })
    expect(spent({ type: "number", number: 600 }).timeSpentPartial).toBe(false)
  })

  it("reads missing columns and unknown options as empty", () => {
    const task = mapTask(
      taskPage({
        Status: { id: TASK_STATUS_PROPERTY_ID, type: "status", status: { name: "blocked" } },
        Priority: select("someday"),
        Type: select(null),
        Tags: { type: "multi_select", multi_select: [{ name: "security" }, { name: "new tag" }] },
      }),
    )
    expect(task).toMatchObject({
      status: "todo",
      priority: null,
      type: "task",
      release: null,
      tags: ["security"],
      projectId: null,
      due: null,
      branch: null,
      prLink: null,
    })
  })

  it("keeps the date of a Due with a time", () => {
    expect(mapTask(taskPage({ Due: date("2026-12-01T18:00:00.000+01:00") })).due).toBe("2026-12-01")
  })
})

describe("localDate", () => {
  it("keeps a date and turns a date-time into local time", () => {
    expect(localDate("2026-11-28")).toBe("2026-11-28")
    expect(localDate("2026-11-28T08:00:00.000Z")).toBe(toLocalISO(new Date("2026-11-28T08:00:00.000Z")))
    expect(localDate(null)).toBeNull()
  })
})

describe("projects and docs", () => {
  it("map name, type and project", () => {
    const page = (properties: PageLike["properties"]): PageLike => ({
      id: ID(9),
      created_time: "2026-11-20T08:30:00.000Z",
      last_edited_time: "2026-11-27T16:00:00.000Z",
      properties,
    })
    expect(mapProject(page({ Name: { type: "title", title: text("Garden") }, Type: select("Client") }))).toEqual({
      id: compactId(ID(9)),
      name: "Garden",
      area: null,
      type: "Client",
      stage: null,
    })
    expect(mapProject(page({ Stage: select("backlog") })).stage).toBe("backlog")
    expect(mapProject(page({ Stage: select("someday") })).stage).toBeNull() // an option the app doesn't know yet
    expect(mapProject(page({ Area: select("Freelance") })).area).toBe("Freelance")
    expect(mapProject(page({ Area: select("Hobby") })).area).toBeNull() // an option the app doesn't know yet
    expect(
      mapDoc(page({ Name: { type: "title", title: text("Brief") }, Type: select("Memo"), Project: rel(2) })),
    ).toEqual({
      id: compactId(ID(9)),
      name: "Brief",
      projectId: compactId(ID(2)),
      type: null,
      lastEdited: toLocalISO(new Date("2026-11-27T16:00:00.000Z")),
    })
  })
})

describe("queryAll", () => {
  it("follows the cursor until the last page", async () => {
    const full = (n: number) => ({ object: "page", id: ID(n), url: "", properties: {}, last_edited_time: "" })
    const query = jest
      .fn()
      .mockResolvedValueOnce({ results: [full(1), full(2)], has_more: true, next_cursor: "c2" })
      .mockResolvedValueOnce({ results: [full(3), { object: "page", id: ID(4) }], has_more: false, next_cursor: null })
    const notion = { dataSources: { query } } as unknown as Parameters<typeof queryAll>[0]

    const pages = await queryAll(notion, "ds")
    expect(pages.map(p => p.id)).toEqual([ID(1), ID(2), ID(3)]) // the partial page is skipped
    expect(query).toHaveBeenNthCalledWith(2, { data_source_id: "ds", page_size: 100, start_cursor: "c2" })
  })
})

describe("relations with more than 25 entries", () => {
  const BLOCKED_BY_ID = "a%3Fb"
  const items = (...ids: number[]) =>
    ids.map(i => ({ object: "property_item", type: "relation", relation: { id: ID(i) } }))
  const list = (results: unknown[], next: string | null) => ({
    object: "list",
    results,
    has_more: next !== null,
    next_cursor: next,
  })
  const instant = <T>(call: () => Promise<T>) => call()
  const clientWith = (retrieve: jest.Mock) =>
    ({ pages: { properties: { retrieve } } }) as unknown as Parameters<typeof readRelation>[0]
  const withClient =
    (retrieve: jest.Mock): NotionRead =>
    read =>
      read(clientWith(retrieve))
  const cutOff = (...ids: number[]) => ({ ...rel(...ids), id: BLOCKED_BY_ID, has_more: true })

  it("reads every entry from the page-property endpoint, following the cursor", async () => {
    const retrieve = jest
      .fn()
      .mockResolvedValueOnce(list(items(1, 2), "c2"))
      .mockResolvedValueOnce(list(items(3), null))
    expect(await readRelation(clientWith(retrieve), ID(9), BLOCKED_BY_ID)).toEqual([
      { id: ID(1) },
      { id: ID(2) },
      { id: ID(3) },
    ])
    expect(retrieve).toHaveBeenNthCalledWith(2, {
      page_id: ID(9),
      property_id: BLOCKED_BY_ID,
      page_size: 100,
      start_cursor: "c2",
    })
  })

  it("gives up (null) on an error or after MAX_RELATION_REQUESTS requests", async () => {
    expect(await readRelation(clientWith(jest.fn().mockRejectedValue(new Error("timeout"))), ID(9), "x")).toBeNull()
    const endless = jest.fn().mockResolvedValue(list(items(1), "more"))
    expect(await readRelation(clientWith(endless), ID(9), "x")).toBeNull()
    expect(endless).toHaveBeenCalledTimes(MAX_RELATION_REQUESTS)
  })

  it("throws a 401, so readWithNotion can renew the token", async () => {
    const unauthorized = Object.assign(new Error("API token is invalid."), { code: "unauthorized" })
    const retrieve = jest.fn().mockRejectedValue(unauthorized)
    await expect(readRelation(clientWith(retrieve), ID(9), "x", instant)).rejects.toBe(unauthorized)
  })

  it("after a 401, retries only that relation, within the same budget", async () => {
    const unauthorized = Object.assign(new Error("API token is invalid."), { code: "unauthorized" })
    const stale = jest.fn().mockRejectedValue(unauthorized)
    const renewed = jest.fn().mockResolvedValue(list(items(5, 6), null))
    // Like readWithNotion: on a 401, run the same read again with a renewed client.
    const withNotion: NotionRead = async read => {
      try {
        return await read(clientWith(stale))
      } catch {
        return read(clientWith(renewed))
      }
    }
    const pages = [1, 2].map(i => ({ ...taskPage({ "Blocked by": cutOff(i) }), id: ID(10 + i) }))
    await completeRelations(withNotion, pages, instant, { left: 3 })
    expect(stale).toHaveBeenCalledTimes(2)
    expect(renewed).toHaveBeenCalledTimes(1) // the budget of 3 ran out: the second relation stays partial
    expect(pages.map(p => mapTask(p).blockedByTruncated)).toEqual([false, true])
  })

  it("shares one request budget across every long relation of a load", async () => {
    const pages = [1, 2, 3, 4].map(i => ({ ...taskPage({ "Blocked by": cutOff(i) }), id: ID(10 + i) }))
    const retrieve = jest.fn().mockResolvedValue(list(items(5, 6), null))
    await completeRelations(withClient(retrieve), pages, instant, { left: 3 })
    expect(retrieve).toHaveBeenCalledTimes(3)
    expect(pages.map(p => mapTask(p).blockedByTruncated)).toEqual([false, false, false, true])
  })

  it("completes only cut-off relations, and marks the task when the rest can't be read", async () => {
    const full = taskPage({ "Blocked by": cutOff(1), Blocking: rel(2) })
    const failing = { ...taskPage({ Blocking: { ...cutOff(3), id: "fails" } }), id: ID(8) }
    const untouched = { ...taskPage({ "Blocked by": rel(4) }), id: ID(7) }
    const retrieve = jest.fn(async ({ property_id }: { property_id: string }) => {
      if (property_id === "fails") throw new Error("rate_limited")
      return list(items(1, 5, 6), null)
    })

    await completeRelations(withClient(retrieve), [full, failing, untouched])
    expect(retrieve).toHaveBeenCalledTimes(2) // nothing for relations Notion sent in full

    const a = mapTask(full)
    expect(a.blockedBy).toEqual([1, 5, 6].map(i => compactId(ID(i))))
    expect(a.blocking).toEqual([compactId(ID(2))])
    expect(a.blockedByTruncated).toBe(false)

    const b = mapTask(failing)
    expect(b.blocking).toEqual([compactId(ID(3))]) // the first entries stay
    expect(b.blockingTruncated).toBe(true)
    expect(b.blockedByTruncated).toBe(false)
    expect(mapTask(untouched).blockedByTruncated).toBe(false)
  })
})

describe("task content", () => {
  it("maps each block kind, leaving out empty paragraphs", () => {
    expect(
      mapBlocks([
        { id: "1", type: "paragraph", paragraph: { rich_text: text("Water at dawn.") } },
        { id: "2", type: "heading_2", heading_2: { rich_text: text("Steps") } },
        { id: "3", type: "to_do", to_do: { rich_text: text("Buy a hose"), checked: true } },
        { id: "4", type: "numbered_list_item", numbered_list_item: { rich_text: text("First") } },
        { id: "5", type: "paragraph", paragraph: { rich_text: [] } },
        { id: "6", type: "code", code: { rich_text: text("npm test"), language: "shell" } },
        { id: "7", type: "divider", divider: {} },
        { id: "8", type: "video", video: {} },
        { id: "9", type: "heading_4", heading_4: { rich_text: text("Fine print") } },
      ]),
    ).toEqual([
      { kind: "paragraph", text: [{ text: "Water at dawn." }], children: [] },
      { kind: "heading", level: 2, text: [{ text: "Steps" }], children: [] },
      { kind: "todo", text: [{ text: "Buy a hose" }], checked: true, children: [] },
      { kind: "numbered", text: [{ text: "First" }], children: [] },
      { kind: "code", code: "npm test", language: "shell" },
      { kind: "divider" },
      { kind: "unsupported", type: "video" },
      { kind: "heading", level: 4, text: [{ text: "Fine print" }], children: [] },
    ])
  })

  it("turns images, embeds and sub-pages into lines that link to them in Notion", () => {
    const blocks: BlockLike[] = [
      { id: ID(5), type: "image", image: { type: "file", file: { url: "https://files.example/x.png" } } },
      { id: ID(6), type: "embed", embed: { url: "https://maps.example/plot" } },
      { id: ID(7), type: "child_page", child_page: { title: "Seed list" } },
    ]
    expect(mapBlocks(blocks, new Map(), compactId(ID(1)))).toEqual([
      { kind: "inNotion", what: "image", href: `https://app.notion.com/p/${compactId(ID(1))}#${compactId(ID(5))}` },
      { kind: "inNotion", what: "embed", href: `https://app.notion.com/p/${compactId(ID(1))}#${compactId(ID(6))}` },
      { kind: "inNotion", what: "sub-page", href: `https://app.notion.com/p/${compactId(ID(7))}`, title: "Seed list" },
    ])
    // Without the page's ID, an image or embed has nowhere to link to; a sub-page is its own page.
    expect(mapBlocks(blocks).map(b => (b.kind === "inNotion" ? b.href : null))).toEqual([
      undefined,
      undefined,
      `https://app.notion.com/p/${compactId(ID(7))}`,
    ])
  })

  it("reads the children of a toggleable level-4 heading", () => {
    const heading: BlockLike = {
      id: "h",
      type: "heading_4",
      has_children: true,
      heading_4: { rich_text: text("More"), is_toggleable: true },
    }
    expect(
      mapBlocks([heading], new Map([["h", [{ id: "p", type: "paragraph", paragraph: { rich_text: text("In") } }]]])),
    ).toEqual([
      {
        kind: "heading",
        level: 4,
        text: [{ text: "More" }],
        children: [{ kind: "paragraph", text: [{ text: "In" }], children: [] }],
        toggleable: true,
      },
    ])
  })

  it("marks Notion toggle headings, so they draw folded", () => {
    expect(
      mapBlocks([
        { id: "1", type: "heading_3", heading_3: { rich_text: text("Notes"), is_toggleable: true } },
        { id: "2", type: "heading_3", heading_3: { rich_text: text("Plain"), is_toggleable: false } },
      ]),
    ).toEqual([
      { kind: "heading", level: 3, text: [{ text: "Notes" }], children: [], toggleable: true },
      { kind: "heading", level: 3, text: [{ text: "Plain" }], children: [] },
    ])
  })

  it("keeps marks and safe links on rich text", () => {
    const [block] = mapBlocks([
      {
        id: "1",
        type: "paragraph",
        paragraph: {
          rich_text: [
            { plain_text: "bold", annotations: { bold: true, italic: false } },
            { plain_text: "link", href: "https://example.com/a" },
            { plain_text: "page", href: "/0123456789abcdef0123456789abcdef" },
            { plain_text: "evil", href: "javascript:alert(1)" },
          ],
        },
      },
    ])
    expect(block).toEqual({
      kind: "paragraph",
      text: [
        { text: "bold", bold: true },
        { text: "link", href: "https://example.com/a" },
        { text: "page", href: "https://app.notion.com/0123456789abcdef0123456789abcdef" },
        { text: "evil" },
      ],
      children: [],
    })
  })

  it("allows only http(s) and mailto links", () => {
    expect(safeHref("mailto:someone@example.com")).toBe("mailto:someone@example.com")
    expect(safeHref("data:text/html,<p>x</p>")).toBeUndefined()
    expect(safeHref(" JavaScript:alert(1)")).toBeUndefined()
    expect(safeHref(null)).toBeUndefined()
  })

  it("nests children under their block and reads table rows as cells", () => {
    const children = new Map<string, BlockLike[]>([
      ["list", [{ id: "sub", type: "bulleted_list_item", bulleted_list_item: { rich_text: text("Sub") } }]],
      [
        "table",
        [
          { id: "r1", type: "table_row", table_row: { cells: [text("Name"), text("Size")] } },
          { id: "r2", type: "table_row", table_row: { cells: [text("Bed A"), []] } },
        ],
      ],
    ])
    expect(
      mapBlocks(
        [
          {
            id: "list",
            type: "bulleted_list_item",
            has_children: true,
            bulleted_list_item: { rich_text: text("Top") },
          },
          { id: "table", type: "table", has_children: true, table: { has_column_header: true, has_row_header: false } },
        ],
        children,
      ),
    ).toEqual([
      {
        kind: "bulleted",
        text: [{ text: "Top" }],
        children: [{ kind: "bulleted", text: [{ text: "Sub" }], children: [] }],
      },
      {
        kind: "table",
        columnHeader: true,
        rowHeader: false,
        rows: [
          [[{ text: "Name" }], [{ text: "Size" }]],
          [[{ text: "Bed A" }], []],
        ],
      },
    ])
  })

  it("orders comments oldest first, with the author's display name", () => {
    expect(
      mapComments([
        {
          id: ID(2),
          created_time: "2026-11-28T10:00:00.000Z",
          rich_text: text("Second"),
          display_name: { resolved_name: "Notion Dashboard" },
        },
        {
          id: ID(1),
          created_time: "2026-11-27T10:00:00.000Z",
          rich_text: text("First"),
          display_name: { resolved_name: null },
        },
      ]),
    ).toEqual([
      {
        id: compactId(ID(1)),
        author: "Unknown",
        created: toLocalISO(new Date("2026-11-27T10:00:00.000Z")),
        text: "First",
        rich: [{ text: "First" }],
      },
      {
        id: compactId(ID(2)),
        author: "Notion Dashboard",
        created: toLocalISO(new Date("2026-11-28T10:00:00.000Z")),
        text: "Second",
        rich: [{ text: "Second" }],
      },
    ])
  })

  it("splits a status comment with spaces around it, keeping the rest's marks and links", () => {
    const [comment] = mapComments([
      {
        id: ID(1),
        created_time: "2026-03-03T08:05:00.000Z",
        rich_text: [
          { plain_text: "  Status: in progress → merged · 3 Mar 2026, 09:05 CET · " },
          { plain_text: "PR #12", href: "https://example.test/pr/12", annotations: { bold: true } },
          { plain_text: " merged\nNotes updated: example  " },
        ],
      },
    ])
    expect(discussionComments({ comments: [comment] })).toEqual([
      expect.objectContaining({
        text: "PR #12 merged\nNotes updated: example",
        rich: [
          { text: "PR #12", href: "https://example.test/pr/12", bold: true },
          { text: " merged\nNotes updated: example" },
        ],
      }),
    ])
  })
})

describe("notionErrorResponse", () => {
  const notionError = (code: string, status: number) =>
    new APIResponseError({
      code,
      status,
      message: "detail from Notion",
      headers: new Headers(),
      rawBodyText: "",
    } as never)

  beforeEach(() => jest.spyOn(console, "error").mockImplementation(() => {}))
  afterEach(() => jest.restoreAllMocks())

  it("passes on the token error's message (it never contains the token)", async () => {
    const res = notionErrorResponse(new NotionTokenError("No Notion token in the Keychain"))
    expect(res.status).toBe(503)
    expect(res.headers.get("cache-control")).toBe("no-store")
    expect(await res.json()).toEqual({ error: "No Notion token in the Keychain" })
  })

  it("names Notion's error code, and 404s a missing page", async () => {
    const rateLimited = notionErrorResponse(notionError(APIErrorCode.RateLimited, 429))
    expect(rateLimited.status).toBe(502)
    expect(await rateLimited.json()).toEqual({ error: "Notion returned an error (rate_limited)." })
    expect(notionErrorResponse(notionError(APIErrorCode.ObjectNotFound, 404)).status).toBe(404)
  })

  it("hides details of unexpected errors", async () => {
    const res = notionErrorResponse(new Error("socket hang up: internal detail"))
    expect(await res.json()).toEqual({ error: "Couldn't reach Notion." })
    expect(console.error).not.toHaveBeenCalledWith(expect.stringContaining("internal detail"))
  })
})

describe("pacing data-source queries (Notion: about 3 per second per connection)", () => {
  it("starts each query at least 350 ms after the previous one, in order", async () => {
    jest.useFakeTimers({ now: 0 })
    try {
      const starts: number[] = []
      const pace = createPacer(QUERY_INTERVAL_MS) // real Date.now and setTimeout, faked by Jest
      const all = Promise.all([1, 2, 3, 4].map(() => pace(async () => starts.push(Date.now()))))
      await jest.advanceTimersByTimeAsync(2_000)
      await all
      expect(starts).toEqual([0, 350, 700, 1050])
    } finally {
      jest.useRealTimers()
    }
  })

  it("measures each wait from the last real start, so a late timer can't release two queries together", async () => {
    let clock = 0
    const sleeps: { ms: number; wake: () => void }[] = []
    const pace = createPacer(
      QUERY_INTERVAL_MS,
      () => clock,
      ms => new Promise<void>(wake => sleeps.push({ ms, wake })),
    )
    const flush = () => new Promise(resolve => setImmediate(resolve))
    const starts: number[] = []
    void Promise.all([1, 2, 3].map(() => pace(async () => starts.push(clock))))
    await flush()
    expect(starts).toEqual([0])
    expect(sleeps.map(s => s.ms)).toEqual([350]) // one query waits at a time

    clock = 800 // the event loop was blocked: the timer fires 450 ms late
    sleeps[0].wake()
    await flush()
    expect(starts).toEqual([0, 800])
    expect(sleeps[1].ms).toBe(350) // the next one still waits a full interval from 800

    clock = 1150
    sleeps[1].wake()
    await flush()
    expect(starts).toEqual([0, 800, 1150])
  })

  it("doesn't wait when the last query started long enough ago", async () => {
    let clock = 0
    const sleep = jest.fn(async () => {})
    const pace = createPacer(QUERY_INTERVAL_MS, () => clock, sleep)
    await pace(async () => null)
    clock = 5_000
    await pace(async () => null)
    expect(sleep).not.toHaveBeenCalled()
  })

  it("paces every page of a query, not only the first", async () => {
    const pace = jest.fn((call: () => Promise<unknown>) => call()) as unknown as Pacer
    const query = jest
      .fn()
      .mockResolvedValueOnce({ results: [], has_more: true, next_cursor: "c2" })
      .mockResolvedValueOnce({ results: [], has_more: false, next_cursor: null })
    await queryAll({ dataSources: { query } } as unknown as Parameters<typeof queryAll>[0], "ds", pace)
    expect(pace).toHaveBeenCalledTimes(2)
  })
})

describe("readWorkspace", () => {
  const empty = { results: [], has_more: false, next_cursor: null }

  it("reads every row of the three data sources", async () => {
    const query = jest.fn().mockResolvedValue(empty)
    mockedRead.mockImplementation(read => read({ dataSources: { query } } as never))
    await readWorkspace()
    expect(query).toHaveBeenCalledTimes(3)
    for (const [args] of query.mock.calls) expect(args).not.toHaveProperty("filter")
  })

  it("with a start time, asks each data source only for the rows edited since then", async () => {
    const query = jest.fn().mockResolvedValue(empty)
    mockedRead.mockImplementation(read => read({ dataSources: { query } } as never))
    await readWorkspace("2026-11-29T19:29:00.000Z")
    expect(query).toHaveBeenCalledTimes(3)
    for (const [args] of query.mock.calls) {
      expect(args.filter).toEqual({
        timestamp: "last_edited_time",
        last_edited_time: { on_or_after: "2026-11-29T19:29:00.000Z" },
      })
    }
  })
})

describe("loadTaskContent", () => {
  const empty = { results: [], has_more: false, next_cursor: null }
  const notionWith = (parent: unknown, blocks: jest.Mock = jest.fn().mockResolvedValue(empty)) => ({
    pages: { retrieve: jest.fn().mockResolvedValue({ object: "page", id: ID(1), url: "", properties: {}, parent }) },
    blocks: { children: { list: blocks } },
    comments: { list: jest.fn().mockResolvedValue(empty) },
  })

  it("serves only rows of the Tasks data source", async () => {
    mockedRead.mockImplementation(read =>
      read(notionWith({ type: "data_source_id", data_source_id: TASKS_DS }) as never),
    )
    expect(await loadTaskContent(compactId(ID(1)))).toEqual({
      body: [],
      checklist: [],
      comments: [],
      bodyTruncated: false,
      bodyReadFailed: false,
      commentsTruncated: false,
    })

    for (const parent of [
      { type: "data_source_id", data_source_id: DOCUMENTS_DS },
      { type: "page_id", page_id: ID(2) },
      { type: "workspace", workspace: true },
    ]) {
      mockedRead.mockImplementation(read => read(notionWith(parent) as never))
      expect(await loadTaskContent(compactId(ID(1)))).toBeNull()
    }
  })

  it("stops after 5 pages of blocks and says the body is incomplete", async () => {
    const blocks = jest.fn().mockResolvedValue({
      results: [{ id: "p", type: "paragraph", paragraph: { rich_text: text("More") } }],
      has_more: true,
      next_cursor: "next",
    })
    mockedRead.mockImplementation(read =>
      read(notionWith({ type: "data_source_id", data_source_id: TASKS_DS }, blocks) as never),
    )
    const content = await loadTaskContent(compactId(ID(1)))
    expect(blocks).toHaveBeenCalledTimes(MAX_PAGES)
    expect(content).toMatchObject({ bodyTruncated: true, bodyReadFailed: false, commentsTruncated: false })
    expect(content?.body).toHaveLength(MAX_PAGES)
  })

  it("reads nested blocks and counts the nested to-dos out of the checklist", async () => {
    const page = (results: unknown[]) => ({ results, has_more: false, next_cursor: null })
    const blocks = jest.fn(async ({ block_id }: { block_id: string }) =>
      block_id === compactId(ID(1))
        ? page([{ id: "todo", type: "to_do", has_children: true, to_do: { rich_text: text("Step"), checked: false } }])
        : page([{ id: "sub", type: "to_do", to_do: { rich_text: text("Sub-step"), checked: true } }]),
    )
    mockedRead.mockImplementation(read =>
      read(notionWith({ type: "data_source_id", data_source_id: TASKS_DS }, blocks) as never),
    )
    const content = await loadTaskContent(compactId(ID(1)))
    expect(blocks).toHaveBeenCalledTimes(2)
    expect(content?.body[0]).toMatchObject({ kind: "todo", children: [{ kind: "todo", checked: true }] })
    expect(content?.checklist).toEqual([{ text: "Step", checked: false }])
    expect(content?.bodyTruncated).toBe(false)
  })

  it("returns what it read once the nested reads run out of time, comments included", async () => {
    jest.useFakeTimers()
    try {
      const page = (results: unknown[]) => ({ results, has_more: false, next_cursor: null })
      const blocks = jest.fn(
        ({ block_id }: { block_id: string }) =>
          block_id === compactId(ID(1))
            ? Promise.resolve(
                page([{ id: "t", type: "toggle", has_children: true, toggle: { rich_text: text("Slow") } }]),
              )
            : new Promise(() => {}), // Notion never answers
      )
      const notion = notionWith({ type: "data_source_id", data_source_id: TASKS_DS }, blocks)
      notion.comments.list.mockResolvedValue(
        page([{ id: ID(9), created_time: "2026-11-27T10:00:00.000Z", rich_text: text("Hi") }]),
      )
      mockedRead.mockImplementation(read => read(notion as never))
      const loading = loadTaskContent(compactId(ID(1)))
      await jest.advanceTimersByTimeAsync(NESTED_BUDGET_MS)
      const content = await loading
      expect(content?.bodyTruncated).toBe(true)
      expect(content?.bodyReadFailed).toBe(true) // out of time: reading again may complete it
      expect(content?.body).toMatchObject([{ kind: "toggle", children: [] }])
      expect(content?.comments).toHaveLength(1)
    } finally {
      jest.useRealTimers()
    }
  })

  it("answers null for a page that isn't a task, even when its other reads fail", async () => {
    const failing = jest.fn().mockRejectedValue(new Error("upstream error"))
    mockedRead.mockImplementation(read =>
      read(notionWith({ type: "data_source_id", data_source_id: DOCUMENTS_DS }, failing) as never),
    )
    await expect(loadTaskContent(compactId(ID(1)))).resolves.toBeNull()
  })

  it("passes on a read error for a real task", async () => {
    const failing = jest.fn().mockRejectedValue(new Error("upstream error"))
    mockedRead.mockImplementation(read =>
      read(notionWith({ type: "data_source_id", data_source_id: TASKS_DS }, failing) as never),
    )
    await expect(loadTaskContent(compactId(ID(1)))).rejects.toThrow("upstream error")
  })

  // That an aborted signal stops a request in flight and sends no later one: notion-review.test.ts
  // ("stops a request when the read signal aborts"); that closing the window aborts: live-updates.test.tsx.
  it("sends every request of the window under its abort signal: page, lists and nested blocks", async () => {
    const controller = new AbortController()
    /** The read signal each request was sent under. */
    const seen: (AbortSignal | undefined)[] = []
    const page = (results: unknown[]) => ({ results, has_more: false, next_cursor: null })
    const blocks = jest.fn(async ({ block_id }: { block_id: string }) => {
      seen.push(currentReadSignal())
      return block_id === compactId(ID(1))
        ? page([{ id: "t", type: "toggle", has_children: true, toggle: { rich_text: text("More") } }])
        : page([])
    })
    const notion = notionWith({ type: "data_source_id", data_source_id: TASKS_DS }, blocks)
    for (const read of [notion.pages.retrieve, notion.comments.list]) {
      const answer = read.getMockImplementation()!
      read.mockImplementation((...args: unknown[]) => (seen.push(currentReadSignal()), answer(...args)))
    }
    mockedRead.mockImplementation(read => read(notion as never))
    await loadTaskContent(compactId(ID(1)), controller.signal)
    expect(seen).toHaveLength(4) // page, top-level blocks, comments, the toggle's children
    // The nested read runs under a signal joined with its time budget: it aborts with the window's.
    expect(seen.every(s => s !== undefined && !s.aborted)).toBe(true)
    controller.abort()
    expect(seen.every(s => s?.aborted)).toBe(true)
  })

  it("isTaskPage accepts the data source ID with or without dashes", () => {
    expect(isTaskPage({ parent: { type: "data_source_id", data_source_id: compactId(TASKS_DS) } })).toBe(true)
    expect(isTaskPage({})).toBe(false)
  })
})

describe("loadDocContent", () => {
  const DOC = compactId(ID(3))
  const EDITED = "2026-12-08T09:15:00.000Z"
  const page = (results: unknown[], has_more = false) => ({ results, has_more, next_cursor: has_more ? "next" : null })
  const docParent = { type: "data_source_id", data_source_id: DOCUMENTS_DS }
  /** A Notion client whose page has `parent` and `lastEdited`, and whose blocks come from `blocks`. */
  const notionWith = (
    parent: unknown,
    blocks: jest.Mock = jest.fn().mockResolvedValue(page([])),
    lastEdited = EDITED,
  ) => {
    const notion = {
      pages: {
        retrieve: jest.fn().mockResolvedValue({
          object: "page",
          id: ID(3),
          url: "",
          properties: {},
          parent,
          last_edited_time: lastEdited,
        }),
      },
      blocks: { children: { list: blocks } },
    }
    mockedRead.mockImplementation(read => read(notion as never))
    return notion
  }
  const oneParagraph = () =>
    jest.fn().mockResolvedValue(page([{ id: "p", type: "paragraph", paragraph: { rich_text: text("Sow in March") } }]))
  /** Minutes after EDITED, as this machine's clock. */
  const after = (minutes: number) => () => Date.parse(EDITED) + minutes * 60_000

  it("serves only rows of the Documents data source, and reads no blocks for any other page", async () => {
    const blocks = oneParagraph()
    notionWith(docParent, blocks)
    expect(await loadDocContent(DOC, undefined, { cache: new DocCache() })).toEqual({
      body: [{ kind: "paragraph", text: [{ text: "Sow in March" }], children: [] }],
      bodyTruncated: false,
      bodyReadFailed: false,
    })
    blocks.mockClear()
    for (const parent of [
      { type: "data_source_id", data_source_id: TASKS_DS },
      { type: "page_id", page_id: ID(2) },
      { type: "workspace", workspace: true },
    ]) {
      notionWith(parent, blocks)
      expect(await loadDocContent(DOC, undefined, { cache: new DocCache() })).toBeNull()
    }
    expect(blocks).not.toHaveBeenCalled()
  })

  it("serves an unchanged doc from the cache: 1 request, the page check", async () => {
    const cache = new DocCache()
    const notion = notionWith(docParent, oneParagraph())
    const first = await loadDocContent(DOC, undefined, { cache, now: after(5) })
    const second = await loadDocContent(DOC, undefined, { cache, now: after(10) })
    expect(second).toBe(first)
    expect(notion.pages.retrieve).toHaveBeenCalledTimes(2)
    expect(notion.blocks.children.list).toHaveBeenCalledTimes(1)
  })

  it("reads the body again when Last edited changed", async () => {
    const cache = new DocCache()
    const blocks = oneParagraph()
    notionWith(docParent, blocks)
    await loadDocContent(DOC, undefined, { cache, now: after(5) })
    notionWith(docParent, blocks, "2026-12-08T09:30:00.000Z")
    await loadDocContent(DOC, undefined, { cache, now: after(20) })
    expect(blocks).toHaveBeenCalledTimes(2)
  })

  it("reads again a body read less than 2 minutes after its Last edited (same minute, clocks apart), then keeps it", async () => {
    const cache = new DocCache()
    const blocks = oneParagraph()
    notionWith(docParent, blocks)
    await loadDocContent(DOC, undefined, { cache, now: after(0.5) }) // an edit later in the minute keeps EDITED
    await loadDocContent(DOC, undefined, { cache, now: after(1.9) })
    expect(blocks).toHaveBeenCalledTimes(2)
    await loadDocContent(DOC, undefined, { cache, now: after(2) })
    await loadDocContent(DOC, undefined, { cache, now: after(3) })
    expect(blocks).toHaveBeenCalledTimes(3) // read at 2 min is kept
  })

  it("doesn't keep a body cut short by a failed read, but keeps one past the size limits", async () => {
    const cache = new DocCache()
    const toggle = { id: "t", type: "toggle", has_children: true, toggle: { rich_text: text("More") } }
    const failing = jest.fn(async ({ block_id }: { block_id: string }) => {
      if (block_id === DOC) return page([toggle])
      throw new Error("upstream error")
    })
    notionWith(docParent, failing)
    const partial = await loadDocContent(DOC, undefined, { cache, now: after(5) })
    expect(partial).toMatchObject({ bodyTruncated: true, bodyReadFailed: true })
    await loadDocContent(DOC, undefined, { cache, now: after(6) })
    expect(failing).toHaveBeenCalledTimes(4) // read twice: blocks and the toggle each time

    const long = jest.fn().mockResolvedValue(page([{ id: "p", type: "divider", divider: {} }], true))
    notionWith(docParent, long, "2026-12-08T10:00:00.000Z")
    const truncated = await loadDocContent(DOC, undefined, { cache, now: after(60) })
    expect(truncated).toMatchObject({ bodyTruncated: true, bodyReadFailed: false })
    expect(long).toHaveBeenCalledTimes(DOC_LIMITS.maxPages)
    await loadDocContent(DOC, undefined, { cache, now: after(61) })
    expect(long).toHaveBeenCalledTimes(DOC_LIMITS.maxPages) // reading again would change nothing
  })

  it("reads more nested blocks than a task window may, up to DOC_LIMITS", async () => {
    const tables = Array.from({ length: MAX_CHILD_LISTS + 20 }, (_, i) => ({
      id: `t${i}`,
      type: "table",
      has_children: true,
      table: { has_column_header: false, has_row_header: false },
    }))
    const blocks = jest.fn(async ({ block_id }: { block_id: string }) =>
      block_id === DOC ? page(tables) : page([{ id: `${block_id}-r`, type: "table_row", table_row: { cells: [] } }]),
    )
    notionWith(docParent, blocks)
    const content = await loadDocContent(DOC, undefined, { cache: new DocCache() })
    expect(blocks).toHaveBeenCalledTimes(1 + MAX_CHILD_LISTS + 20)
    expect(content?.bodyTruncated).toBe(false)
    expect(DOC_LIMITS.maxChildLists).toBeGreaterThanOrEqual(38) // the largest doc measured
  })

  it("forgets a doc that left the Documents database", async () => {
    const cache = new DocCache()
    const blocks = oneParagraph()
    notionWith(docParent, blocks)
    await loadDocContent(DOC, undefined, { cache, now: after(5) })
    notionWith({ type: "page_id", page_id: ID(2) }, blocks)
    expect(await loadDocContent(DOC, undefined, { cache, now: after(6) })).toBeNull()
    notionWith(docParent, blocks) // moved back, same Last edited
    await loadDocContent(DOC, undefined, { cache, now: after(7) })
    expect(blocks).toHaveBeenCalledTimes(2)
  })

  it("passes on a page error (e.g. 404) and sends every request under the window's signal", async () => {
    const controller = new AbortController()
    const seen: (AbortSignal | undefined)[] = []
    const toggle = { id: "t", type: "toggle", has_children: true, toggle: { rich_text: text("More") } }
    const blocks = jest.fn(async ({ block_id }: { block_id: string }) => {
      seen.push(currentReadSignal())
      return block_id === DOC ? page([toggle]) : page([])
    })
    const notion = notionWith(docParent, blocks)
    const answer = notion.pages.retrieve.getMockImplementation()!
    notion.pages.retrieve.mockImplementation((...args: unknown[]) => (seen.push(currentReadSignal()), answer(...args)))
    await loadDocContent(DOC, controller.signal, { cache: new DocCache() })
    expect(seen).toHaveLength(3) // page, top-level blocks, the toggle's children
    expect(seen.every(s => s !== undefined && !s.aborted)).toBe(true)
    controller.abort()
    expect(seen.every(s => s?.aborted)).toBe(true)

    notion.pages.retrieve.mockRejectedValue(new Error("object_not_found"))
    await expect(loadDocContent(DOC, undefined, { cache: new DocCache() })).rejects.toThrow("object_not_found")
  })

  it("keeps at most `size` docs, dropping the least recently used", () => {
    const cache = new DocCache(2)
    const entry = (n: number) => ({
      lastEdited: EDITED,
      readStartedAt: after(10)(),
      content: { body: [p(n)], bodyTruncated: false, bodyReadFailed: false },
    })
    const p = (n: number) => ({ kind: "paragraph" as const, text: [{ text: `Doc ${n}` }], children: [] })
    cache.set("a", entry(1))
    cache.set("b", entry(2))
    expect(cache.get("a", EDITED)).not.toBeNull() // a is now the most recently used
    cache.set("c", entry(3))
    expect(cache.get("b", EDITED)).toBeNull()
    expect(cache.get("a", EDITED)).not.toBeNull()
    expect(cache.get("c", EDITED)).not.toBeNull()
  })

  it("refuses a doc in the trash, even one it has cached (the API still serves it, with its parent)", async () => {
    const cache = new DocCache()
    const blocks = oneParagraph()
    const notion = notionWith(docParent, blocks)
    await loadDocContent(DOC, undefined, { cache, now: after(5) })
    const answer = await notion.pages.retrieve.getMockImplementation()!()
    notion.pages.retrieve.mockResolvedValue({ ...answer, in_trash: true })
    expect(await loadDocContent(DOC, undefined, { cache, now: after(6) })).toBeNull()
    notion.pages.retrieve.mockResolvedValue({ ...answer, archived: true })
    expect(await loadDocContent(DOC, undefined, { cache, now: after(7) })).toBeNull()
    expect(blocks).toHaveBeenCalledTimes(1)
    expect(isTaskPage({ parent: { type: "data_source_id", data_source_id: TASKS_DS }, in_trash: true })).toBe(false)
  })

  it("isDocPage accepts the data source ID with or without dashes, and nothing else", () => {
    expect(isDocPage({ parent: { type: "data_source_id", data_source_id: compactId(DOCUMENTS_DS) } })).toBe(true)
    expect(isDocPage({ parent: { type: "data_source_id", data_source_id: DOCUMENTS_DS } })).toBe(true)
    expect(isDocPage({ parent: { type: "data_source_id", data_source_id: TASKS_DS } })).toBe(false)
    expect(isDocPage({})).toBe(false)
  })
})

describe("loadTaskComments", () => {
  const page = (results: unknown[], has_more = false) => ({ results, has_more, next_cursor: has_more ? "next" : null })
  const notionWith = (parent: unknown, list: jest.Mock) => ({
    pages: { retrieve: jest.fn().mockResolvedValue({ object: "page", id: ID(1), url: "", properties: {}, parent }) },
    blocks: { children: { list: jest.fn() } },
    comments: { list },
  })
  const TASK_PARENT = { type: "data_source_id", data_source_id: TASKS_DS }

  it("checks the page is a task, then reads its comments in one request, oldest first", async () => {
    const list = jest.fn().mockResolvedValue(
      page([
        { id: ID(9), created_time: "2026-11-27T11:00:00.000Z", rich_text: text("Later") },
        { id: ID(8), created_time: "2026-11-27T10:00:00.000Z", rich_text: text("Earlier") },
      ]),
    )
    const notion = notionWith(TASK_PARENT, list)
    mockedRead.mockImplementation(read => read(notion as never))
    const result = await loadTaskComments(compactId(ID(1)))
    expect(notion.pages.retrieve).toHaveBeenCalledWith({ page_id: compactId(ID(1)) })
    expect(list).toHaveBeenCalledTimes(1)
    expect(list).toHaveBeenCalledWith({ block_id: compactId(ID(1)), page_size: 100, start_cursor: undefined })
    expect(notion.blocks.children.list).not.toHaveBeenCalled()
    expect(result?.commentsTruncated).toBe(false)
    expect(result?.comments.map(c => c.text)).toEqual(["Earlier", "Later"])
  })

  it("answers null for a page that isn't a task, e.g. one moved out of Tasks, without reading its comments", async () => {
    for (const parent of [
      { type: "data_source_id", data_source_id: DOCUMENTS_DS },
      { type: "page_id", page_id: ID(2) },
    ]) {
      const list = jest.fn()
      mockedRead.mockImplementation(read => read(notionWith(parent, list) as never))
      expect(await loadTaskComments(compactId(ID(1)))).toBeNull()
      expect(list).not.toHaveBeenCalled()
    }
  })

  it("stops after 5 pages, like the window's first load, and says the comments are incomplete", async () => {
    const list = jest
      .fn()
      .mockResolvedValue(page([{ id: ID(9), created_time: "2026-11-27T10:00:00.000Z", rich_text: text("Hi") }], true))
    mockedRead.mockImplementation(read => read(notionWith(TASK_PARENT, list) as never))
    const result = await loadTaskComments(compactId(ID(1)))
    expect(list).toHaveBeenCalledTimes(MAX_PAGES)
    expect(result).toMatchObject({ commentsTruncated: true })
  })

  it("passes on a read error, and stops its requests when the window closes", async () => {
    const list = jest.fn().mockRejectedValue(new Error("upstream error"))
    const controller = new AbortController()
    let seen: AbortSignal | undefined
    mockedRead.mockImplementation(read => {
      seen = currentReadSignal()
      return read(notionWith(TASK_PARENT, list) as never)
    })
    await expect(loadTaskComments(compactId(ID(1)), controller.signal)).rejects.toThrow("upstream error")
    expect(seen).toBe(controller.signal)
  })
})

describe("loadChildren", () => {
  // Starts each read at once (the pacer itself is tested in "pacing").
  const noPace = { pace: ((call: () => Promise<unknown>) => call()) as Pacer }
  const parent = (id: string): BlockLike => ({
    id,
    type: "toggle",
    has_children: true,
    toggle: { rich_text: text(id) },
  })

  it("stops at MAX_CHILD_LISTS requests and says the body is incomplete", async () => {
    const list = jest.fn(async () => ({ results: [], has_more: false, next_cursor: null }))
    const top = Array.from({ length: MAX_CHILD_LISTS + 2 }, (_, i) => parent(`b${i}`))
    const { children, truncated, failed } = await loadChildren(top, list, noPace)
    expect(list).toHaveBeenCalledTimes(MAX_CHILD_LISTS)
    expect(children.size).toBe(MAX_CHILD_LISTS)
    expect(truncated).toBe(true)
    expect(failed).toBe(false) // a limit: reading again changes nothing
  })

  it("reads MAX_DEPTH levels below the page, then says the body is incomplete", async () => {
    let n = 0
    const list = jest.fn(async () => ({ results: [parent(`c${++n}`)], has_more: false, next_cursor: null }))
    const { truncated, failed } = await loadChildren([parent("top")], list, noPace)
    expect(list).toHaveBeenCalledTimes(MAX_DEPTH)
    expect(truncated).toBe(true)
    expect(failed).toBe(false)
  })

  it("reads nothing for blocks without children, and flags a list with more than one page", async () => {
    const list = jest.fn(async () => ({ results: [], has_more: true, next_cursor: "x" }))
    expect(await loadChildren([{ id: "p", type: "paragraph", paragraph: {} }], list, noPace)).toEqual({
      children: new Map(),
      truncated: false,
      failed: false,
    })
    expect(await loadChildren([parent("t")], list, noPace)).toMatchObject({ truncated: true, failed: false })
    // Sub-pages and columns aren't drawn, so their children aren't read.
    await loadChildren([{ id: "c", type: "child_page", has_children: true, child_page: {} }], list, noPace)
    expect(list).toHaveBeenCalledTimes(1)
  })

  it("keeps the other blocks when one read fails, and says the body is incomplete", async () => {
    const list = jest.fn(async (id: string) => {
      if (id === "a") throw new Error("object_not_found")
      return { results: [{ id: `${id}-child`, type: "paragraph", paragraph: {} }], has_more: false, next_cursor: null }
    })
    const { children, truncated, failed } = await loadChildren([parent("a"), parent("b")], list, noPace)
    expect(children.has("a")).toBe(false)
    expect(children.get("b")).toHaveLength(1)
    expect(truncated).toBe(true)
    expect(failed).toBe(true) // reading again may complete it
  })

  it("starts no read once the window has closed", async () => {
    const controller = new AbortController()
    const list = jest.fn(async () => {
      controller.abort()
      return { results: [], has_more: false, next_cursor: null }
    })
    const result = await loadChildren([parent("a"), parent("b"), parent("c")], list, {
      ...noPace,
      signal: controller.signal,
    })
    expect(list).toHaveBeenCalledTimes(1)
    expect(result).toMatchObject({ truncated: true, failed: true })
  })

  it("starts each read through the pacer", async () => {
    const pace = jest.fn((call: () => Promise<unknown>) => call()) as unknown as Pacer
    const list = jest.fn(async () => ({ results: [], has_more: false, next_cursor: null }))
    await loadChildren([parent("a"), parent("b")], list, { pace })
    expect(pace).toHaveBeenCalledTimes(2)
  })
})
