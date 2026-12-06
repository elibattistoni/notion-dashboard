// The app's URLs. Every page exists ahead of time (the demo is a static export), so IDs go in the
// query string instead of the path: /project?id=…, /project/docs?id=…, and ?task=… on any page for
// the task modal.

/**
 * Where the app is served on its host: "/demo" for the demo export (the product page owns "/"),
 * "" for the local app. Set in next.config.ts (basePath and env.BASE_PATH). next/link and the
 * router add it on their own; only URLs built by hand need it (e.g. a link copied to the clipboard).
 */
export const BASE_PATH = process.env.BASE_PATH ?? ""

export const HOME = "/"
export const PROJECT_LIST = "/project"
export const PROJECT_DOCS = "/project/docs"

/** Query parameter that opens the task modal over the current page. */
export const TASK_PARAM = "task"

export type ProjectTab = "list" | "docs"

export function projectHref(projectId: string, tab: ProjectTab = "list"): string {
  return `${tab === "list" ? PROJECT_LIST : PROJECT_DOCS}?id=${encodeURIComponent(projectId)}`
}

/** The current page with the task modal open on `taskId`, or closed when it is null. */
export function withTask(pathname: string, search: string | URLSearchParams, taskId: string | null): string {
  const params = new URLSearchParams(search)
  if (taskId === null) params.delete(TASK_PARAM)
  else params.set(TASK_PARAM, taskId)
  const query = params.toString()
  return query ? `${pathname}?${query}` : pathname
}
