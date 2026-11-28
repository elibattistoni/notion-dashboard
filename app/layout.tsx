import type { Metadata } from "next"
import "./globals.css"

export const metadata: Metadata = {
  title: "Notion Dashboard",
  description: "Projects, tasks, comments and docs from Work Hub",
}

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-white text-neutral-900 antialiased dark:bg-neutral-950 dark:text-neutral-100">
        {children}
      </body>
    </html>
  )
}
