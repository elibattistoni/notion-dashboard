// A native <select> with its own chevron, so the arrow has room and never touches the border.

export function Select({ className = "", children, ...props }: React.ComponentProps<"select">) {
  return (
    <span className={`relative inline-flex ${className}`}>
      <select
        {...props}
        className="appearance-none rounded-lg border border-line-strong bg-panel py-1.5 pr-8 pl-3 text-sm text-ink outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        {children}
      </select>
      <svg
        aria-hidden
        viewBox="0 0 16 16"
        className="pointer-events-none absolute top-1/2 right-2.5 size-3 -translate-y-1/2 text-muted"
        fill="currentColor"
      >
        <path d="M4 6h8l-4 4.5Z" />
      </svg>
    </span>
  )
}
