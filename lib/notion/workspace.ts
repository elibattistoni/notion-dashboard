import "server-only"
import { isFullPage, type Client } from "@notionhq/client"
import { toLocalISO } from "@/lib/data/format"
import {
  AREAS,
  STAGES,
  DOC_TYPES,
  PRIORITIES,
  PROJECT_TYPES,
  RELEASES,
  STATUSES,
  TAGS,
  TASK_TYPES,
  type Doc,
  type Project,
  type Task,
  type Workspace,
} from "@/lib/data/types"
import { readWithNotion } from "./client"
import { isUnauthorized } from "./errors"
import { compactId, DOCUMENTS_DS, PROJECTS_DS, TASK_STATUS_PROPERTY_ID, TASKS_DS } from "./ids"
import { paceQuery, type Pacer } from "./pacing"

// Maps Work Hub rows to the app's model (lib/data/types.ts). Columns are found by their names in
// Notion (Status by its ID, so it survives a rename); a missing column or an unknown option reads as empty.

type RichText = { plain_text: string }[]
type Named = { name: string }
/** A formula's or rollup's result: only number results are read; any other type (e.g. "unsupported") is unknown. */
type Calculated = { type: string; number?: number | null }

/** The parts of a Notion property value this module reads. */
export interface Property {
  id?: string
  type: string
  title?: RichText
  rich_text?: RichText
  status?: Named | null
  select?: Named | null
  multi_select?: Named[]
  date?: { start: string } | null
  number?: number | null
  formula?: Calculated
  rollup?: Calculated
  relation?: { id: string }[]
  /** Relations: true when the query returned only the first entries (at most 25). */
  has_more?: boolean
  url?: string | null
}
export type Properties = Record<string, Property>

/** A page as this module needs it (a subset of the SDK's PageObjectResponse). */
export interface PageLike {
  id: string
  created_time: string
  last_edited_time: string
  properties: Properties
}

export const plainText = (text: RichText | undefined) =>
  (text ?? [])
    .map(t => t.plain_text)
    .join("")
    .trim()

/** The page's title, found by property type (not by name, which can be renamed). */
export function titleOf(properties: Properties, fallback = "Untitled task"): string {
  const title = Object.values(properties).find(p => p.type === "title")
  return plainText(title?.title) || fallback
}

/** The task's workflow status, from the Status column found by its ID (it survives a rename). */
export function statusOf(properties: Properties): string | null {
  const status = Object.values(properties).find(p => p.id === TASK_STATUS_PROPERTY_ID) ?? properties.Status
  return status?.status?.name ?? null
}

/** The value if it is one of the known options, else null (e.g. an option added in Notion later). */
function option<T extends string>(value: string | null | undefined, allowed: readonly T[]): T | null {
  return allowed.includes(value as T) ? (value as T) : null
}

const select = (props: Properties, name: string) => props[name]?.select?.name ?? null
const relationIds = (props: Properties, name: string) => (props[name]?.relation ?? []).map(r => compactId(r.id))
const firstRelation = (props: Properties, name: string) => relationIds(props, name)[0] ?? null

/**
 * A Notion date as the app stores it: a date stays YYYY-MM-DD; a date-time becomes local time
 * (YYYY-MM-DDTHH:MM:SS) on this machine, which is also the browser's machine.
 */
export function localDate(value: string | null | undefined): string | null {
  if (!value) return null
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : toLocalISO(new Date(value))
}

/**
 * Whole minutes from a formula or rollup that returns a number (Tasks › Time spent (min), Time log ›
 * Minutes). null when the column is missing or Notion couldn't work it out ("unsupported", "incomplete").
 */
export function minutesOf(property: Property | undefined): number | null {
  const result = property?.type === "rollup" ? property.rollup : property?.type === "formula" ? property.formula : null
  const n = result?.type === "number" ? result.number : null
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? Math.round(n) : null
}

export function mapTask(page: PageLike): Task {
  const p = page.properties
  const due = p.Due?.date?.start ?? null
  return {
    id: compactId(page.id),
    name: titleOf(p),
    projectId: firstRelation(p, "Project"),
    // A status Notion has and the app doesn't know yet is shown as todo rather than hidden.
    status: option(statusOf(p), STATUSES) ?? "todo",
    priority: option(select(p, "Priority"), PRIORITIES),
    type: option(select(p, "Type"), TASK_TYPES) ?? "task",
    release: option(select(p, "Release"), RELEASES),
    tags: (p.Tags?.multi_select ?? []).map(t => option(t.name, TAGS)).filter(t => t !== null),
    due: due ? due.slice(0, 10) : null,
    start: localDate(p.Start?.date?.start),
    completed: localDate(p.Completed?.date?.start),
    parentId: firstRelation(p, "Parent task"),
    blockedBy: relationIds(p, "Blocked by"),
    blocking: relationIds(p, "Blocking"),
    // Still true after completeRelations only when reading the rest failed.
    blockedByTruncated: p["Blocked by"]?.has_more === true,
    blockingTruncated: p["Blocking"]?.has_more === true,
    branch: plainText(p.Branch?.rich_text) || null,
    prLink: p["PR link"]?.url || null,
    // Tasks have no Documents relation in Work Hub; linked docs come with the task detail work.
    // Needs the page body (one request per task); left to the list work.
    checklistProgress: null,
    timeSpentMin: minutesOf(p["Time spent (min)"]),
    // The rollup sums what Notion loads with the page: at most 25 entries of the relation.
    timeSpentPartial: p["Time log"]?.has_more === true,
    created: toLocalISO(new Date(page.created_time)),
    lastEdited: toLocalISO(new Date(page.last_edited_time)),
  }
}

export function mapProject(page: PageLike): Project {
  return {
    id: compactId(page.id),
    name: titleOf(page.properties, "Untitled project"),
    area: option(select(page.properties, "Area"), AREAS),
    type: option(select(page.properties, "Type"), PROJECT_TYPES),
    stage: option(select(page.properties, "Stage"), STAGES),
  }
}

export function mapDoc(page: PageLike): Doc {
  return {
    id: compactId(page.id),
    name: titleOf(page.properties, "Untitled doc"),
    projectId: firstRelation(page.properties, "Project"),
    type: option(select(page.properties, "Type"), DOC_TYPES),
    lastEdited: toLocalISO(new Date(page.last_edited_time)),
  }
}

/** A query filter, as dataSources.query takes it. */
export type QueryFilter = NonNullable<Parameters<Client["dataSources"]["query"]>[0]["filter"]>

/** Rows whose Last edited is at or after `sinceISO` (a UTC ISO date-time). */
export const editedSince = (sinceISO: string): QueryFilter => ({
  timestamp: "last_edited_time",
  last_edited_time: { on_or_after: sinceISO },
})

/**
 * Every row of a data source (or only the rows matching `filter`), 100 per request (the API's
 * maximum), each request paced (see pacing.ts).
 */
export async function queryAll(
  notion: Client,
  dataSourceId: string,
  pace: Pacer = paceQuery,
  filter?: QueryFilter,
): Promise<PageLike[]> {
  const pages: PageLike[] = []
  let cursor: string | undefined
  do {
    const res = await pace(() =>
      notion.dataSources.query({
        data_source_id: dataSourceId,
        page_size: 100,
        start_cursor: cursor,
        ...(filter && { filter }),
      }),
    )
    for (const r of res.results) if (isFullPage(r)) pages.push(r as unknown as PageLike)
    cursor = res.has_more ? (res.next_cursor ?? undefined) : undefined
  } while (cursor)
  return pages
}

/** Task relations the app reads in full. A query returns at most 25 entries per relation. */
export const FULL_RELATIONS = ["Blocked by", "Blocking"] as const

/**
 * Most page-property requests one workspace load may send for long relations, across all tasks:
 * about 3.5 s with the pacing. Relations beyond it keep their first 25 entries and are marked partial.
 */
export const MAX_RELATION_REQUESTS = 10

/** Requests left for long relations in one workspace load, shared by every readRelation call. */
export type RelationBudget = { left: number }

/**
 * Every entry of a relation, from the page-property endpoint (100 per request, each request paced).
 * null when it couldn't be read in full (an error, or the budget ran out); the caller keeps the
 * first 25 and marks them as partial. A 401 is thrown, so readWithNotion can renew the token.
 */
export async function readRelation(
  notion: Client,
  pageId: string,
  propertyId: string,
  pace: Pacer = paceQuery,
  budget: RelationBudget = { left: MAX_RELATION_REQUESTS },
): Promise<{ id: string }[] | null> {
  const ids: { id: string }[] = []
  let cursor: string | undefined
  try {
    for (;;) {
      if (budget.left <= 0) return null
      budget.left--
      const res = await pace(() =>
        notion.pages.properties.retrieve({
          page_id: pageId,
          property_id: propertyId,
          page_size: 100,
          start_cursor: cursor,
        }),
      )
      if (res.object !== "list") return null
      for (const item of res.results) if (item.type === "relation") ids.push({ id: item.relation.id })
      if (!res.has_more) return ids
      cursor = res.next_cursor ?? undefined
      if (!cursor) return null
    }
  } catch (e) {
    if (isUnauthorized(e)) throw e
    return null
  }
}

/** Runs a read with a Notion client: readWithNotion in the app (renews the token on a 401). */
export type NotionRead = <T>(read: (notion: Client) => Promise<T>) => Promise<T>

/**
 * Reads the rest of every FULL_RELATIONS relation the query cut off at 25 entries, in place, within
 * one shared budget of MAX_RELATION_REQUESTS requests. Costs nothing when no task has more than 25
 * (Work Hub today): only cut-off relations are read.
 *
 * Each relation goes through `withNotion` on its own, so a 401 renews the token and retries only that
 * relation (its requests still count against the same budget), instead of reloading the workspace.
 */
export async function completeRelations(
  withNotion: NotionRead,
  pages: PageLike[],
  pace: Pacer = paceQuery,
  budget: RelationBudget = { left: MAX_RELATION_REQUESTS },
): Promise<void> {
  const reads: Promise<void>[] = []
  for (const page of pages) {
    for (const name of FULL_RELATIONS) {
      const property = page.properties[name]
      if (!property?.has_more) continue
      // The ID as the API returns it (already URL-encoded); the name as a fallback.
      const propertyId = property.id ?? encodeURIComponent(name)
      reads.push(
        withNotion(notion => readRelation(notion, page.id, propertyId, pace, budget)).then(all => {
          if (all) page.properties[name] = { ...property, relation: all, has_more: false }
        }),
      )
    }
  }
  await Promise.all(reads)
}

/**
 * Projects, tasks and docs: one query per data source and 100 rows (4 requests for Work Hub today,
 * about 1.1 s with the pacing), plus one request per 100 entries of a dependency relation longer than
 * 25 (at most MAX_RELATION_REQUESTS per load).
 *
 * With `sinceISO`, only the rows edited at or after it (live updates, see live-workspace.ts): one
 * query per data source, usually returning a handful of rows. Rows in the trash never come back.
 */
export async function readWorkspace(sinceISO?: string): Promise<Workspace> {
  const filter = sinceISO ? editedSince(sinceISO) : undefined
  const [projects, tasks, docs] = await readWithNotion(notion =>
    Promise.all([
      queryAll(notion, PROJECTS_DS, paceQuery, filter),
      queryAll(notion, TASKS_DS, paceQuery, filter).then(async pages => {
        await completeRelations(readWithNotion, pages)
        return pages
      }),
      queryAll(notion, DOCUMENTS_DS, paceQuery, filter),
    ]),
  )
  return {
    projects: projects.map(mapProject).sort((a, b) => a.name.localeCompare(b.name)),
    tasks: tasks.map(mapTask),
    docs: docs.map(mapDoc),
  }
}
