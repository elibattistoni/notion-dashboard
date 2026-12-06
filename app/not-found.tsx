import Link from "next/link"
import { PAGE_TITLE } from "@/components/typography"

// Own 404 page: Next.js's built-in one uses an inline <style> without the CSP nonce, which the CSP blocks.
export default function NotFound() {
  return (
    <main className="mx-auto max-w-2xl px-6 py-16">
      <h1 className={PAGE_TITLE}>Page not found</h1>
      <p className="mt-2 text-neutral-600 dark:text-neutral-400">This page doesn&apos;t exist.</p>
      <p className="mt-10 text-sm">
        <Link href="/" className="text-link underline-offset-2 hover:underline">
          Back to the dashboard
        </Link>
      </p>
    </main>
  )
}
