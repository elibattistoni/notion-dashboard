export function Skeleton({ className = "" }: { className?: string }) {
  return <div aria-hidden className={`animate-pulse rounded bg-neutral-200 dark:bg-neutral-800 ${className}`} />
}

/** Placeholder rows while the first load from Notion runs. */
export function SkeletonRows({ rows = 6 }: { rows?: number }) {
  return (
    <div aria-busy="true" aria-label="Loading tasks" className="space-y-2">
      {Array.from({ length: rows }, (_, i) => (
        <div
          key={i}
          className="flex items-center gap-3 rounded-lg border border-neutral-100 px-3 py-2.5 dark:border-neutral-800"
        >
          <Skeleton className="h-5 w-20 rounded-full" />
          <Skeleton className={`h-4 ${i % 3 === 0 ? "w-1/2" : i % 3 === 1 ? "w-2/3" : "w-1/3"}`} />
          <Skeleton className="ml-auto h-4 w-12" />
        </div>
      ))}
    </div>
  )
}

export function EmptyState({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-neutral-300 px-6 py-10 text-center dark:border-neutral-700">
      <p className="font-medium">{title}</p>
      {children && <div className="mt-1 text-sm text-neutral-500">{children}</div>}
    </div>
  )
}
