import "server-only"
import { isFullPage, type Client } from "@notionhq/client"
import { toLocalISO } from "@/lib/data/format"
import type { ChecklistItem, Comment, TaskContent } from "@/lib/data/types"
import { readWithNotion } from "./client"
import { compactId, TASKS_DS } from "./ids"
import { plainText } from "./workspace"

// A task's page body and page-level comments: 3 requests for a typical task (page, blocks, comments).
// Only top-level text blocks are read; nested blocks, rich formatting and block comments are left to
// the task detail work (block comments need one request per block, see the R0.0 API findings).

/** Upper bound on requests per list (100 items each), so a huge page can't make one window load run for long. */
export const MAX_PAGES = 5

type RichText = { plain_text: string }[]

/** The parts of a block this module reads. */
export interface BlockLike {
  type: string
  [type: string]: unknown
}

/** The parts of a comment this module reads. */
export interface CommentLike {
  id: string
  created_time: string
  rich_text: RichText
  display_name?: { resolved_name: string | null }
}

const TEXT_BLOCKS = new Set([
  "paragraph",
  "heading_1",
  "heading_2",
  "heading_3",
  "bulleted_list_item",
  "numbered_list_item",
  "quote",
  "callout",
  "toggle",
])

export function mapBlocks(blocks: BlockLike[]): Pick<TaskContent, "description" | "checklist"> {
  const description: string[] = []
  const checklist: ChecklistItem[] = []
  for (const block of blocks) {
    const value = block[block.type] as { rich_text?: RichText; checked?: boolean } | undefined
    const text = plainText(value?.rich_text)
    if (block.type === "to_do") {
      if (text) checklist.push({ text, checked: value?.checked === true })
    } else if (TEXT_BLOCKS.has(block.type) && text) {
      description.push(text)
    }
  }
  return { description, checklist }
}

export function mapComments(comments: CommentLike[]): Comment[] {
  return [...comments]
    .sort((a, b) => a.created_time.localeCompare(b.created_time))
    .map(c => ({
      id: compactId(c.id),
      author: c.display_name?.resolved_name || "Unknown",
      created: toLocalISO(new Date(c.created_time)),
      text: plainText(c.rich_text),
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
 * The ID's format is checked by the caller (see isCompactId).
 */
export async function loadTaskContent(pageId: string): Promise<TaskContent | null> {
  const [page, blocks, comments] = await readWithNotion(async (notion: Client) => {
    const reads = [
      listAll(cursor => notion.blocks.children.list({ block_id: pageId, page_size: 100, start_cursor: cursor })),
      listAll(cursor => notion.comments.list({ block_id: pageId, page_size: 100, start_cursor: cursor })),
    ] as const
    // Settled now, so a list error while the page check runs is never an unhandled rejection.
    for (const r of reads) r.catch(() => {})
    const page = await notion.pages.retrieve({ page_id: pageId }) // its error (e.g. 404) is the answer
    if (!isFullPage(page) || !isTaskPage(page as ParentLike)) return [null, null, null] as const
    return [page, await reads[0], await reads[1]] as const
  })
  if (!page || !blocks || !comments) return null
  return {
    ...mapBlocks(blocks.items as BlockLike[]),
    comments: mapComments(comments.items as CommentLike[]),
    bodyTruncated: blocks.truncated,
    commentsTruncated: comments.truncated,
  }
}
