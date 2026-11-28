// Spaces out calls that share a rate limit. Notion allows about 3 data-source queries per second per
// connection, separately from the general limit (developers.notion.com/reference/request-limits),
// and a workspace load sends several (one per data source, plus one per further page of rows).

/** Minimum time between two data-source query starts: just under 3 per second. */
export const QUERY_INTERVAL_MS = 350

export type Pacer = <T>(call: () => Promise<T>) => Promise<T>

/**
 * Starts each call at least `intervalMs` after the previous one started, in the order they arrive,
 * across every caller in this server process (two tabs loading at once share the same pace).
 */
export function createPacer(
  intervalMs: number,
  now: () => number = Date.now,
  sleep: (ms: number) => Promise<void> = ms => new Promise(resolve => setTimeout(resolve, ms)),
): Pacer {
  let nextStart = 0
  return async call => {
    const start = Math.max(now(), nextStart)
    nextStart = start + intervalMs
    const wait = start - now()
    if (wait > 0) await sleep(wait)
    return call()
  }
}

/** The pace for every dataSources.query this server sends. */
export const paceQuery: Pacer = createPacer(QUERY_INTERVAL_MS)
