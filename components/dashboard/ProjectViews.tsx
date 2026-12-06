"use client"

// A project's page: header with the List and Docs tabs, then the tab's content.
// The project comes from ?id= (see lib/routes.ts).

import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { useEffect, useState } from "react"
import { formatDay } from "@/lib/data/format"
import { projectDocsOf } from "@/lib/data/tasks"
import { projectHref, type ProjectTab } from "@/lib/routes"
import { CopyLinkButton } from "./CopyLinkButton"
import { useData } from "./DataProvider"
import { EmptyState, Skeleton } from "./Skeleton"
import { DocTypeChip } from "./TaskBits"
import { TaskList } from "./TaskList"

export function ProjectPage({ tab }: { tab: ProjectTab }) {
  const projectId = useSearchParams().get("id")
  const { workspace, status } = useData()
  const known = projectId !== null && workspace.projects.some(p => p.id === projectId)

  if (status === "ready" && !known) {
    return <EmptyState title="Project not found">It may have been deleted, or the link is incomplete.</EmptyState>
  }
  return (
    // Capped and centred: the row details stay close to the task names on wide windows.
    <div className="mx-auto max-w-5xl">
      <ProjectHeader projectId={projectId ?? ""} tab={tab} />
      {tab === "list" ? <TaskList projectId={projectId ?? ""} /> : <DocsList projectId={projectId ?? ""} />}
    </div>
  )
}

export function ProjectHeader({ projectId, tab }: { projectId: string; tab: ProjectTab }) {
  const { workspace, status } = useData()
  const project = workspace.projects.find(p => p.id === projectId)
  const tabs: { id: ProjectTab; label: string }[] = [
    { id: "list", label: "List" },
    { id: "docs", label: "Docs" },
  ]
  const docCount = workspace.docs.filter(d => d.projectId === projectId).length

  return (
    <header className="mb-5">
      <p className="text-[13px] text-muted">{project?.type ?? "Project"}</p>
      {status === "loading" ? (
        <>
          <h1 className="sr-only">Loading project</h1>
          <Skeleton className="mt-1.5 h-12 w-64" />
        </>
      ) : (
        <div className="mt-1.5 flex items-center gap-2">
          {/* min-w-0 and overflow-wrap: a long word in the name breaks instead of widening the page. */}
          <h1 className="min-w-0 font-display text-4xl leading-none font-extrabold tracking-[0.01em] [overflow-wrap:anywhere] uppercase sm:text-5xl">
            {project?.name ?? "Unknown project"}
          </h1>
          {project && (
            <CopyLinkButton name={project.name} notionId={project.id} demoHref={projectHref(project.id, tab)} />
          )}
        </div>
      )}
      <nav aria-label="Project views" className="mt-5 flex gap-1 border-b border-line">
        {tabs.map(t => {
          const active = t.id === tab
          return (
            <Link
              key={t.id}
              href={projectHref(projectId, t.id)}
              aria-current={active ? "page" : undefined}
              className={`-mb-px border-b-2 px-3 pb-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                active ? "border-accent font-medium text-ink" : "border-transparent text-muted hover:text-ink"
              }`}
            >
              {t.label}
              {t.label === "Docs" && docCount > 0 && <span className="ml-1.5 text-xs text-faint">{docCount}</span>}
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
            className={`group scroll-mt-24 hover:bg-hover ${linkedDoc === docAnchor(d.id) ? "bg-accent-bg" : ""}`}
          >
            <td className="py-2.5">
              {/* tabIndex -1: focusable from code only (a shared link moves focus here), not by Tab. */}
              <span
                data-doc-name
                tabIndex={-1}
                className="flex items-center gap-2 rounded outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <svg
                  aria-hidden
                  viewBox="0 0 16 16"
                  className="size-4 text-faint"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.4"
                >
                  <path d="M4 1.5h5.5L12.5 4.5v10H4ZM9 1.5v3.5h3.5" strokeLinejoin="round" />
                </svg>
                {d.name}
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
                demoHref={`${projectHref(projectId, "docs")}#${docAnchor(d.id)}`}
                className="opacity-0 group-hover:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100"
              />
            </td>
          </tr>
        ))}
      </tbody>
      <caption className="caption-bottom pt-3 text-left text-xs text-faint">
        In R0.1 a doc opens in Notion; the dashboard only lists them.
      </caption>
    </table>
  )
}

/** The id of a doc's row in the Docs tab: a copied demo link ends in #doc-<id> to point at it. */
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
