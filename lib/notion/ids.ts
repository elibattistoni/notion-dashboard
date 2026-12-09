// Work Hub data sources (IDs are not secrets: they are useless without the token).
export const PROJECTS_DS = "425542b5-bc6e-81a0-8656-000b3f3bb4e5"
export const TASKS_DS = "425542b5-bc6e-8186-a312-000b31c26489"
export const DOCUMENTS_DS = "425542b5-bc6e-81d1-ac2e-000b4cddac53"
export const TIME_LOG_DS = "42b542b5-bc6e-81a4-a987-000b74f423f5"

// Property IDs don't change when a column is renamed (as returned by the API, URL-encoded).
export const TASK_STATUS_PROPERTY_ID = "%3BLw%5B" // Tasks › Status

/** A Notion ID without dashes, as in Notion's own page URLs. The app uses this form everywhere. */
export function compactId(id: string): string {
  return id.replaceAll("-", "").toLowerCase()
}

/** True for an ID in the app's form: 32 hex digits, no dashes. */
export function isCompactId(value: string): boolean {
  return /^[0-9a-f]{32}$/.test(value)
}
