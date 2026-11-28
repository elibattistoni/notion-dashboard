"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { formatDay } from "@/lib/prototype/format"
import { usePrototype } from "./PrototypeProvider"
import { BASE } from "./Shell"
import { EmptyState, Skeleton } from "./Skeleton"
import { DocTypeChip } from "./TaskBits"

export function ProjectHeader({ projectId }: { projectId: string }) {
  const { workspace } = usePrototype()
  const pathname = usePathname()
  const project = workspace.projects.find(p => p.id === projectId)
  const base = `${BASE}/projects/${projectId}`
  const tabs = [
    { href: base, label: "List" },
    { href: `${base}/docs`, label: "Docs" },
  ]
  const docCount = workspace.docs.filter(d => d.projectId === projectId).length

  return (
    <header className="mb-5">
      <p className="text-xs text-neutral-500">{project?.type ?? "Project"}</p>
      <h1 className="text-2xl font-semibold">{project?.name ?? "Unknown project"}</h1>
      <nav aria-label="Project views" className="mt-4 flex gap-1 border-b border-neutral-200 dark:border-neutral-800">
        {tabs.map(t => {
          const active = pathname === t.href
          return (
            <Link
              key={t.href}
              href={t.href}
              aria-current={active ? "page" : undefined}
              className={`-mb-px border-b-2 px-3 pb-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                active
                  ? "border-neutral-900 font-medium text-neutral-900 dark:border-neutral-100 dark:text-neutral-50"
                  : "border-transparent text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200"
              }`}
            >
              {t.label}
              {t.label === "Docs" && docCount > 0 && (
                <span className="ml-1.5 text-xs text-neutral-400">{docCount}</span>
              )}
            </Link>
          )
        })}
      </nav>
    </header>
  )
}

export function DocsList({ projectId }: { projectId: string }) {
  const { workspace, mode, today } = usePrototype()
  const docs = [...workspace.docs.filter(d => d.projectId === projectId)].sort((a, b) =>
    b.lastEdited.localeCompare(a.lastEdited),
  )
  const year = Number(today.slice(0, 4))

  if (mode === "loading") {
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
      </colgroup>
      <thead>
        <tr className="border-b border-neutral-200 text-left text-xs text-neutral-500 dark:border-neutral-800">
          <th className="py-2 font-medium">Name</th>
          <th className="py-2 font-medium">Type</th>
          <th className="py-2 text-right font-medium">Last edited</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
        {docs.map(d => (
          <tr key={d.id} className="hover:bg-neutral-50 dark:hover:bg-neutral-900">
            <td className="py-2.5">
              <span className="flex items-center gap-2">
                <svg
                  aria-hidden
                  viewBox="0 0 16 16"
                  className="size-4 text-neutral-400"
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
            <td className="py-2.5 text-right text-neutral-500 tabular-nums">
              {formatDay(d.lastEdited.slice(0, 10), year)}
            </td>
          </tr>
        ))}
      </tbody>
      <caption className="caption-bottom pt-3 text-left text-xs text-neutral-400">
        In R0.1 a doc opens in Notion; the dashboard only lists them.
      </caption>
    </table>
  )
}
