// A status change as the app records it (AGENTS.md, Notion rules): the new status, Start or
// Completed with date and time, and a "Status: old → new · date, time" comment.
// The prototype uses it for the simulated agent edit; R0.1 can reuse it for real writes.

import { formatDateTime, statusCommentText } from "./format"
import { isOpen } from "./tasks"
import type { Status, Task } from "./types"

export interface FieldChange {
  field: string
  from: string
  to: string
}

const show = (iso: string | null) => (iso ? formatDateTime(iso) : "—")

/**
 * Moving to "in progress" fills Start when it is empty (a restart keeps the first start).
 * Moving to a done status (done, merged, released, retired) sets Completed to now.
 * Reopening (a done status back to todo or in progress) clears Completed: Completed is the actual
 * end, and an open task hasn't ended. The old date stays in the status-history comments.
 *
 * Edge case for real status writes: a task completed without a "Status: …" comment (e.g. by hand in
 * Notion) loses its old Completed date here. If that matters, add it to the reopen comment
 * (e.g. "· was completed 22 Nov 2026, 15:40"), keeping the comment parseable by statusHistory().
 */
export function applyStatusChange(
  task: Task,
  next: Status,
  nowIso: string,
  author: string,
  commentId: string,
): { task: Task; changes: FieldChange[] } {
  const changes: FieldChange[] = [{ field: "Status", from: task.status, to: next }]
  let { start, completed } = task

  if (next === "in progress" && !start) {
    changes.push({ field: "Start", from: show(start), to: show(nowIso) })
    start = nowIso
  }
  if (!isOpen({ status: next })) {
    changes.push({ field: "Completed", from: show(completed), to: show(nowIso) })
    completed = nowIso
  } else if (completed) {
    changes.push({ field: "Completed", from: show(completed), to: "—" })
    completed = null
  }

  return {
    task: {
      ...task,
      status: next,
      start,
      completed,
      lastEdited: nowIso,
      comments: [
        ...task.comments,
        { id: commentId, author, created: nowIso, text: statusCommentText(task.status, next, nowIso) },
      ],
    },
    changes,
  }
}
