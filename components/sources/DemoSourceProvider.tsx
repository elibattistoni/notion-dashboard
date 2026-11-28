"use client"

import { createDemoSource } from "@/lib/data/demo-source"
import { SourceProvider } from "./SourceContext"

// Creating the source builds nothing yet: the fixtures are built on the first load, in the browser.
const source = createDemoSource()

export function DemoSourceProvider({ children }: { children: React.ReactNode }) {
  return <SourceProvider source={source}>{children}</SourceProvider>
}
