"use client"

// Parts the task and doc windows share: the close button, "Open in Notion" (also used by the
// project's page), and the view for a task or doc that is gone.

import { useEffect, useRef } from "react"
import { notionPageUrl } from "@/lib/data/links"

/** Closes the window (×). Esc and the backdrop close it too (Modal.tsx). */
export function CloseButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-md p-1.5 text-muted outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-blue-500"
      aria-label="Close (Esc)"
      title="Close (Esc)"
    >
      <svg aria-hidden viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.75">
        <path d="m4 4 8 8M12 4l-8 8" />
      </svg>
    </button>
  )
}

/** Opens the page in Notion, in a new tab (Notion build only: the demo has no Notion pages). */
export function OpenInNotion({ name, notionId }: { name: string; notionId: string }) {
  return (
    <a
      href={notionPageUrl(notionId)}
      target="_blank"
      rel="noreferrer"
      aria-label={`Open ${name} in Notion`}
      title="Open in Notion"
      className="rounded-md p-1.5 text-muted outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-blue-500"
    >
      <svg
        aria-hidden
        viewBox="0 0 16 16"
        className="size-4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M9.5 2.5h4v4M13.5 2.5 7.5 8.5M11.5 9.5v3.5a.5.5 0 0 1-.5.5H3a.5.5 0 0 1-.5-.5V5a.5.5 0 0 1 .5-.5h3.5" />
      </svg>
    </a>
  )
}

/**
 * In place of a task or doc that is gone, e.g. trashed in Notion while its window is open (live
 * updates). The element that had focus may have gone with it: focus then moves to the dialog (as when
 * it opens, Modal.tsx), so it doesn't fall back to the page, which is inert behind the modal.
 */
export function WindowNotFound({
  titleId,
  title,
  closeButton,
}: {
  titleId: string
  title: string
  closeButton: React.ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const dialog = ref.current?.closest<HTMLElement>("[role=dialog]")
    if (dialog && !dialog.contains(document.activeElement)) dialog.focus()
  }, [])
  return (
    // w-full like the other states: without it the box is as wide as the text and the x sits next to it.
    <div ref={ref} className="flex w-full items-start justify-between gap-4 p-6">
      <div>
        <h2 id={titleId} className="font-display text-lg font-semibold tracking-[-0.02em]">
          {title}
        </h2>
        <p className="mt-1 text-sm text-muted">It may have been deleted or moved in Notion.</p>
      </div>
      {closeButton}
    </div>
  )
}
