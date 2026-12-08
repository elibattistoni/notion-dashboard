"use client"

// Modal frame for the task and doc windows, open while the URL has ?task=<id> or ?doc=<id> (see
// TaskLink.tsx).
// Focus: moves into the dialog on open, the page behind it is inert, Esc (from anywhere on the page)
// and the backdrop close it, and focus goes back to the row that opened it.

import { useEffect, useRef } from "react"
import { APP_FRAME_ID } from "@/lib/dom"
import { useCloseWindow } from "./TaskLink"

export function Modal({ children, labelledBy }: { children: React.ReactNode; labelledBy: string }) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const close = useCloseWindow()
  // The setup below runs once per open modal; `close` changes with the URL (another task opened inside).
  const closeRef = useRef(close)
  useEffect(() => {
    closeRef.current = close
  }, [close])

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const frame = document.getElementById(APP_FRAME_ID)
    frame?.setAttribute("inert", "")
    const overflow = document.body.style.overflow
    document.body.style.overflow = "hidden"
    dialogRef.current?.focus()
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault()
        closeRef.current()
      }
    }
    document.addEventListener("keydown", onKeyDown)
    return () => {
      document.removeEventListener("keydown", onKeyDown)
      frame?.removeAttribute("inert")
      document.body.style.overflow = overflow
      if (opener?.isConnected) opener.focus()
    }
  }, [])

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
        className="flex h-[min(52rem,calc(100vh-2rem))] w-[min(76rem,calc(100vw-2rem))] overflow-hidden rounded-xl bg-card shadow-2xl outline-none dark:ring-1 dark:ring-line"
      >
        {children}
      </div>
    </div>
  )
}
