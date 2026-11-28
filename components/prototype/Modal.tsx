"use client"

// Modal frame for the task window (an intercepted route, so it has its own URL).
// Focus: moves into the dialog on open, the page behind it is inert, Esc (from anywhere on the page,
// e.g. the Prototype controls) and the backdrop close it, and focus goes back to the row that opened it.

import { useRouter } from "next/navigation"
import { useCallback, useEffect, useRef } from "react"
import { APP_FRAME_ID } from "@/lib/prototype/dom"

/** Set on <body> while a modal is open, so page-level widgets can step aside (see PrototypeControls). */
export const MODAL_OPEN_ATTR = "data-modal-open"

export function Modal({
  children,
  labelledBy,
  aside,
}: {
  children: React.ReactNode
  labelledBy: string
  /** Extra controls that belong to the dialog's focus scope (e.g. the Prototype controls). */
  aside?: React.ReactNode
}) {
  const router = useRouter()
  const dialogRef = useRef<HTMLDivElement>(null)
  const close = useCallback(() => router.back(), [router])

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const frame = document.getElementById(APP_FRAME_ID)
    frame?.setAttribute("inert", "")
    const overflow = document.body.style.overflow
    document.body.style.overflow = "hidden"
    document.body.setAttribute(MODAL_OPEN_ATTR, "")
    dialogRef.current?.focus()
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault()
        close()
      }
    }
    document.addEventListener("keydown", onKeyDown)
    return () => {
      document.removeEventListener("keydown", onKeyDown)
      document.body.removeAttribute(MODAL_OPEN_ATTR)
      frame?.removeAttribute("inert")
      document.body.style.overflow = overflow
      if (opener?.isConnected) opener.focus()
    }
  }, [close])

  return (
    <div
      className="fixed inset-0 z-30 flex items-center justify-center bg-neutral-950/40 p-4 backdrop-blur-[1px]"
      onMouseDown={e => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        tabIndex={-1}
        // Fixed size: opening or closing side panels never resizes the window; its columns scroll instead.
        className="flex h-[min(52rem,calc(100vh-2rem))] w-[min(76rem,calc(100vw-2rem))] overflow-hidden rounded-xl bg-white shadow-2xl outline-none dark:bg-neutral-900 dark:ring-1 dark:ring-neutral-800"
      >
        {children}
        {aside}
      </div>
    </div>
  )
}

export function useCloseModal() {
  const router = useRouter()
  return useCallback(() => router.back(), [router])
}
