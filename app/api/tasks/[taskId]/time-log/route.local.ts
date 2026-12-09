import { apiError, apiJson, notionErrorResponse } from "@/lib/notion/api"
import { isCompactId } from "@/lib/notion/ids"
import { loadTaskTimeLog } from "@/lib/notion/time-log"

// Local build only (the .local.ts extension, see next.config.ts): the demo export has no API.
// The task window's Time log panel loads this when it opens: 1 Notion request.
export const dynamic = "force-dynamic"

export async function GET(request: Request, { params }: { params: Promise<{ taskId: string }> }) {
  const { taskId } = await params
  if (!isCompactId(taskId)) return apiError("Not a task ID.", 400)
  try {
    // Only Time log rows whose Task is this ID (see lib/notion/time-log.ts). The browser aborts when
    // the panel or the window closes.
    return apiJson(await loadTaskTimeLog(taskId, request.signal))
  } catch (e) {
    return notionErrorResponse(e)
  }
}
