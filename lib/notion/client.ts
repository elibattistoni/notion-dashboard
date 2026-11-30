import "server-only"
import { Client } from "@notionhq/client"
import { isUnauthorized } from "./errors"
import { currentReadSignal } from "./read-signal"
import { readNotionToken, resetTokenCache } from "./token"

// Pinned API version: the R0.0 API test ran against it.
export const NOTION_VERSION = "2026-03-11"

// Dashboard-sized limits, so a page answers promptly when Notion is slow or down
// (SDK defaults: 60 s per request, 2 retries waiting up to 60 s each).
export const REQUEST_TIMEOUT_MS = 10_000
export const CLIENT_OPTIONS = {
  timeoutMs: REQUEST_TIMEOUT_MS,
  retry: { maxRetries: 1, maxRetryDelayMs: 5_000 },
} as const

/**
 * A fetch whose deadline also covers reading the response body. (The SDK's timeoutMs only covers
 * waiting for the response headers; the body is read afterwards without a limit.) Inside
 * withReadSignal (read-signal.ts) the request also stops when that signal aborts.
 */
export function fetchWithDeadline(ms: number): typeof fetch {
  return (input, init) => {
    const signals = [AbortSignal.timeout(ms), init?.signal, currentReadSignal()].filter(s => s != null)
    return fetch(input, { ...init, signal: AbortSignal.any(signals) })
  }
}

let current: Promise<Client> | undefined

export function getNotion(): Promise<Client> {
  if (!current) {
    const created = readNotionToken().then(
      auth =>
        new Client({
          auth,
          notionVersion: NOTION_VERSION,
          ...CLIENT_OPTIONS,
          fetch: fetchWithDeadline(REQUEST_TIMEOUT_MS),
        }),
    )
    current = created
    created.catch(() => {
      if (current === created) current = undefined // try again next time (e.g. after the token was stored)
    })
  }
  return current
}

let generation = 0

/** Goes up each time resetNotion renews the token: data read before may come from another token. */
export const notionTokenGeneration = () => generation

/** Forgets the cached client and token, so the next request reads the Keychain again. */
export function resetNotion() {
  current = undefined
  generation++
  resetTokenCache()
}

/**
 * Runs a READ against Notion. If Notion answers 401 (e.g. the token was replaced in the Keychain),
 * it forgets the cached token, reads the Keychain again and retries once. Only for reads:
 * a write must never be retried blindly.
 *
 * Parallel reads share one renewal: only the first 401 from the current client resets the caches;
 * a late 401 from an older client reuses the client that is already renewed.
 */
export async function readWithNotion<T>(read: (notion: Client) => Promise<T>): Promise<T> {
  const used = getNotion()
  try {
    return await read(await used)
  } catch (e) {
    if (!isUnauthorized(e)) throw e
    if (current === used) resetNotion()
    return read(await getNotion())
  }
}
