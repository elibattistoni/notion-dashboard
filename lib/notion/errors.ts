/** Notion answered 401 (e.g. the token was replaced in the Keychain). */
export const isUnauthorized = (e: unknown) =>
  typeof e === "object" && e !== null && (e as { code?: unknown }).code === "unauthorized"
