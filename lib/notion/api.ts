import "server-only"
import { APIErrorCode, isNotionClientError } from "@notionhq/client"
import type { ApiError } from "@/lib/data/notion-source"
import { NotionTokenError } from "./token"

// JSON responses for the local API routes (app/api/**/route.local.ts). Never cached: the data is live.

const HEADERS = { "Cache-Control": "no-store" }

export function apiJson(body: unknown): Response {
  return Response.json(body, { headers: HEADERS })
}

export function apiError(error: string, status: number): Response {
  return Response.json({ error } satisfies ApiError, { status, headers: HEADERS })
}

/**
 * Turns a failed Notion read into a response with a message that is safe to show: never the token,
 * never a stack. The server log gets the error's name and code only (no task content).
 */
export function notionErrorResponse(e: unknown): Response {
  if (e instanceof NotionTokenError) return apiError(e.message, 503)
  if (isNotionClientError(e)) {
    console.error(`[api] Notion error: ${e.code}`)
    if (e.code === APIErrorCode.ObjectNotFound) {
      return apiError("Not found in Notion, or not shared with the Notion Dashboard connection.", 404)
    }
    return apiError(`Notion returned an error (${e.code}).`, 502)
  }
  console.error(`[api] ${e instanceof Error ? e.name : "unknown error"}`)
  return apiError("Couldn't reach Notion.", 502)
}
