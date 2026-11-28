import type { Metadata } from "next"
import { THEME_SCRIPT } from "@/lib/theme"
import "./globals.css"

// Every page renders per request, so Next.js can add the CSP nonce from proxy.ts to its scripts
// (a page built ahead of time has no nonce and its scripts would be blocked). Covers the 404 page too.
export const dynamic = "force-dynamic"

export const metadata: Metadata = {
  title: "Notion Dashboard",
  description: "Projects, tasks, comments and docs from Work Hub",
}

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    // The theme script and browser extensions change <html> before React hydrates; ignore that (this element only).
    <html lang="en" suppressHydrationWarning>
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
