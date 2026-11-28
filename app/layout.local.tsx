import { connection } from "next/server"
import { RootDocument, ROOT_METADATA } from "@/components/RootDocument"
import { NotionSourceProvider } from "@/components/sources/NotionSourceProvider"
import "./globals.css"

// Root layout of the local app (DATA_SOURCE=notion, see next.config.ts).

export const metadata = ROOT_METADATA

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // Every page renders per request, so Next.js can add the CSP nonce from proxy.local.ts to its scripts
  // (a page built ahead of time has no nonce and its scripts would be blocked). Covers the 404 page too.
  await connection()
  return (
    <RootDocument>
      <NotionSourceProvider>{children}</NotionSourceProvider>
    </RootDocument>
  )
}
