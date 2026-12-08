import "server-only"
import { isFullPage, type Client } from "@notionhq/client"
import { toLocalISO } from "@/lib/data/format"
import { checklistOf, spanText } from "@/lib/data/tasks"
import { notionPageUrl } from "@/lib/data/links"
import type {
  BodyBlock,
  Comment,
  InNotionKind,
  RichSpan,
  TaskComments,
  TaskContent,
  TextBlockKind,
} from "@/lib/data/types"
import { readWithNotion } from "./client"
import { paceBlockRead, type Pacer } from "./pacing"
import { withReadSignal } from "./read-signal"
import { compactId, TASKS_DS } from "./ids"
import { plainText } from "./workspace"

// A task's page body and page-level comments: 3 requests for a typical task (page, blocks, comments),
// plus one per block with nested content (list sub-items, toggles, table rows), paced and within a
// fixed budget.
// Block comments are not read: they need one request per block (see the R0.0 API findings).

/** Upper bound on requests per list (100 items each), so a huge page can't make one window load run for long. */
export const MAX_PAGES = 5

/** Upper bound on the requests for nested blocks per window load (one per block with children). */
export const MAX_CHILD_LISTS = 12

/** How deep nested blocks are read: 3 levels below the page's own blocks, then bodyTruncated. */
export const MAX_DEPTH = 3

/**
 * Time for all nested reads of one load. The page, its blocks and its comments are already read and
 * wait in the same response, so a slow Notion can't hold the whole window for minutes: past this,
 * what was read shows and the body is marked incomplete.
 */
export const NESTED_BUDGET_MS = 8_000

/** The parts of a rich text item this module reads. */
export interface RichTextLike {
  plain_text: string
  href?: string | null
  annotations?: Partial<Record<"bold" | "italic" | "strikethrough" | "underline" | "code", boolean>>
}

/** The parts of a block this module reads. */
export interface BlockLike {
  id: string
  type: string
  has_children?: boolean
  [type: string]: unknown
}

/** The parts of a comment this module reads. */
export interface CommentLike {
  id: string
  created_time: string
  rich_text: RichTextLike[]
  display_name?: { resolved_name: string | null }
}

const TEXT_KINDS: Record<string, TextBlockKind> = {
  paragraph: "paragraph",
  quote: "quote",
  callout: "callout",
  bulleted_list_item: "bulleted",
  numbered_list_item: "numbered",
  toggle: "toggle",
}
const HEADINGS: Record<string, 1 | 2 | 3 | 4> = { heading_1: 1, heading_2: 2, heading_3: 3, heading_4: 4 }

/** Blocks drawn as one line that links to them in Notion (no image proxy, no embedded frames). */
const IN_NOTION: Record<string, InNotionKind> = { image: "image", embed: "embed", child_page: "sub-page" }

/**
 * Where an "open in Notion" line points: a sub-page is a page of its own (its block ID is its page ID);
 * an image or embed is a block in its page, reached with the block's ID as the URL's fragment.
 * Undefined without the page's ID.
 */
function inNotionHref(block: BlockLike, pageId: string | undefined): string | undefined {
  if (block.type === "child_page") return notionPageUrl(block.id)
  return pageId ? `${notionPageUrl(pageId)}#${compactId(block.id)}` : undefined
}

/** Blocks whose nested blocks the body shows, so their children are read. */
export function readsChildren(block: BlockLike): boolean {
  if (!block.has_children) return false
  return block.type in TEXT_KINDS || block.type in HEADINGS || block.type === "to_do" || block.type === "table"
}

/** Base for the relative links Notion puts on mentions of other pages. */
const NOTION_ORIGIN = "https://app.notion.com"

/** An http(s) or mailto URL, or undefined: no javascript:, data: or other schemes reach an href. */
export function safeHref(href: string | null | undefined): string | undefined {
  if (!href) return undefined
  try {
    const url = new URL(href, NOTION_ORIGIN)
    return ["http:", "https:", "mailto:"].includes(url.protocol) ? url.href : undefined
  } catch {
    return undefined
  }
}

export function mapRichText(items: RichTextLike[] | undefined): RichSpan[] {
  return (items ?? []).flatMap((item): RichSpan[] => {
    if (!item.plain_text) return []
    const span: RichSpan = { text: item.plain_text }
    const a = item.annotations ?? {}
    if (a.bold) span.bold = true
    if (a.italic) span.italic = true
    if (a.strikethrough) span.strikethrough = true
    if (a.underline) span.underline = true
    if (a.code) span.code = true
    const href = safeHref(item.href)
    if (href) span.href = href
    return [span]
  })
}

/**
 * The page body from its blocks; `children` holds the nested blocks read for a block id (see
 * readsChildren). Empty paragraphs are left out, as Notion's blank lines carry nothing. `pageId`
 * (the page the blocks belong to) lets an image or embed link to its place in Notion.
 */
export function mapBlocks(
  blocks: BlockLike[],
  children: Map<string, BlockLike[]> = new Map(),
  pageId?: string,
): BodyBlock[] {
  return blocks.flatMap((block): BodyBlock[] => {
    const value = (block[block.type] ?? {}) as {
      rich_text?: RichTextLike[]
      checked?: boolean
      language?: string
      has_column_header?: boolean
      has_row_header?: boolean
      is_toggleable?: boolean
      title?: string
    }
    const nested = () => mapBlocks(children.get(block.id) ?? [], children, pageId)
    const text = mapRichText(value.rich_text)
    if (block.type in TEXT_KINDS) {
      const kids = nested()
      if (text.length === 0 && kids.length === 0) return []
      return [{ kind: TEXT_KINDS[block.type], text, children: kids }]
    }
    if (block.type in HEADINGS) {
      const heading: BodyBlock = { kind: "heading", level: HEADINGS[block.type], text, children: nested() }
      return [value.is_toggleable ? { ...heading, toggleable: true } : heading]
    }
    if (block.type in IN_NOTION) {
      const line: BodyBlock = { kind: "inNotion", what: IN_NOTION[block.type] }
      const href = inNotionHref(block, pageId)
      if (href) line.href = href
      if (block.type === "child_page" && value.title) line.title = value.title
      return [line]
    }
    switch (block.type) {
      case "to_do":
        return [{ kind: "todo", text, checked: value.checked === true, children: nested() }]
      case "code":
        return [{ kind: "code", code: spanText(text), language: value.language || null }]
      case "divider":
        return [{ kind: "divider" }]
      case "table": {
        const rows = (children.get(block.id) ?? []).flatMap(row => {
          const cells = (row.table_row as { cells?: RichTextLike[][] } | undefined)?.cells
          return row.type === "table_row" && cells ? [cells.map(mapRichText)] : []
        })
        return [
          {
            kind: "table",
            columnHeader: value.has_column_header === true,
            rowHeader: value.has_row_header === true,
            rows,
          },
        ]
      }
      default:
        return [{ kind: "unsupported", type: block.type }]
    }
  })
}

type ChildList = (blockId: string) => Promise<Page<BlockLike>>

/** `promise`, or a rejection as soon as `signal` aborts (a read that ignores the signal can't hold the loop). */
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return promise
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason)
    signal.addEventListener("abort", onAbort, { once: true })
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort))
  })
}

/**
 * The nested blocks of `top`, level by level, one read after the other at the pace of `pace`: at most
 * MAX_CHILD_LISTS reads and MAX_DEPTH levels, one page (100 blocks) per block. A read that fails (a
 * block deleted meanwhile, a timeout, a rate limit the SDK's retries didn't clear) leaves that block
 * without children instead of failing the task: the page, the other blocks and the comments are
 * already read. `truncated` says something was left unread. Once `signal` is aborted (the window
 * closed, or the time for nested reads is up), no further read starts.
 * `failed` says part of it was left unread because a read failed or was stopped (reading again may
 * complete it), not because of the limits above (reading again changes nothing).
 */
export async function loadChildren(
  top: BlockLike[],
  list: ChildList,
  { pace = paceBlockRead, signal }: { pace?: Pacer; signal?: AbortSignal } = {},
): Promise<{ children: Map<string, BlockLike[]>; truncated: boolean; failed: boolean }> {
  const children = new Map<string, BlockLike[]>()
  let truncated = false
  let failed = false
  let requests = 0
  let level = top.filter(readsChildren)
  for (let depth = 0; level.length > 0; depth++) {
    if (depth >= MAX_DEPTH) return { children, truncated: true, failed }
    const next: BlockLike[] = []
    for (const block of level) {
      if (signal?.aborted) return { children, truncated: true, failed: true }
      if (requests >= MAX_CHILD_LISTS) return { children, truncated: true, failed }
      requests++
      try {
        const page = await pace(() =>
          signal?.aborted ? Promise.reject(signal.reason) : untilAborted(list(block.id), signal),
        )
        children.set(block.id, page.results)
        if (page.has_more) truncated = true
        next.push(...page.results.filter(readsChildren))
      } catch {
        truncated = true
        failed = true
      }
    }
    level = next
  }
  return { children, truncated, failed }
}

export function mapComments(comments: CommentLike[]): Comment[] {
  return [...comments]
    .sort((a, b) => a.created_time.localeCompare(b.created_time))
    .map(c => ({
      id: compactId(c.id),
      author: c.display_name?.resolved_name || "Unknown",
      created: toLocalISO(new Date(c.created_time)),
      text: plainText(c.rich_text),
      rich: mapRichText(c.rich_text),
    }))
}

type Page<T> = { results: T[]; has_more: boolean; next_cursor: string | null }

/** Up to MAX_PAGES pages of a list; `truncated` says Notion had more. */
export async function listAll<T>(
  list: (cursor: string | undefined) => Promise<Page<T>>,
): Promise<{ items: T[]; truncated: boolean }> {
  const items: T[] = []
  let cursor: string | undefined
  for (let i = 0; i < MAX_PAGES; i++) {
    const res = await list(cursor)
    items.push(...res.results)
    if (!res.has_more || !res.next_cursor) return { items, truncated: false }
    cursor = res.next_cursor
  }
  return { items, truncated: true }
}

/** The parts of a page this module reads to check it is a Tasks row. */
export interface ParentLike {
  parent?: { type: string; data_source_id?: string }
}

/** True for a row of the Tasks data source (the content route serves tasks only). */
export function isTaskPage(page: ParentLike): boolean {
  return (
    page.parent?.type === "data_source_id" &&
    typeof page.parent.data_source_id === "string" &&
    compactId(page.parent.data_source_id) === compactId(TASKS_DS)
  )
}

/**
 * Body and comments of a task page, or null when the ID is not a Tasks row (e.g. a doc or a project
 * shared with the same integration). The page is fetched in parallel with the lists, so the check adds
 * a request but no waiting. The page check decides first: a page that isn't a task is null whatever
 * the other two reads did, and nothing they read is returned.
 * Every request stops when `signal` aborts (the window closed or another task opened), the page and
 * list reads and their next pages included.
 * The ID's format is checked by the caller (see isCompactId).
 */
export async function loadTaskContent(pageId: string, signal?: AbortSignal): Promise<TaskContent | null> {
  const scoped = <T>(read: () => Promise<T>) => (signal ? withReadSignal(signal, read) : read())
  const [page, blocks, comments] = await scoped(() =>
    readWithNotion(async (notion: Client) => {
      const reads = [
        listAll(cursor => notion.blocks.children.list({ block_id: pageId, page_size: 100, start_cursor: cursor })),
        listAll(cursor => notion.comments.list({ block_id: pageId, page_size: 100, start_cursor: cursor })),
      ] as const
      // Settled now, so a list error while the page check runs is never an unhandled rejection.
      for (const r of reads) r.catch(() => {})
      const page = await notion.pages.retrieve({ page_id: pageId }) // its error (e.g. 404) is the answer
      if (!isFullPage(page) || !isTaskPage(page as ParentLike)) return [null, null, null] as const
      return [page, await reads[0], await reads[1]] as const
    }),
  )
  if (!page || !blocks || !comments) return null
  const top = blocks.items as BlockLike[]
  // loadChildren keeps what it could read, so an error there (even a 401) leaves the body partial.
  // The nested reads stop when the window closes (`signal`) or their time is up, in flight too.
  const budget = new AbortController()
  const timer = setTimeout(() => budget.abort(new Error("Nested reads took too long.")), NESTED_BUDGET_MS)
  const stop = signal ? AbortSignal.any([signal, budget.signal]) : budget.signal
  let nested: Awaited<ReturnType<typeof loadChildren>>
  try {
    nested = await readWithNotion(notion =>
      withReadSignal(stop, () =>
        loadChildren(
          top,
          blockId =>
            notion.blocks.children.list({ block_id: blockId, page_size: 100 }) as unknown as Promise<Page<BlockLike>>,
          { signal: stop },
        ),
      ),
    )
  } finally {
    clearTimeout(timer)
  }
  const body = mapBlocks(top, nested.children, pageId)
  return {
    body,
    checklist: checklistOf(body),
    comments: mapComments(comments.items as CommentLike[]),
    bodyTruncated: blocks.truncated || nested.truncated,
    bodyReadFailed: nested.failed,
    commentsTruncated: comments.truncated,
  }
}

/**
 * The page-level comments of a task alone, for an open window's comment poll, or null when the ID is
 * not a Tasks row: the same check as loadTaskContent, on the page's current parent (a page moved out of
 * Tasks stops being served at once). The page is read first and the comments only for a task, so no
 * other page's comments are ever read: 2 requests (comments up to MAX_PAGES for a task with more than
 * 100, like the window's first load). The requests stop when `signal` aborts (the window closed).
 */
export async function loadTaskComments(pageId: string, signal?: AbortSignal): Promise<TaskComments | null> {
  const read = () =>
    readWithNotion(async (notion: Client) => {
      const page = await notion.pages.retrieve({ page_id: pageId }) // its error (e.g. 404) is the answer
      if (!isFullPage(page) || !isTaskPage(page as ParentLike)) return null
      return listAll(cursor => notion.comments.list({ block_id: pageId, page_size: 100, start_cursor: cursor }))
    })
  const comments = await (signal ? withReadSignal(signal, read) : read())
  if (!comments) return null
  return { comments: mapComments(comments.items as CommentLike[]), commentsTruncated: comments.truncated }
}
