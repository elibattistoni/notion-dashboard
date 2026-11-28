import { Suspense } from "react"
import { DataProvider } from "@/components/dashboard/DataProvider"
import { AppShell } from "@/components/dashboard/Shell"

// Shared by both builds. The data comes from the source the root layout chose (Notion or demo).
// The shell reads the query string (?id=, ?task=), which a page built ahead of time only knows in
// the browser: Suspense lets the static export prerender the rest and fill this in after load.
export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <DataProvider>
      <Suspense>
        <AppShell>{children}</AppShell>
      </Suspense>
    </DataProvider>
  )
}
