"use client" // Error boundaries must be Client Components.

import { ErrorView } from "@/components/ErrorView"
import { RootDocument } from "@/components/RootDocument"
import "./globals.css"

// Own page for errors in the root layout. It replaces the root layout, so it brings the same <html>
// shell (theme script included) and the global styles. No `metadata` export in an error boundary: the
// title is a React <title>.
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <RootDocument>
      <title>Something went wrong · Notion Dashboard</title>
      <ErrorView error={error} retry={retry} />
    </RootDocument>
  )
}
