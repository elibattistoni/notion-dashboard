// Spaces out calls that share a rate limit. Notion allows about 3 data-source queries per second per
// connection, separately from the general limit (developers.notion.com/reference/request-limits),
// and a workspace load sends several (one per data source, plus one per further page of rows).

/** Minimum time between two data-source query starts: just under 3 per second. */
export const QUERY_INTERVAL_MS = 350

export type Pacer = <T>(call: () => Promise<T>) => Promise<T>

/**
 * Starts each call at least `intervalMs` after the previous one actually started, in the order they
 * arrive, across every caller in this server process (two tabs loading at once share the same pace).
 * Calls are released one at a time and each wait is measured from the last real start, so a timer that
 * fires late (a blocked event loop) can't release two calls together.
 */
export function createPacer(
  intervalMs: number,
  now: () => number = Date.now,
  sleep: (ms: number) => Promise<void> = ms => new Promise(resolve => setTimeout(resolve, ms)),
): Pacer {
  let lastStart = -Infinity
  let queue: Promise<void> = Promise.resolve()
  return call => {
    // Only the wait is queued; the calls themselves run in parallel once started.
    const turn = queue.then(async () => {
      const wait = lastStart + intervalMs - now()
      if (wait > 0) await sleep(wait)
      lastStart = now()
    })
    queue = turn
    return turn.then(call)
  }
}

/** The pace for every dataSources.query (and page-property read of a long relation) this server sends. */
export const paceQuery: Pacer = createPacer(QUERY_INTERVAL_MS)

/**
 * The pace for the nested-block reads of an open task (lib/notion/content.ts): a page with many
 * toggles or tables can need up to 12 of them, so they start at most about 3 per second, across tabs.
 */
export const paceBlockRead: Pacer = createPacer(QUERY_INTERVAL_MS)
