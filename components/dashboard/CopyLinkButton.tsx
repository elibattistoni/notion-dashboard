"use client"

// "Copy link" for a project, task or doc: copies the page's Notion URL, to paste into an agent
// session in the terminal or into the browser. The demo has no real Notion pages, so there it copies
// the demo's own link to the same view instead.

import { useEffect, useState } from "react"
import { notionPageUrl } from "@/lib/data/links"
import type { SourceKind } from "@/lib/data/source"
import { BASE_PATH } from "@/lib/routes"
import { useData } from "./DataProvider"

/** The result of the last copy, with the name it was for: a later prop change can't relabel it. */
type CopyState = { kind: "idle" } | { kind: "copied" | "failed"; name: string }
const IDLE: CopyState = { kind: "idle" }

/**
 * The demo's absolute link for an app path. The demo is served under its base path (/demo), which
 * next/link adds on its own but a URL built here must add itself. The export serves every page as
 * <route>/index.html (trailingSlash), so the path ends in "/": a static host doesn't have to
 * redirect, and the query string and #anchor stay as they are.
 */
export function demoUrl(href: string, origin: string, basePath: string = BASE_PATH): string {
  const url = new URL(basePath + href, origin)
  if (!url.pathname.endsWith("/")) url.pathname += "/"
  return url.href
}

/**
 * The link "Copy link" copies: the Notion page, or in the demo (no real Notion pages) the demo's own
 * link to the same view. Also used by the sidebar's right-click menu.
 */
export function copyableLink(source: SourceKind, notionId: string, demoHref: string): string {
  return source === "demo" ? demoUrl(demoHref, window.location.origin) : notionPageUrl(notionId)
}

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
  const [state, setState] = useState<CopyState>(IDLE)

  useEffect(() => {
    if (state.kind === "idle") return
    const id = setTimeout(() => setState(IDLE), FEEDBACK_MS)
    return () => clearTimeout(id)
  }, [state])

  async function copy() {
    // Taken now: the props may already belong to another item when the clipboard answers.
    const copiedName = name
    const url = copyableLink(source, notionId, demoHref)
    try {
      await navigator.clipboard.writeText(url)
      setState({ kind: "copied", name: copiedName })
    } catch {
      setState({ kind: "failed", name: copiedName })
    }
  }

  const label = `Copy link to ${name}`
  const tooltip = state.kind === "copied" ? "Copied" : state.kind === "failed" ? "Couldn't copy the link" : "Copy link"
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
        className={`rounded-md p-1.5 outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-blue-500 ${
          state.kind === "copied"
            ? "text-green-600 dark:text-green-400"
            : state.kind === "failed"
              ? "text-red-600 dark:text-red-400"
              : "text-muted"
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
          {state.kind === "copied" ? (
            <path d="m3.5 8.5 3 3 6-7" />
          ) : (
            <path d="M6.5 9.5a2.5 2.5 0 0 0 3.5 0l2.5-2.5A2.5 2.5 0 0 0 9 3.5l-.75.75M9.5 6.5a2.5 2.5 0 0 0-3.5 0L3.5 9A2.5 2.5 0 0 0 7 12.5l.75-.75" />
          )}
        </svg>
      </button>
      {/* Announced by screen readers; empty while idle. */}
      <span role="status" className="sr-only">
        {state.kind === "copied"
          ? `Link to ${state.name} copied`
          : state.kind === "failed"
            ? `Couldn't copy the link to ${state.name}`
            : ""}
      </span>
    </span>
  )
}
