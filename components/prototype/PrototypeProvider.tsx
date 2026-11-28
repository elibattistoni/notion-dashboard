"use client"

// Holds the prototype's fake workspace and the simulated states (loading, empty, a poll that just
// ran, a task changed by an agent). In R0.1 this is replaced by real data and polling.

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react"
import { buildFixtures } from "@/lib/prototype/fixtures"
import { toLocalISO } from "@/lib/prototype/format"
import { applyStatusChange, type FieldChange } from "@/lib/prototype/status-change"
import { toISODate } from "@/lib/prototype/tasks"
import type { Status, Workspace } from "@/lib/prototype/types"

export type DataMode = "ready" | "loading" | "empty"

export interface ExternalChange {
  /** ms since epoch */
  at: number
  author: string
  changes: FieldChange[]
}

interface PrototypeState {
  today: string
  mode: DataMode
  workspace: Workspace
  /** ms since epoch of the last (simulated) poll; null until the first one after mount. */
  lastSync: number | null
  /** Tasks changed by "someone else" since they were last looked at. */
  externalChanges: Record<string, ExternalChange>
  setMode: (mode: DataMode) => void
  simulatePoll: () => void
  simulateAgentEdit: (taskId: string) => void
  dismissChange: (taskId: string) => void
}

const Ctx = createContext<PrototypeState | null>(null)

const EMPTY: Workspace = { projects: [], tasks: [], docs: [] }

const NEXT_STATUS: Partial<Record<Status, Status>> = { todo: "in progress", "in progress": "done", done: "merged" }

/** The status a simulated agent moves a task to; null once it is merged, released or retired (no fake reopens). */
export function nextSimulatedStatus(status: Status): Status | null {
  return NEXT_STATUS[status] ?? null
}

/**
 * `today` comes from the server render, so the server HTML and the browser's hydration build the same
 * fixtures even around midnight or across time zones. Tests may omit it.
 */
export function PrototypeProvider({ children, today: serverToday }: { children: React.ReactNode; today?: string }) {
  const [today] = useState(() => serverToday ?? toISODate(new Date()))
  const [data, setData] = useState<Workspace>(() => buildFixtures(today))
  const [mode, setMode] = useState<DataMode>("ready")
  const [lastSync, setLastSync] = useState<number | null>(null)
  const [externalChanges, setExternalChanges] = useState<Record<string, ExternalChange>>({})

  // The first "poll" happens on mount, so server and client render the same markup.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-off sync with the clock after hydration
    setLastSync(Date.now())
  }, [])

  const simulatePoll = useCallback(() => setLastSync(Date.now()), [])

  const simulateAgentEdit = useCallback(
    (taskId: string) => {
      const now = new Date()
      const task = data.tasks.find(t => t.id === taskId)
      if (!task) return
      const nextStatus = nextSimulatedStatus(task.status)
      if (!nextStatus) return
      const nowIso = toLocalISO(now)
      const author = "Elisa (via Claude Code)"
      const { task: updated, changes } = applyStatusChange(task, nextStatus, nowIso, author, `sim-${now.getTime()}`)
      setData(d => ({ ...d, tasks: d.tasks.map(t => (t.id === taskId ? updated : t)) }))
      setExternalChanges(c => ({
        ...c,
        [taskId]: { at: now.getTime(), author, changes },
      }))
      setLastSync(now.getTime())
    },
    [data.tasks],
  )

  const dismissChange = useCallback(
    (taskId: string) =>
      setExternalChanges(c => {
        if (!(taskId in c)) return c
        const next = { ...c }
        delete next[taskId]
        return next
      }),
    [],
  )

  const value = useMemo<PrototypeState>(
    () => ({
      today,
      mode,
      // "Empty" keeps the projects so the sidebar still works, but drops their tasks and docs.
      workspace: mode === "empty" ? { ...EMPTY, projects: data.projects } : data,
      lastSync,
      externalChanges,
      setMode,
      simulatePoll,
      simulateAgentEdit,
      dismissChange,
    }),
    [today, mode, data, lastSync, externalChanges, simulatePoll, simulateAgentEdit, dismissChange],
  )

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function usePrototype(): PrototypeState {
  const value = useContext(Ctx)
  if (!value) throw new Error("usePrototype must be used inside <PrototypeProvider>")
  return value
}
