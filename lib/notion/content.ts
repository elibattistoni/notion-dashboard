import "server-only"
import type { Client } from "@notionhq/client"
import { toLocalISO } from "@/lib/data/format"
import type { ChecklistItem, Comment, TaskContent } from "@/lib/data/types"
import { readWithNotion } from "./client"
import { compactId } from "./ids"
import { plainText } from "./workspace"

// A task's page body and page-level comments: 2 requests for a typical task.
// Only top-level text blocks are read; nested blocks, rich formatting and block comments are left to
// the task detail work (block comments need one request per block, see the R0.0 API findings).

/** Upper bound on requests per list, so a huge page can't make one window load run for long. */
const MAX_PAGES = 5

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

async function listAll<T>(list: (cursor: string | undefined) => Promise<Page<T>>): Promise<T[]> {
  const items: T[] = []
  let cursor: string | undefined
  for (let i = 0; i < MAX_PAGES; i++) {
    const res = await list(cursor)
    items.push(...res.results)
    if (!res.has_more || !res.next_cursor) break
    cursor = res.next_cursor
  }
  return items
}

/** Body and comments of a task page. The ID is checked by the caller (see isCompactId). */
export async function loadTaskContent(pageId: string): Promise<TaskContent> {
  const [blocks, comments] = await readWithNotion((notion: Client) =>
    Promise.all([
      listAll(cursor =>
        notion.blocks.children.list({ block_id: pageId, page_size: 100, start_cursor: cursor }),
      ) as Promise<BlockLike[]>,
      listAll(cursor => notion.comments.list({ block_id: pageId, page_size: 100, start_cursor: cursor })) as Promise<
        CommentLike[]
      >,
    ]),
  )
  return { ...mapBlocks(blocks), comments: mapComments(comments) }
}
