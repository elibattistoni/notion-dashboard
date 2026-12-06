import { apiJson } from "@/lib/notion/api"

// Local build only (the .local.ts extension, see next.config.ts). Lets the project-dashboard launcher
// (scripts/project-dashboard) tell this app apart from any other program on port 4310, without
// asking Notion and without reading the token. Goes through proxy.local.ts like every request, so a
// foreign Host still gets 403.
export const dynamic = "force-dynamic"

export function GET() {
  return apiJson({ app: "notion-dashboard" })
}
