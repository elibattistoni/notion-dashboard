import Link from "next/link"

// Own 404 page: Next.js's built-in one uses an inline <style> without the CSP nonce, which the CSP blocks.
export default function NotFound() {
  return (
    <main className="mx-auto max-w-2xl px-6 py-16">
      <h1 className="font-display text-5xl leading-none font-extrabold tracking-[0.01em] uppercase">Page not found</h1>
      <p className="mt-3 text-ink-2">This page doesn&apos;t exist.</p>
      <p className="mt-10 text-sm">
        <Link href="/" className="text-accent underline-offset-2 hover:text-accent-hi hover:underline">
          Back to the dashboard
        </Link>
      </p>
    </main>
  )
}
