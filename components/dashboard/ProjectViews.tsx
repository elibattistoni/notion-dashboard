"use client"

// A project's page: header with the List, Graph and Docs tabs, then the tab's content.
// The project comes from ?id= (see lib/routes.ts).

import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { useEffect, useState } from "react"
import { PAGE_TITLE } from "@/components/typography"
import { formatDay } from "@/lib/data/format"
import { projectDocsOf } from "@/lib/data/tasks"
import { projectHref, type ProjectTab } from "@/lib/routes"
import { CopyLinkButton } from "./CopyLinkButton"
import { useData } from "./DataProvider"
import { EmptyState, Skeleton } from "./Skeleton"
import { DocTypeChip } from "./TaskBits"
import { DocLink, useDocHref } from "./TaskLink"
import { TaskList } from "./TaskList"
import { ProjectGraphView } from "./ProjectGraph"
import { OpenInNotion } from "./WindowBits"

export function ProjectPage({ tab }: { tab: ProjectTab }) {
  const projectId = useSearchParams().get("id")
  const { workspace, status } = useData()
  const known = projectId !== null && workspace.projects.some(p => p.id === projectId)

  if (status === "ready" && !known) {
    return <EmptyState title="Project not found">It may have been deleted, or the link is incomplete.</EmptyState>
  }
  const id = projectId ?? ""
  return (
    // Everything starts at the page area's left edge, so the title and the tabs stay in place when
    // switching tabs: only the content's width changes. List and Docs are capped, so the row details
    // stay close to the task names on wide windows; the graph uses the whole width, as it grows
    // sideways with every step.
    <div>
      <ProjectHeader projectId={id} tab={tab} />
      {tab === "graph" ? (
        <ProjectGraphView projectId={id} />
      ) : (
        <div className="max-w-5xl">{tab === "list" ? <TaskList projectId={id} /> : <DocsList projectId={id} />}</div>
      )}
    </div>
  )
}

export function ProjectHeader({ projectId, tab }: { projectId: string; tab: ProjectTab }) {
  const { workspace, status, source } = useData()
  const project = workspace.projects.find(p => p.id === projectId)
  const tabs: { id: ProjectTab; label: string }[] = [
    { id: "list", label: "List" },
    { id: "graph", label: "Graph" },
    { id: "docs", label: "Docs" },
  ]
  const docCount = workspace.docs.filter(d => d.projectId === projectId).length

  return (
    <header className="mb-5">
      <p className="text-xs text-muted">{project?.type ?? "Project"}</p>
      {status === "loading" ? (
        <>
          <h1 className="sr-only">Loading project</h1>
          <Skeleton className="mt-2 h-8 w-56" />
        </>
      ) : (
        <div className="mt-2 flex items-center gap-2">
          <h1 className={PAGE_TITLE}>{project?.name ?? "Unknown project"}</h1>
          {project && (
            <div className="flex shrink-0 items-center gap-1">
              <CopyLinkButton name={project.name} notionId={project.id} demoHref={projectHref(project.id, tab)} />
              {/* The demo has no Notion pages to open. */}
              {source === "notion" && <OpenInNotion name={project.name} notionId={project.id} />}
            </div>
          )}
        </div>
      )}
      <nav aria-label="Project views" className="mt-4 flex gap-1 border-b border-line">
        {tabs.map(t => {
          const active = t.id === tab
          return (
            <Link
              key={t.id}
              href={projectHref(projectId, t.id)}
              aria-current={active ? "page" : undefined}
              className={`-mb-px border-b-2 px-3 pb-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                active
                  ? "border-neutral-900 font-medium text-neutral-900 dark:border-neutral-100 dark:text-neutral-50"
                  : "border-transparent text-muted hover:text-neutral-800 dark:hover:text-neutral-200"
              }`}
            >
              {t.label}
              {t.label === "Docs" && docCount > 0 && <span className="ml-1.5 text-xs text-muted">{docCount}</span>}
            </Link>
          )
        })}
      </nav>
    </header>
  )
}

export function DocsList({ projectId }: { projectId: string }) {
  const { workspace, status, today } = useData()
  const docs = projectDocsOf(workspace.docs, projectId)
  const year = today ? Number(today.slice(0, 4)) : undefined
  const linkedDoc = useLinkedDoc(status === "ready")
  const docHref = useDocHref()

  if (status === "error") return null
  if (status === "loading") {
    return (
      <div aria-busy="true" aria-label="Loading docs" className="space-y-2">
        {[0, 1, 2].map(i => (
          <Skeleton key={i} className="h-11 w-full" />
        ))}
      </div>
    )
  }
  if (docs.length === 0) {
    return (
      <EmptyState title="No docs for this project">
        Docs in the Documents database with this project show up here.
      </EmptyState>
    )
  }
  return (
    <table className="w-full text-sm">
      {/* Name takes the free space; Type and Last edited stay narrow and next to each other. */}
      <colgroup>
        <col />
        <col className="w-36" />
        <col className="w-28" />
        <col className="w-10" />
      </colgroup>
      <thead>
        <tr className="border-b border-line text-left text-xs text-muted">
          <th className="py-2 font-medium">Name</th>
          <th className="py-2 font-medium">Type</th>
          <th className="py-2 text-right font-medium">Last edited</th>
          <th className="py-2">
            <span className="sr-only">Copy link</span>
          </th>
        </tr>
      </thead>
      <tbody className="divide-y divide-line-soft">
        {docs.map(d => (
          <tr
            key={d.id}
            id={docAnchor(d.id)}
            className={`group scroll-mt-24 hover:bg-hover ${
              linkedDoc === docAnchor(d.id) ? "bg-amber-50 dark:bg-amber-950/40" : ""
            }`}
          >
            <td className="py-2.5">
              {/* tabIndex -1: focusable from code only (an old demo link to #doc-<id> moves focus here). */}
              <span
                data-doc-name
                tabIndex={-1}
                className="flex items-center gap-2 rounded outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              >
                <svg
                  aria-hidden
                  viewBox="0 0 16 16"
                  className="size-4 shrink-0 text-muted"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.4"
                >
                  <path d="M4 1.5h5.5L12.5 4.5v10H4ZM9 1.5v3.5h3.5" strokeLinejoin="round" />
                </svg>
                {/* Opens the doc's window over this page. */}
                <DocLink
                  docId={d.id}
                  className="rounded outline-none hover:underline focus-visible:ring-2 focus-visible:ring-blue-500"
                >
                  {d.name}
                </DocLink>
              </span>
            </td>
            <td className="py-2.5">
              <DocTypeChip type={d.type} />
            </td>
            <td className="py-2.5 text-right text-muted tabular-nums">{formatDay(d.lastEdited.slice(0, 10), year)}</td>
            <td className="py-1 text-right">
              <CopyLinkButton
                name={d.name}
                notionId={d.id}
                demoHref={docHref(d.id)}
                className="opacity-0 group-hover:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100"
              />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/**
 * The id of a doc's row in the Docs tab. Demo links copied before docs opened in their own window end
 * in #doc-<id> to point at it; they still highlight the row.
 */
export const docAnchor = (docId: string) => `doc-${docId}`

/**
 * The doc row the URL's #doc-<id> points at, highlighted, scrolled into view and focused (its name),
 * as the browser does for an anchor. The list is drawn after the data loads, too late for the
 * browser's own jump, so this does it once the rows exist (`ready`), and again when the hash changes.
 * A malformed anchor (e.g. a broken %-escape) counts as no anchor: the list still renders.
 */
function useLinkedDoc(ready: boolean): string | null {
  const [anchor, setAnchor] = useState<string | null>(null)
  useEffect(() => {
    if (!ready) return
    const show = () => {
      let id = ""
      try {
        id = decodeURIComponent(window.location.hash.slice(1))
      } catch {
        // URIError: leave id empty, like a link without an anchor.
      }
      const row = id.startsWith("doc-") ? document.getElementById(id) : null
      setAnchor(row ? id : null)
      row?.scrollIntoView({ block: "center" })
      row?.querySelector<HTMLElement>("[data-doc-name]")?.focus({ preventScroll: true })
    }
    show()
    window.addEventListener("hashchange", show)
    return () => window.removeEventListener("hashchange", show)
  }, [ready])
  return anchor
}
