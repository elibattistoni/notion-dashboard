// Demo source: made-up data, for the public static export. No Notion code and no network.

import { buildFixtures, type Fixtures } from "./fixtures"
import { DataSourceError, type DataSource } from "./source"
import { toISODate } from "./tasks"

/**
 * The fixtures are built on the first load, which runs in the browser after the page has loaded
 * (never at build time or on the server), so "today" is the viewer's day and the overdue and due-soon
 * lists always have rows. Later loads return the same data: an open page keeps its dates when the
 * day changes, like real tasks do.
 */
export function createDemoSource(now: () => Date = () => new Date()): DataSource {
  let fixtures: Fixtures | undefined
  const get = () => (fixtures ??= buildFixtures(toISODate(now())))

  return {
    kind: "demo",
    async loadWorkspace() {
      return get().workspace
    },
    async loadTaskContent(taskId) {
      const content = get().contents[taskId]
      if (!content) throw new DataSourceError("Task not found.", true)
      return content
    },
    async loadTaskComments(taskId) {
      const content = get().contents[taskId]
      if (!content) throw new DataSourceError("Task not found.", true)
      return { comments: content.comments, commentsTruncated: content.commentsTruncated }
    },
    async loadTaskTimeLog(taskId) {
      if (!get().contents[taskId]) throw new DataSourceError("Task not found.", true)
      return { entries: get().timeLogs[taskId] ?? [], truncated: false }
    },
    async loadDocContent(docId) {
      const content = get().docContents[docId]
      if (!content) throw new DataSourceError("Doc not found.", true)
      return content
    },
  }
}
