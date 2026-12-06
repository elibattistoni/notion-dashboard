"use client"

import { PAGE_TITLE } from "./typography"

// What app/error.tsx and app/global-error.tsx show. Styled with classes only: Next.js's built-in error
// pages use style attributes and an inline <style> without the nonce, which the production CSP blocks.

/** The digest of a server error, the only detail production sends to the browser (in the server log too). */
export function errorDigest(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null || !("digest" in error)) return undefined
  return typeof error.digest === "string" ? error.digest : undefined
}

export function ErrorView({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = errorDigest(error)
  return (
    <main className="mx-auto max-w-2xl px-6 py-16">
      <h1 className={PAGE_TITLE}>Something went wrong</h1>
      <p className="mt-2 text-neutral-600 dark:text-neutral-400">
        {digest ? "A server error occurred." : "This page couldn't be shown."} Try again, or go back to the dashboard.
      </p>
      <div className="mt-10 flex items-center gap-4 text-sm">
        <button
          type="button"
          onClick={retry}
          className="rounded-md bg-neutral-900 px-3 py-1.5 font-medium text-white outline-none hover:bg-neutral-700 focus-visible:ring-2 focus-visible:ring-blue-500 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-neutral-300"
        >
          Try again
        </button>
        {/* A full page load on purpose, not client navigation (<Link>): the router may be what broke. */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/" className="text-link underline-offset-2 hover:underline">
          Back to the dashboard
        </a>
      </div>
      {digest && <p className="mt-10 font-mono text-xs text-muted">Error {digest}</p>}
    </main>
  )
}
