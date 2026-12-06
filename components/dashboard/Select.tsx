// A native <select> with its own chevron, so the arrow has room and never touches the border.

export function Select({ className = "", children, ...props }: React.ComponentProps<"select">) {
  return (
    <span className={`relative inline-flex ${className}`}>
      <select
        {...props}
        className="appearance-none rounded-md border border-neutral-300 bg-white py-1 pr-8 pl-2.5 text-sm text-neutral-900 outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100"
      >
        {children}
      </select>
      <svg
        aria-hidden
        viewBox="0 0 16 16"
        className="pointer-events-none absolute top-1/2 right-2.5 size-3 -translate-y-1/2 text-neutral-500"
        fill="currentColor"
      >
        <path d="M4 6h8l-4 4.5Z" />
      </svg>
    </span>
  )
}
