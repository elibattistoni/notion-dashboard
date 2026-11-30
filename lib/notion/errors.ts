/** Notion answered 401 (e.g. the token was replaced in the Keychain). */
export const isUnauthorized = (e: unknown) =>
  typeof e === "object" && e !== null && (e as { code?: unknown }).code === "unauthorized"

/** How long to wait after a 429 when Notion sends no usable Retry-After. */
export const DEFAULT_RATE_LIMIT_WAIT_MS = 60_000

/**
 * Notion answered 429 (rate_limited): how long it asks to wait, in ms, from Retry-After (seconds), or
 * DEFAULT_RATE_LIMIT_WAIT_MS without one. null for any other error.
 */
export function rateLimitWaitMs(e: unknown): number | null {
  if (typeof e !== "object" || e === null || (e as { code?: unknown }).code !== "rate_limited") return null
  const headers = (e as { headers?: unknown }).headers
  // Headers (or anything with get(), as the SDK accepts), or a plain object.
  const raw =
    typeof (headers as { get?: unknown } | null)?.get === "function"
      ? (headers as { get: (name: string) => unknown }).get("retry-after")
      : headers && typeof headers === "object"
        ? (headers as Record<string, unknown>)["retry-after"]
        : undefined
  const seconds = Number(raw)
  return typeof raw === "string" && raw.trim() !== "" && Number.isFinite(seconds) && seconds > 0
    ? seconds * 1000
    : DEFAULT_RATE_LIMIT_WAIT_MS
}
