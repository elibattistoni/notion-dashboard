import "server-only"
import { isFullPage, type Client } from "@notionhq/client"
import { toLocalISO } from "@/lib/data/format"
import {
  AREAS,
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
import { compactId, DOCUMENTS_DS, PROJECTS_DS, TASK_STATUS_PROPERTY_ID, TASKS_DS } from "./ids"
import { paceQuery, type Pacer } from "./pacing"

// Maps Work Hub rows to the app's model (lib/data/types.ts). Columns are found by their names in
// Notion (Status by its ID, so it survives a rename); a missing column or an unknown option reads as empty.

type RichText = { plain_text: string }[]
type Named = { name: string }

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
  relation?: { id: string }[]
  /** Relations: true when the query returned only the first entries (at most 25). */
  has_more?: boolean
  url?: string | null
}
export type Properties = Record<string, Property>

/** A page as this module needs it (a subset of the SDK's PageObjectResponse). */
export interface PageLike {
  id: string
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
    dependenciesTruncated: FULL_RELATIONS.some(name => p[name]?.has_more === true),
    branch: plainText(p.Branch?.rich_text) || null,
    prLink: p["PR link"]?.url || null,
    // Tasks have no Documents relation in Work Hub; linked docs come with the task detail work.
    docIds: [],
    // Needs the page body (one request per task); left to the list work.
    checklistProgress: null,
    lastEdited: toLocalISO(new Date(page.last_edited_time)),
  }
}

export function mapProject(page: PageLike): Project {
  return {
    id: compactId(page.id),
    name: titleOf(page.properties, "Untitled project"),
    area: option(select(page.properties, "Area"), AREAS),
    type: option(select(page.properties, "Type"), PROJECT_TYPES),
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

/** Every row of a data source, 100 per request (the API's maximum), each request paced (see pacing.ts). */
export async function queryAll(notion: Client, dataSourceId: string, pace: Pacer = paceQuery): Promise<PageLike[]> {
  const pages: PageLike[] = []
  let cursor: string | undefined
  do {
    const res = await pace(() =>
      notion.dataSources.query({ data_source_id: dataSourceId, page_size: 100, start_cursor: cursor }),
    )
    for (const r of res.results) if (isFullPage(r)) pages.push(r as unknown as PageLike)
    cursor = res.has_more ? (res.next_cursor ?? undefined) : undefined
  } while (cursor)
  return pages
}

/** Task relations the app reads in full. A query returns at most 25 entries per relation. */
export const FULL_RELATIONS = ["Blocked by", "Blocking"] as const

/** Upper bound for one relation: 10 requests of 100 entries. */
export const MAX_RELATION_PAGES = 10

/**
 * Every entry of a relation, from the page-property endpoint (100 per request, each request paced).
 * null when it couldn't be read in full; the caller keeps the first 25 and marks them as partial.
 */
export async function readRelation(
  notion: Client,
  pageId: string,
  propertyId: string,
  pace: Pacer = paceQuery,
): Promise<{ id: string }[] | null> {
  const ids: { id: string }[] = []
  let cursor: string | undefined
  try {
    for (let n = 0; n < MAX_RELATION_PAGES; n++) {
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
    return null // more than MAX_RELATION_PAGES pages
  } catch {
    return null
  }
}

/**
 * Reads the rest of every FULL_RELATIONS relation the query cut off at 25 entries, in place.
 * Costs nothing when no task has more than 25 (Work Hub today): only cut-off relations are read.
 */
export async function completeRelations(notion: Client, pages: PageLike[], pace: Pacer = paceQuery): Promise<void> {
  const reads: Promise<void>[] = []
  for (const page of pages) {
    for (const name of FULL_RELATIONS) {
      const property = page.properties[name]
      if (!property?.has_more) continue
      // The ID as the API returns it (already URL-encoded); the name as a fallback.
      const propertyId = property.id ?? encodeURIComponent(name)
      reads.push(
        readRelation(notion, page.id, propertyId, pace).then(all => {
          if (all) page.properties[name] = { ...property, relation: all, has_more: false }
        }),
      )
    }
  }
  await Promise.all(reads)
}

let inFlight: Promise<Workspace> | undefined

/**
 * Projects, tasks and docs: one query per data source and 100 rows (4 requests for Work Hub today,
 * about 1.1 s with the pacing), plus one request per 100 entries of a dependency relation longer than 25. Requests that arrive while a load runs (another tab, a quick reload)
 * share it instead of sending their own queries.
 */
export function loadWorkspace(): Promise<Workspace> {
  if (!inFlight) {
    const load = readWorkspace()
    inFlight = load
    void load
      .finally(() => {
        if (inFlight === load) inFlight = undefined
      })
      .catch(() => {}) // the callers handle the error; this chain only clears the shared load
  }
  return inFlight
}

async function readWorkspace(): Promise<Workspace> {
  const [projects, tasks, docs] = await readWithNotion(notion =>
    Promise.all([
      queryAll(notion, PROJECTS_DS),
      queryAll(notion, TASKS_DS).then(async pages => {
        await completeRelations(notion, pages)
        return pages
      }),
      queryAll(notion, DOCUMENTS_DS),
    ]),
  )
  return {
    projects: projects.map(mapProject).sort((a, b) => a.name.localeCompare(b.name)),
    tasks: tasks.map(mapTask),
    docs: docs.map(mapDoc),
  }
}
