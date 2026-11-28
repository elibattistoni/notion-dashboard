import "server-only"
import { isFullPage } from "@notionhq/client"
import { readWithNotion } from "./client"
import { TASKS_DS } from "./ids"

export type TaskSummary = {
  id: string
  url: string
  name: string
  status: string | null
  lastEdited: string
}

type Property = { type: string; title?: { plain_text: string }[]; status?: { name: string } | null }

/** The page's title, found by property type (not by name, which can be renamed). */
export function titleOf(properties: Record<string, Property>): string {
  const title = Object.values(properties).find(p => p.type === "title")
  const text = (title?.title ?? [])
    .map(t => t.plain_text)
    .join("")
    .trim()
  return text || "Untitled task"
}

/** The most recently edited task (one request). */
export async function getLatestTask(): Promise<TaskSummary | null> {
  const res = await readWithNotion(notion =>
    notion.dataSources.query({
      data_source_id: TASKS_DS,
      sorts: [{ timestamp: "last_edited_time", direction: "descending" }],
      page_size: 1,
    }),
  )
  const page = res.results.find(isFullPage)
  if (!page) return null
  const props = page.properties as Record<string, Property>
  const status = Object.values(props).find(p => p.type === "status")?.status?.name ?? null
  return { id: page.id, url: page.url, name: titleOf(props), status, lastEdited: page.last_edited_time }
}
