import type { Metadata } from "next"
import { FONT_VARIABLES } from "@/app/fonts/fonts"
import { THEME_SCRIPT } from "@/lib/theme"

// The <html> shell shared by both root layouts (app/layout.local.tsx and app/layout.demo.tsx).

export const ROOT_METADATA: Metadata = {
  title: "Notion Dashboard",
  description: "Projects, tasks, comments and docs from Work Hub",
}

export function RootDocument({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    // The theme script and browser extensions change <html> before React hydrates; ignore that (this element only).
    <html lang="en" className={FONT_VARIABLES} suppressHydrationWarning>
      {/* A root layout's own <head> (App Router); the rule is meant for next/head in the Pages Router
          and only exempts files under app/, so it flags this shared component. */}
      {/* eslint-disable-next-line @next/next/no-head-element */}
      <head>
        {/* Sets the .dark class before the first paint. Static string, no user input; allowed by its
            hash in the CSP (lib/security.ts), so its text must stay exactly THEME_SCRIPT. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="min-h-screen bg-white text-neutral-900 antialiased dark:bg-neutral-950 dark:text-neutral-100">
        {children}
      </body>
    </html>
  )
}
