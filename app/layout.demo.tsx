import { RootDocument, ROOT_METADATA } from "@/components/RootDocument"
import { DemoSourceProvider } from "@/components/sources/DemoSourceProvider"
import "./globals.css"

// Root layout of the demo export (DATA_SOURCE=demo, see next.config.ts): pages are built ahead of
// time and the data is made up in the browser. Nothing here imports Notion code.

export const metadata = { ...ROOT_METADATA, title: "Notion Dashboard (demo)" }

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <RootDocument>
      <DemoSourceProvider>{children}</DemoSourceProvider>
    </RootDocument>
  )
}
