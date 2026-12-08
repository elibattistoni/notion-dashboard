import { apiError, apiJson, notionErrorResponse } from "@/lib/notion/api"
import { loadDocContent } from "@/lib/notion/content"
import { isCompactId } from "@/lib/notion/ids"

// Local build only (the .local.ts extension, see next.config.ts): the demo export has no API.
export const dynamic = "force-dynamic"

export async function GET(request: Request, { params }: { params: Promise<{ docId: string }> }) {
  const { docId } = await params
  if (!isCompactId(docId)) return apiError("Not a doc ID.", 400)
  try {
    // The browser aborts when the window closes or another doc opens: no more block reads then.
    const content = await loadDocContent(docId, request.signal)
    return content ? apiJson(content) : apiError("Doc not found in the Documents database.", 404)
  } catch (e) {
    return notionErrorResponse(e)
  }
}
