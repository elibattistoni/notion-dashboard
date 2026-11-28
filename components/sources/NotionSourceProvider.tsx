"use client"

import { createNotionSource } from "@/lib/data/notion-source"
import { SourceProvider } from "./SourceContext"

const source = createNotionSource()

export function NotionSourceProvider({ children }: { children: React.ReactNode }) {
  return <SourceProvider source={source}>{children}</SourceProvider>
}
