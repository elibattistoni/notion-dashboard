"use client"

// "Copy link" for a project, task or doc: copies the page's Notion URL, to paste into an agent
// session in the terminal or into the browser. The demo has no real Notion pages, so there it copies
// the demo's own link to the same view instead.

import { useEffect, useState } from "react"
import { notionPageUrl } from "@/lib/data/links"
import { useData } from "./DataProvider"

type CopyState = "idle" | "copied" | "failed"

/** How long the check mark (or the error) stays before the button goes back to the link icon. */
const FEEDBACK_MS = 2000

export function CopyLinkButton({
  name,
  notionId,
  demoHref,
  className = "",
}: {
  /** What the link points to, for the button's label: "Copy link to <name>". */
  name: string
  notionId: string
  /** The same view in the demo, as an app path (e.g. /project/?id=…&task=…). */
  demoHref: string
  className?: string
}) {
  const { source } = useData()
  const [state, setState] = useState<CopyState>("idle")

  useEffect(() => {
    if (state === "idle") return
    const id = setTimeout(() => setState("idle"), FEEDBACK_MS)
    return () => clearTimeout(id)
  }, [state])

  async function copy() {
    const url = source === "demo" ? new URL(demoHref, window.location.origin).href : notionPageUrl(notionId)
    try {
      await navigator.clipboard.writeText(url)
      setState("copied")
    } catch {
      setState("failed")
    }
  }

  const label = `Copy link to ${name}`
  const tooltip = state === "copied" ? "Copied" : state === "failed" ? "Couldn't copy the link" : "Copy link"
  return (
    <span className={`inline-flex shrink-0 ${className}`}>
      <button
        type="button"
        onClick={e => {
          // Rows and headers may sit inside something clickable; copying never opens anything.
          e.preventDefault()
          e.stopPropagation()
          void copy()
        }}
        aria-label={label}
        title={tooltip}
        className={`rounded-md p-1.5 outline-none hover:bg-neutral-100 focus-visible:ring-2 focus-visible:ring-blue-500 dark:hover:bg-neutral-800 ${
          state === "copied"
            ? "text-green-600 dark:text-green-400"
            : state === "failed"
              ? "text-red-600 dark:text-red-400"
              : "text-neutral-500"
        }`}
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
          {state === "copied" ? (
            <path d="m3.5 8.5 3 3 6-7" />
          ) : (
            <path d="M6.5 9.5a2.5 2.5 0 0 0 3.5 0l2.5-2.5A2.5 2.5 0 0 0 9 3.5l-.75.75M9.5 6.5a2.5 2.5 0 0 0-3.5 0L3.5 9A2.5 2.5 0 0 0 7 12.5l.75-.75" />
          )}
        </svg>
      </button>
      {/* Announced by screen readers; empty while idle. */}
      <span role="status" className="sr-only">
        {state === "copied" ? `Link to ${name} copied` : state === "failed" ? "Couldn't copy the link" : ""}
      </span>
    </span>
  )
}
