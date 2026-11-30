import { apiError, apiJson, notionErrorResponse } from "@/lib/notion/api"
import { loadTaskComments } from "@/lib/notion/content"
import { isCompactId } from "@/lib/notion/ids"

// Local build only (the .local.ts extension, see next.config.ts): the demo export has no API.
// An open task window polls this (comments don't change a page's Last edited): 2 Notion requests.
export const dynamic = "force-dynamic"

export async function GET(request: Request, { params }: { params: Promise<{ taskId: string }> }) {
  const { taskId } = await params
  if (!isCompactId(taskId)) return apiError("Not a task ID.", 400)
  try {
    // Only rows of the Tasks data source, checked on the page's current parent: the comments of a doc,
    // a project or a page moved out of Tasks are never served. The browser aborts when the window
    // closes or another task opens.
    const comments = await loadTaskComments(taskId, request.signal)
    return comments ? apiJson(comments) : apiError("Task not found in the Tasks database.", 404)
  } catch (e) {
    return notionErrorResponse(e)
  }
}
