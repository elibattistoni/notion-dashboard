import { apiJson, notionErrorResponse } from "@/lib/notion/api"
import { loadWorkspace } from "@/lib/notion/live-workspace"

// Local build only (the .local.ts extension, see next.config.ts): the demo export has no API.
// Never at build time; the server's live snapshot answers (lib/notion/live-workspace.ts).
export const dynamic = "force-dynamic"

export async function GET() {
  try {
    return apiJson(await loadWorkspace())
  } catch (e) {
    return notionErrorResponse(e)
  }
}
