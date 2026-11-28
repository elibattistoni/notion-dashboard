import "server-only"
import { isFullPage } from "@notionhq/client"
import { getNotion } from "./client"
import { TASKS_DS } from "./ids"

export type TaskSummary = {
  id: string
  url: string
  name: string
  status: string | null
  lastEdited: string
}

/** The most recently edited task (one request). */
export async function getLatestTask(): Promise<TaskSummary | null> {
  const notion = await getNotion()
  const res = await notion.dataSources.query({
    data_source_id: TASKS_DS,
    sorts: [{ timestamp: "last_edited_time", direction: "descending" }],
    page_size: 1,
  })
  const page = res.results.find(isFullPage)
  if (!page) return null
  const props = page.properties as Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
  return {
    id: page.id,
    url: page.url,
    name: (props.Name?.title ?? []).map((t: { plain_text: string }) => t.plain_text).join(""),
    status: props.Status?.status?.name ?? null,
    lastEdited: page.last_edited_time,
  }
}
