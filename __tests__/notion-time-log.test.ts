/** @jest-environment node */
import { readWithNotion } from "@/lib/notion/client"
import { currentReadSignal } from "@/lib/notion/read-signal"
import { TIME_LOG_DS } from "@/lib/notion/ids"
import { loadTaskTimeLog, mapTimeEntry, TIME_LOG_MAX_PAGES, type TimeLogPage } from "@/lib/notion/time-log"
import { toLocalISO } from "@/lib/data/format"

jest.mock("@/lib/notion/client", () => ({ readWithNotion: jest.fn() }))
jest.mock("@/lib/notion/pacing", () => ({
  ...jest.requireActual("@/lib/notion/pacing"),
  paceQuery: (call: () => Promise<unknown>) => call(),
}))
const mockedRead = jest.mocked(readWithNotion) as unknown as jest.Mock<
  Promise<unknown>,
  [(notion: unknown) => Promise<unknown>]
>

// Made-up rows in the shape the Notion API returns (AGENTS.md: no real Notion content in tests).
const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`
const TASK = "00000000000040008000000000000001"

function entryPage(n: number, props: { start?: string | null; minutes?: unknown; source?: string | null } = {}) {
  const { start = "2026-12-08T09:00:00.000Z", minutes = { type: "number", number: 30 }, source = "Claude" } = props
  return {
    object: "page",
    id: ID(n),
    url: `https://app.notion.com/p/${n}`,
    created_time: "2026-12-08T10:15:00.000Z",
    last_edited_time: "2026-12-08T10:15:00.000Z",
    properties: {
      Name: { type: "title", title: [{ plain_text: "Made-up entry" }] },
      Start: { type: "date", date: start === null ? null : { start } },
      Minutes: { type: "formula", formula: minutes },
      Source: { type: "select", select: source === null ? null : { name: source } },
    },
  }
}

/** A Notion client whose Time log query answers `pages` (in one page, or more when `hasMore`). */
function fakeNotion(pages: object[], hasMore = false) {
  const query = jest.fn().mockResolvedValue({ results: pages, has_more: hasMore, next_cursor: hasMore ? "c2" : null })
  mockedRead.mockImplementation(read => read({ dataSources: { query } }))
  return query
}

beforeEach(() => mockedRead.mockReset())

describe("mapTimeEntry", () => {
  it("maps start, minutes and source", () => {
    expect(mapTimeEntry(entryPage(2) as TimeLogPage)).toEqual({
      id: "00000000000040008000000000000002",
      start: toLocalISO(new Date("2026-12-08T09:00:00.000Z")),
      minutes: 30,
      source: "Claude",
    })
  })

  it("uses the time the row was created when it has no Start (a manual row with minutes only)", () => {
    expect(mapTimeEntry(entryPage(2, { start: null }) as TimeLogPage).start).toBe(
      toLocalISO(new Date("2026-12-08T10:15:00.000Z")),
    )
    expect(mapTimeEntry(entryPage(2, { start: "2026-12-07" }) as TimeLogPage).start).toBe("2026-12-07")
  })

  it("reads minutes Notion couldn't work out, and unknown or empty sources, as null", () => {
    const entry = mapTimeEntry(entryPage(2, { minutes: { type: "unsupported" }, source: "Gemini" }) as TimeLogPage)
    expect(entry).toMatchObject({ minutes: null, source: null })
    expect(mapTimeEntry(entryPage(2, { source: null }) as TimeLogPage).source).toBeNull()
  })
})

describe("loadTaskTimeLog", () => {
  it("sends one query for the task's rows, and lists them newest first", async () => {
    const query = fakeNotion([
      entryPage(2, { start: "2026-12-06T09:00:00.000Z" }),
      entryPage(3, { start: "2026-12-08T09:00:00.000Z" }),
      entryPage(4, { start: null }), // created 8 Dec, 10:15
    ])
    const log = await loadTaskTimeLog(TASK)
    expect(query).toHaveBeenCalledTimes(1)
    expect(query).toHaveBeenCalledWith(
      expect.objectContaining({
        data_source_id: TIME_LOG_DS,
        page_size: 100,
        filter: { property: "Task", relation: { contains: TASK } },
      }),
    )
    expect(log.entries.map(e => e.id.slice(-1))).toEqual(["4", "3", "2"])
    expect(log.truncated).toBe(false)
  })

  it(`reads at most ${TIME_LOG_MAX_PAGES} page of 100 and says when Notion has more`, async () => {
    const query = fakeNotion([entryPage(2)], true)
    const log = await loadTaskTimeLog(TASK)
    expect(query).toHaveBeenCalledTimes(TIME_LOG_MAX_PAGES)
    expect(log).toMatchObject({ entries: [expect.objectContaining({ minutes: 30 })], truncated: true })
  })

  it("leaves out results that aren't full pages", async () => {
    fakeNotion([{ object: "page", id: ID(5) }, entryPage(2)])
    expect((await loadTaskTimeLog(TASK)).entries).toHaveLength(1)
  })

  it("sends the query with the request's signal, so a closed panel stops it", async () => {
    const controller = new AbortController()
    let seen: AbortSignal | undefined
    mockedRead.mockImplementation(read =>
      read({
        dataSources: {
          query: async () => {
            seen = currentReadSignal()
            return { results: [], has_more: false, next_cursor: null }
          },
        },
      }),
    )
    await loadTaskTimeLog(TASK, controller.signal)
    expect(seen).toBe(controller.signal)
  })
})
