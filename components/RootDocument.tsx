import type { Metadata } from "next"
import { FONT_VARIABLES } from "@/app/fonts/fonts"

// The <html> shell shared by both root layouts (app/layout.local.tsx and app/layout.demo.tsx).
// Dark only: no theme switch, so no script runs before the first paint.

export const ROOT_METADATA: Metadata = {
  title: "Notion Dashboard",
  description: "Projects, tasks, comments and docs from Work Hub",
}

export function RootDocument({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    // Browser extensions may change <html> before React hydrates; ignore that (this element only).
    <html lang="en" className={FONT_VARIABLES} suppressHydrationWarning>
      <body className="min-h-screen bg-ground font-sans text-ink antialiased">{children}</body>
    </html>
  )
}
