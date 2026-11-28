import "server-only"
import { Client } from "@notionhq/client"
import { readNotionToken, resetTokenCache } from "./token"

// Pinned API version: the R0.0 API test ran against it.
export const NOTION_VERSION = "2026-03-11"

// Dashboard-sized limits, so a page answers promptly when Notion is slow or down
// (SDK defaults: 60 s per request, 2 retries waiting up to 60 s each).
export const CLIENT_OPTIONS = {
  timeoutMs: 10_000,
  retry: { maxRetries: 1, maxRetryDelayMs: 5_000 },
} as const

let client: Client | undefined

export async function getNotion(): Promise<Client> {
  client ??= new Client({ auth: await readNotionToken(), notionVersion: NOTION_VERSION, ...CLIENT_OPTIONS })
  return client
}

/** Forgets the cached client and token, so the next request reads the Keychain again. */
export function resetNotion() {
  client = undefined
  resetTokenCache()
}

const isUnauthorized = (e: unknown) =>
  typeof e === "object" && e !== null && (e as { code?: unknown }).code === "unauthorized"

/**
 * Runs a READ against Notion. If Notion answers 401 (e.g. the token was replaced in the Keychain),
 * it forgets the cached token, reads the Keychain again and retries once. Only for reads:
 * a write must never be retried blindly.
 */
export async function readWithNotion<T>(read: (notion: Client) => Promise<T>): Promise<T> {
  try {
    return await read(await getNotion())
  } catch (e) {
    if (!isUnauthorized(e)) throw e
    resetNotion()
    return read(await getNotion())
  }
}
