import type { Metadata } from "next"
import { APP_FRAME_ID } from "@/lib/prototype/dom"
import { PrototypeProvider } from "@/components/prototype/PrototypeProvider"
import { PrototypeControls, Sidebar, UpdatedIndicator } from "@/components/prototype/Shell"
import { toISODate } from "@/lib/prototype/tasks"

// Fake data is built per request, so "today" and the overdue/due-soon lists are never stale.
export const dynamic = "force-dynamic"

export const metadata: Metadata = {
  title: "Prototype · Notion Dashboard",
  description: "Clickable UI prototype with made-up data",
}

// `modal` is the @modal slot: the task window opens there over the current page (intercepted route).
export default function PrototypeLayout({ children, modal }: { children: React.ReactNode; modal: React.ReactNode }) {
  return (
    // One reference day for server render and hydration (see PrototypeProvider).
    <PrototypeProvider today={toISODate(new Date())}>
      <div id={APP_FRAME_ID} className="flex min-h-screen flex-col md:flex-row">
        <aside className="shrink-0 border-b border-neutral-200 bg-neutral-50 md:sticky md:top-0 md:h-screen md:w-60 md:border-r md:border-b-0 dark:border-neutral-800 dark:bg-neutral-900/60">
          <Sidebar />
        </aside>
        <div className="min-w-0 flex-1">
          <div className="flex justify-end px-6 pt-4 md:px-10">
            <UpdatedIndicator />
          </div>
          <main className="px-6 pt-2 pb-24 md:px-10">{children}</main>
        </div>
      </div>
      {modal}
      <PrototypeControls />
    </PrototypeProvider>
  )
}
