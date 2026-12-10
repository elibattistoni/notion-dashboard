// The app's URLs. Every page exists ahead of time (the demo is a static export), so IDs go in the
// query string instead of the path: /project?id=…, /project/graph?id=…, /project/docs?id=…, and ?task=… or ?doc=… on any
// page for the task or doc window (one window at a time).

/**
 * Where the app is served on its host: "/demo" for the demo export (the product page owns "/"),
 * "" for the local app. Set in next.config.ts (basePath and env.BASE_PATH). next/link and the
 * router add it on their own; only URLs built by hand need it (e.g. a link copied to the clipboard).
 */
export const BASE_PATH = process.env.BASE_PATH ?? ""

export const HOME = "/"
export const PROJECT_LIST = "/project"
export const PROJECT_GRAPH = "/project/graph"
export const PROJECT_DOCS = "/project/docs"

/** Query parameter that opens the task modal over the current page. */
export const TASK_PARAM = "task"

/** Query parameter that opens the doc window over the current page. */
export const DOC_PARAM = "doc"

export type ProjectTab = "list" | "graph" | "docs"

const TAB_PATH: Record<ProjectTab, string> = { list: PROJECT_LIST, graph: PROJECT_GRAPH, docs: PROJECT_DOCS }

export function projectHref(projectId: string, tab: ProjectTab = "list"): string {
  return `${TAB_PATH[tab]}?id=${encodeURIComponent(projectId)}`
}

/**
 * The current page with the window open on a task or a doc, or with no window when `open` is null.
 * One window at a time: opening one closes the other (a doc opened from a task's Linked docs replaces
 * it, and Back or closing the doc shows the task again).
 */
export function withWindow(
  pathname: string,
  search: string | URLSearchParams,
  open: { task: string } | { doc: string } | null,
): string {
  const params = new URLSearchParams(search)
  params.delete(TASK_PARAM)
  params.delete(DOC_PARAM)
  if (open && "task" in open) params.set(TASK_PARAM, open.task)
  else if (open) params.set(DOC_PARAM, open.doc)
  const query = params.toString()
  return query ? `${pathname}?${query}` : pathname
}

/** The current page with the task modal open on `taskId`, or with no window when it is null. */
export function withTask(pathname: string, search: string | URLSearchParams, taskId: string | null): string {
  return withWindow(pathname, search, taskId === null ? null : { task: taskId })
}

/** The current page with the doc window open on `docId`. */
export function withDoc(pathname: string, search: string | URLSearchParams, docId: string): string {
  return withWindow(pathname, search, { doc: docId })
}
