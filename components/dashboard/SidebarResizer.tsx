"use client"

// The handle on the sidebar's right edge: drag it, or focus it and use the arrow keys, to change the
// sidebar's width. Double-click goes back to the default. The width is kept in localStorage;
// SIDEBAR_SCRIPT (lib/sidebar.ts) applies it before the first paint, so a reload doesn't jump.
// Wide screens only: on small screens the sidebar sits above the page at full width.

import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import { SIDEBAR_ID } from "@/lib/dom"
import {
  clampSidebarWidth,
  parseSidebarWidth,
  SIDEBAR_STORAGE_KEY as KEY,
  SIDEBAR_WIDTH,
  SIDEBAR_WIDTH_VAR,
} from "@/lib/sidebar"

const EVENT = "sidebarwidthchange"

// One source of truth for the saved width: localStorage when it works, this in-memory copy when it
// doesn't (private mode, blocked site data), as in ThemeToggle.
let memoryWidth: number | null = null
let storageWorks = true
// True while the handle is being dragged: the drag then owns the visible width (one handle per page).
let dragging = false

function readWidth(): number {
  if (!storageWorks) return memoryWidth ?? SIDEBAR_WIDTH.default
  try {
    return parseSidebarWidth(localStorage.getItem(KEY)) ?? SIDEBAR_WIDTH.default
  } catch {
    return memoryWidth ?? SIDEBAR_WIDTH.default
  }
}

/** Through element.style (CSSOM), which the CSP allows; never a style attribute in the HTML. */
function applyWidth(px: number) {
  document.documentElement.style.setProperty(SIDEBAR_WIDTH_VAR, `${px}px`)
}

function subscribe(onChange: () => void) {
  // A width chosen in another tab arrives as a "storage" event: apply it here too, unless a drag is
  // running here (it applies the saved width when it ends without a change of its own).
  const onStorage = (e: StorageEvent) => {
    if (e.key !== null && e.key !== KEY) return
    if (!dragging) applyWidth(readWidth())
    onChange()
  }
  window.addEventListener(EVENT, onChange)
  window.addEventListener("storage", onStorage)
  return () => {
    window.removeEventListener(EVENT, onChange)
    window.removeEventListener("storage", onStorage)
  }
}

function saveWidth(px: number) {
  memoryWidth = px
  try {
    // The default isn't stored: a later change of the default then reaches this browser too.
    if (px === SIDEBAR_WIDTH.default) localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, String(px))
    storageWorks = true
  } catch {
    storageWorks = false
  }
  applyWidth(px)
  window.dispatchEvent(new Event(EVENT))
}

const KEY_STEPS: Record<string, (px: number) => number> = {
  ArrowLeft: px => px - SIDEBAR_WIDTH.step,
  ArrowRight: px => px + SIDEBAR_WIDTH.step,
  Home: () => SIDEBAR_WIDTH.min,
  End: () => SIDEBAR_WIDTH.max,
}

export function SidebarResizer() {
  const saved = useSyncExternalStore(subscribe, readWidth, () => SIDEBAR_WIDTH.default)
  // While dragging, the width follows the pointer and is saved only when the drag ends.
  const [dragWidth, setDragWidth] = useState<number | null>(null)
  const drag = useRef<{ pointerId: number; startX: number; startWidth: number; width: number } | null>(null)
  const width = dragWidth ?? saved

  // Unmounted in the middle of a drag: show the saved width again, and let other tabs' widths apply.
  useEffect(
    () => () => {
      if (!drag.current) return
      drag.current = null
      dragging = false
      applyWidth(readWidth())
    },
    [],
  )

  function onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    // Only the main button, and one pointer at a time: a second finger can't take over a drag.
    if (e.button !== 0 || drag.current) return
    // No text selection while dragging.
    e.preventDefault()
    e.currentTarget.setPointerCapture?.(e.pointerId)
    drag.current = { pointerId: e.pointerId, startX: e.clientX, startWidth: width, width }
    dragging = true
    setDragWidth(width)
  }

  function onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const d = drag.current
    if (!d || d.pointerId !== e.pointerId) return
    const px = clampSidebarWidth(d.startWidth + e.clientX - d.startX)
    if (px === d.width) return
    d.width = px
    setDragWidth(px)
    applyWidth(px)
  }

  function endDrag(e: React.PointerEvent<HTMLDivElement>) {
    const d = drag.current
    if (!d || d.pointerId !== e.pointerId) return
    drag.current = null
    dragging = false
    setDragWidth(null)
    if (d.width !== d.startWidth) saveWidth(d.width)
    // No change of its own: show the saved width, which another tab may have changed meanwhile.
    else applyWidth(readWidth())
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    const next = KEY_STEPS[e.key]
    // During a drag the pointer owns the width; its release would overwrite a key's change anyway.
    if (!next || drag.current) return
    e.preventDefault()
    const px = clampSidebarWidth(next(width))
    if (px !== width) saveWidth(px)
  }

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize sidebar"
      aria-controls={SIDEBAR_ID}
      aria-valuemin={SIDEBAR_WIDTH.min}
      aria-valuemax={SIDEBAR_WIDTH.max}
      aria-valuenow={width}
      aria-valuetext={`${width} pixels`}
      tabIndex={0}
      title="Drag to resize · double-click to reset"
      data-dragging={dragWidth !== null || undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      // Capture lost without a pointerup (e.g. the window lost focus): end the drag there. After a
      // pointerup it fires too, and finds no drag.
      onLostPointerCapture={endDrag}
      onKeyDown={onKeyDown}
      onDoubleClick={() => saveWidth(SIDEBAR_WIDTH.default)}
      // A 12px hit area centred on the sidebar's right border; the line inside shows on hover,
      // focus and while dragging.
      className="group absolute inset-y-0 -right-1.5 z-10 hidden w-3 cursor-col-resize touch-none outline-none md:block"
    >
      <span
        aria-hidden
        className="mx-auto block h-full w-0.5 transition-colors group-hover:bg-blue-400 group-focus-visible:bg-blue-500 group-data-dragging:bg-blue-500"
      />
    </div>
  )
}
