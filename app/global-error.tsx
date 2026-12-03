"use client" // Error boundaries must be Client Components.

import { ErrorView } from "@/components/ErrorView"
import { RootDocument } from "@/components/RootDocument"
import { useStoredTheme } from "@/components/ThemeToggle"
import "./globals.css"

// Own page for errors in the root layout. It replaces the root layout, so it brings the same <html>
// shell and the global styles. No `metadata` export in an error boundary: the title is a React <title>.
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  // The browser draws this page itself, so the theme script in RootDocument doesn't run: apply the theme here.
  useStoredTheme()
  return (
    <RootDocument>
      <title>Something went wrong · Notion Dashboard</title>
      <ErrorView error={error} retry={retry} />
    </RootDocument>
  )
}
