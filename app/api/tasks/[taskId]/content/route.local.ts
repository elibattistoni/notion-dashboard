import { apiError, apiJson, notionErrorResponse } from "@/lib/notion/api"
import { loadTaskContent } from "@/lib/notion/content"
import { isCompactId } from "@/lib/notion/ids"

// Local build only (the .local.ts extension, see next.config.ts): the demo export has no API.
export const dynamic = "force-dynamic"

export async function GET(_request: Request, { params }: { params: Promise<{ taskId: string }> }) {
  const { taskId } = await params
  if (!isCompactId(taskId)) return apiError("Not a task ID.", 400)
  try {
    return apiJson(await loadTaskContent(taskId))
  } catch (e) {
    return notionErrorResponse(e)
  }
}
