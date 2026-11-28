import type { Metadata } from "next"
import { THEME_SCRIPT } from "@/components/ThemeToggle"
import "./globals.css"

export const metadata: Metadata = {
  title: "Notion Dashboard",
  description: "Projects, tasks, comments and docs from Work Hub",
}

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    // The theme script and browser extensions change <html> before React hydrates; ignore that (this element only).
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Sets the .dark class before the first paint. Static string, no user input. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="min-h-screen bg-white text-neutral-900 antialiased dark:bg-neutral-950 dark:text-neutral-100">
        {children}
      </body>
    </html>
  )
}
