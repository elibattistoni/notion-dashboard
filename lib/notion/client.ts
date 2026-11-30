import "server-only"
import { Client } from "@notionhq/client"
import { isUnauthorized, rateLimitWaitMs } from "./errors"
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
 * Notion's rate limit, for every request this server sends (workspace checks, task pages, relation
 * reads, the SDK's own retries, calls already queued by the pacer): after a 429, nothing goes to Notion
 * until its Retry-After is over. Measured on a monotonic clock.
 */
export function createRateLimitPause(clock: () => number = () => performance.now()) {
  let until = -Infinity
  return {
    /** ms left before Notion may be asked again (0 when it may). */
    remainingMs: () => Math.max(0, until - clock()),
    /** Notion answered 429: wait as long as it asks (rateLimitWaitMs), counted from now. */
    record(headers: Headers) {
      const waitMs = rateLimitWaitMs({ code: "rate_limited", headers }) ?? 0
      until = Math.max(until, clock() + waitMs)
    },
  }
}

const notionPause = createRateLimitPause()

/**
 * A 429 answered here, without asking Notion, while the pause runs: the SDK sees the same error as
 * from Notion (code rate_limited, Retry-After with the seconds left), so its retry, the workspace
 * cooldown (live-workspace.ts) and the error messages all work as for Notion's own 429.
 */
function pausedResponse(remainingMs: number): Response {
  const body = {
    object: "error",
    status: 429,
    code: "rate_limited",
    message: "Paused: Notion asked to wait before the next request.",
  }
  return Response.json(body, { status: 429, headers: { "retry-after": String(Math.ceil(remainingMs / 1000)) } })
}

/**
 * A fetch whose deadline also covers reading the response body. (The SDK's timeoutMs only covers
 * waiting for the response headers; the body is read afterwards without a limit.) Inside
 * withReadSignal (read-signal.ts) the request also stops when that signal aborts. After a 429 it
 * sends nothing until Notion's Retry-After is over (createRateLimitPause).
 */
export function fetchWithDeadline(ms: number, pause = notionPause): typeof fetch {
  return async (input, init) => {
    const signals = [AbortSignal.timeout(ms), init?.signal, currentReadSignal()].filter(s => s != null)
    const signal = AbortSignal.any(signals)
    // A read already cancelled fails as cancelled, also during the pause: a local 429 would send the
    // SDK into its retry path and report throttling for a request nobody waits for.
    signal.throwIfAborted()
    const remaining = pause.remainingMs()
    if (remaining > 0) return pausedResponse(remaining)
    const response = await fetch(input, { ...init, signal })
    if (response.status === 429) pause.record(response.headers)
    return response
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
