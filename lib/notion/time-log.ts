import "server-only"
import { isFullPage } from "@notionhq/client"
import { toLocalISO } from "@/lib/data/format"
import { TIME_SOURCES, type TaskTimeLog, type TimeEntry, type TimeSource } from "@/lib/data/types"
import { readWithNotion } from "./client"
import { listAll } from "./content"
import { compactId, TIME_LOG_DS } from "./ids"
import { paceQuery } from "./pacing"
import { withReadSignal } from "./read-signal"
import { localDate, minutesOf, type PageLike } from "./workspace"

// A task's Time log entries, for the task window's Time log panel: one query on the Time log data
// source for the rows whose Task is this task, paced like every other query.
//
// No page check first (unlike the content and comments routes): the query only ever returns Time log
// rows, so a wrong ID (a doc, a project, any page) gets an empty list and reads nothing else.

/** Pages of 100 entries one load reads: 1, as the busiest task has 14 today (9 Dec 2026). */
export const TIME_LOG_MAX_PAGES = 1

/** A Time log row as this module needs it. */
export type TimeLogPage = PageLike & { created_time: string }

export function mapTimeEntry(page: TimeLogPage): TimeEntry {
  const p = page.properties
  const source = p.Source?.select?.name
  return {
    id: compactId(page.id),
    start: localDate(p.Start?.date?.start) ?? toLocalISO(new Date(page.created_time)),
    minutes: minutesOf(p.Minutes),
    source: TIME_SOURCES.includes(source as TimeSource) ? (source as TimeSource) : null,
  }
}

/** Newest first. Starts are local times of the same shape, so they sort as text. */
export function mapTimeLog(pages: TimeLogPage[], truncated: boolean): TaskTimeLog {
  const entries = pages.map(mapTimeEntry).sort((a, b) => b.start.localeCompare(a.start))
  return { entries, truncated }
}

export async function loadTaskTimeLog(taskId: string, signal?: AbortSignal): Promise<TaskTimeLog> {
  const read = () =>
    readWithNotion(notion =>
      listAll(
        cursor =>
          paceQuery(() =>
            notion.dataSources.query({
              data_source_id: TIME_LOG_DS,
              page_size: 100,
              start_cursor: cursor,
              filter: { property: "Task", relation: { contains: taskId } },
              sorts: [{ property: "Start", direction: "descending" }],
            }),
          ),
        TIME_LOG_MAX_PAGES,
      ),
    )
  const { items, truncated } = await (signal ? withReadSignal(signal, read) : read())
  const pages = items.filter(isFullPage) as unknown as TimeLogPage[]
  return mapTimeLog(pages, truncated)
}
