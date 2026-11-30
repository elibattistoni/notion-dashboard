import { apiError, apiJson, notionErrorResponse } from "@/lib/notion/api"
import { loadTaskComments } from "@/lib/notion/content"
import { isCompactId } from "@/lib/notion/ids"
import { isKnownTask } from "@/lib/notion/live-workspace"

// Local build only (the .local.ts extension, see next.config.ts): the demo export has no API.
// An open task window polls this (comments don't change a page's Last edited): one Notion request.
export const dynamic = "force-dynamic"

export async function GET(request: Request, { params }: { params: Promise<{ taskId: string }> }) {
  const { taskId } = await params
  if (!isCompactId(taskId)) return apiError("Not a task ID.", 400)
  try {
    // Only rows of the Tasks data source: the comments of a doc or project shared with the same
    // connection are never served. Checked against the live snapshot, without asking Notion.
    if (!(await isKnownTask(taskId))) return apiError("Task not found in the Tasks database.", 404)
    // The browser aborts when the window closes or another task opens.
    return apiJson(await loadTaskComments(taskId, request.signal))
  } catch (e) {
    return notionErrorResponse(e)
  }
}
