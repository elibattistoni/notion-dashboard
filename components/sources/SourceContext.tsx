"use client"

import { createContext, useContext } from "react"
import type { DataSource } from "@/lib/data/source"

// Which data source this build reads. Set once by the root layout through NotionSourceProvider or
// DemoSourceProvider; each of those imports only its own source.

const SourceContext = createContext<DataSource | null>(null)

export function SourceProvider({ source, children }: { source: DataSource; children: React.ReactNode }) {
  return <SourceContext value={source}>{children}</SourceContext>
}

export function useDataSource(): DataSource {
  const source = useContext(SourceContext)
  if (!source) throw new Error("useDataSource must be used inside a source provider (see the root layout)")
  return source
}
