"use client"

// The doc window: a doc of the Documents database read inside the dashboard, with Notion one click
// away. Shown in the modal while the URL has ?doc=<id>. The doc's name, type and Last edited come with
// the workspace; the body loads on its own when the window opens (useDocContent), from the server's
// cache once a doc has been read (README, "Reading a doc").

import Link from "next/link"
import { formatDateTime } from "@/lib/data/format"
import { projectHref } from "@/lib/routes"
import { useData, useDocContent, type DocContentResult } from "./DataProvider"
import { PageBody } from "./PageBody"
import { Skeleton } from "./Skeleton"
import { DocTypeChip } from "./TaskBits"
import { CopyLinkButton } from "./CopyLinkButton"
import { useCloseWindow, useDocHref } from "./TaskLink"
import { CloseButton, OpenInNotion, WindowNotFound } from "./WindowBits"

export function DocWindow({ docId }: { docId: string }) {
  const { workspace, status, error, reload, source } = useData()
  const content = useDocContent(docId)
  const close = useCloseWindow()
  const docHref = useDocHref()
  const titleId = `doc-title-${docId}`
  const closeButton = <CloseButton onClick={close} />

  // The page's own error and retry are behind the modal (inert), so the dialog shows them itself.
  // Retrying keeps ?doc=, so the doc opens once the load works.
  if (status === "error") {
    return (
      <div className="flex w-full items-start justify-between gap-4 p-6">
        <div role="alert">
          <h2 id={titleId} className="font-display text-lg font-semibold tracking-[-0.02em]">
            Couldn&apos;t load the doc
          </h2>
          <p className="mt-1 text-sm text-red-800 dark:text-red-200">{error}</p>
          <button
            type="button"
            onClick={reload}
            className="mt-4 rounded-md bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white outline-none hover:bg-neutral-700 focus-visible:ring-2 focus-visible:ring-blue-500 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-neutral-300"
          >
            Try again
          </button>
        </div>
        {closeButton}
      </div>
    )
  }

  if (status !== "ready") {
    return (
      <div className="w-full p-6" aria-busy="true">
        <div className="flex items-start justify-between gap-4">
          <h2 id={titleId} className="sr-only">
            Loading doc
          </h2>
          <Skeleton className="h-7 w-2/3" />
          {closeButton}
        </div>
        <Skeleton className="mt-8 h-24 w-full" />
      </div>
    )
  }

  const doc = workspace.docs.find(d => d.id === docId)
  if (!doc) return <WindowNotFound titleId={titleId} title="Doc not found" closeButton={closeButton} />
  const project = workspace.projects.find(p => p.id === doc.projectId)

  return (
    <article className="min-h-0 w-full overflow-y-auto p-4 sm:p-6">
      <header className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-xs text-muted">
            {project && (
              <Link href={projectHref(project.id, "docs")} className="hover:underline">
                {project.name}
              </Link>
            )}
          </p>
          <h2
            id={titleId}
            className="mt-1 flex items-center gap-2 font-display text-xl font-semibold tracking-[-0.025em]"
          >
            <svg
              aria-hidden
              viewBox="0 0 16 16"
              className="size-5 shrink-0 text-muted"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
            >
              <path d="M4 1.5h5.5L12.5 4.5v10H4ZM9 1.5v3.5h3.5" strokeLinejoin="round" />
            </svg>
            {doc.name}
          </h2>
          <p className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted">
            <DocTypeChip type={doc.type} />
            <span>Last edited {formatDateTime(doc.lastEdited)}</span>
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {/* key: opening another doc starts with a fresh button, no old "Copied". */}
          <CopyLinkButton key={doc.id} name={doc.name} notionId={doc.id} demoHref={docHref(doc.id)} />
          {/* The demo has no Notion pages to open. */}
          {source === "notion" && <OpenInNotion name={doc.name} notionId={doc.id} />}
          {closeButton}
        </div>
      </header>

      <section className="mt-6 border-t border-line pt-5" aria-label="Doc">
        <DocBody content={content} slowFirstLoad={source === "notion"} />
      </section>
    </article>
  )
}

function DocBody({ content, slowFirstLoad }: { content: DocContentResult; slowFirstLoad: boolean }) {
  if (content.status === "loading") {
    return (
      <div aria-busy="true" aria-label="Loading the doc" className="max-w-[120ch] space-y-2 text-sm">
        {/* A doc with many tables needs up to about 40 requests the first time (DOC_LIMITS). */}
        {slowFirstLoad && (
          <p className="mb-3 text-xs text-muted">
            Reading the doc from Notion: the first read of a long doc can take a while.
          </p>
        )}
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-5/6" />
        <Skeleton className="h-4 w-2/3" />
      </div>
    )
  }
  if (content.status === "error") {
    return (
      <div role="alert" className="text-sm text-red-700 dark:text-red-400">
        <p>Couldn&apos;t load the doc: {content.error}</p>
        <button
          type="button"
          onClick={content.retry}
          className="mt-2 rounded px-2 py-0.5 font-medium outline-none hover:bg-red-50 focus-visible:ring-2 focus-visible:ring-red-500 dark:hover:bg-red-950"
        >
          Try again
        </button>
      </div>
    )
  }
  const { body, bodyTruncated, bodyReadFailed } = content.content
  return (
    <>
      {bodyTruncated && (
        <p className="mb-3 rounded-md bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200">
          {bodyReadFailed
            ? "Part of this doc couldn't be read from Notion: what shows here is incomplete. Open the doc in Notion for the rest."
            : "This doc is longer than the dashboard reads: what shows here is incomplete. Open the doc in Notion for the rest."}
        </p>
      )}
      {body.length > 0 ? (
        <div className="max-w-[120ch] text-sm leading-6">
          <PageBody blocks={body} />
        </div>
      ) : (
        <p className="text-sm text-muted italic">This doc is empty.</p>
      )}
    </>
  )
}
