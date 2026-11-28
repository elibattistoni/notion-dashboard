import { apiJson, notionErrorResponse } from "@/lib/notion/api"
import { loadWorkspace } from "@/lib/notion/workspace"

// Local build only (the .local.ts extension, see next.config.ts): the demo export has no API.
// Reads Notion on every request, never at build time.
export const dynamic = "force-dynamic"

export async function GET() {
  try {
    return apiJson(await loadWorkspace())
  } catch (e) {
    return notionErrorResponse(e)
  }
}
