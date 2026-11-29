import "server-only"
import { AsyncLocalStorage } from "node:async_hooks"

// A cancel signal for the Notion reads made inside `withReadSignal`, without passing it through the
// SDK (its calls take no signal). fetchWithDeadline (client.ts) adds it to every request it sends in
// that scope, the SDK's own retries included: once it aborts, a request in flight stops, and a retry
// fails at once without reaching Notion (the SDK doesn't retry an aborted request).

const scope = new AsyncLocalStorage<AbortSignal>()

/** Runs `read` with `signal` attached to every Notion request it makes. */
export function withReadSignal<T>(signal: AbortSignal, read: () => Promise<T>): Promise<T> {
  return scope.run(signal, read)
}

/** The signal of the enclosing withReadSignal, if any. */
export function currentReadSignal(): AbortSignal | undefined {
  return scope.getStore()
}
