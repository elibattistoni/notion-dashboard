import type { Metadata } from "next"
import { sora } from "@/app/fonts/fonts"
import { SIDEBAR_SCRIPT } from "@/lib/sidebar"
import { THEME_SCRIPT } from "@/lib/theme"

// The <html> shell shared by both root layouts (app/layout.local.tsx and app/layout.demo.tsx).

export const ROOT_METADATA: Metadata = {
  // Pages set only their own name ("Project"); the template adds the product name. The Linux launcher
  // finds the app's window by this suffix (scripts/scorcio/lib.ts), so the demo uses its own.
  title: { template: "%s · Scorcio", default: "Scorcio" },
  description: "Projects, tasks, comments and docs from Work Hub",
}

export function RootDocument({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    // The head scripts and browser extensions change <html> before React hydrates; ignore that (this element only).
    // sora.variable defines --font-sora (Tailwind's font-display) for the whole page.
    <html lang="en" className={sora.variable} suppressHydrationWarning>
      {/* A root layout's own <head> (App Router); the rule is meant for next/head in the Pages Router
          and only exempts files under app/, so it flags this shared component. */}
      {/* eslint-disable-next-line @next/next/no-head-element */}
      <head>
        {/* Sets the .dark class before the first paint. Static string, no user input; allowed by its
            hash in the CSP (lib/security.ts), so its text must stay exactly THEME_SCRIPT. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
        {/* Sets the saved sidebar width (--sidebar-width) before the first paint. Same rules: allowed by
            its hash, so its text must stay exactly SIDEBAR_SCRIPT. */}
        <script dangerouslySetInnerHTML={{ __html: SIDEBAR_SCRIPT }} />
      </head>
      <body className="min-h-screen bg-page text-neutral-900 antialiased dark:text-neutral-100">{children}</body>
    </html>
  )
}
