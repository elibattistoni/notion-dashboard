import { RootDocument, ROOT_METADATA } from "@/components/RootDocument"
import { DemoSourceProvider } from "@/components/sources/DemoSourceProvider"
import "./globals.css"

// Root layout of the demo export (DATA_SOURCE=demo, see next.config.ts): pages are built ahead of
// time and the data is made up in the browser. Nothing here imports Notion code.

// Every demo title ends in "(demo)", so the launcher never mistakes a demo window for the local app.
export const metadata = { ...ROOT_METADATA, title: { template: "%s · Scorcio (demo)", default: "Scorcio (demo)" } }

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <RootDocument>
      <DemoSourceProvider>{children}</DemoSourceProvider>
    </RootDocument>
  )
}
