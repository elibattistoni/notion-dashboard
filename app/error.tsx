"use client" // Error boundaries must be Client Components.

import { ErrorView } from "@/components/ErrorView"

// Own error page for errors below the root layout, which stays (with its styles and theme).
export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  return <ErrorView error={error} retry={retry} />
}
