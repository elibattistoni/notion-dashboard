"use client"

// A small menu at the pointer (right-click) or under an element (the keyboard's menu key, Shift+F10),
// in place of the browser's own. Keyboard: ↑/↓, Home and End move, Enter or Space chooses, Esc and Tab
// close and hand focus back to the element it was opened on, and so does a page shortcut, which then
// runs (lib/shortcuts.ts). A click elsewhere, scrolling, resizing or leaving the window closes it.

import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { pageShortcutFor } from "@/lib/shortcuts"

export type MenuItem = {
  label: string
  /** May return a promise of a short result to show in place of the label before the menu closes. */
  onSelect: () => void | Promise<string>
}

export type MenuPosition = { x: number; y: number }

/** Where a contextmenu event asks for the menu: the pointer, or below the element for the keyboard. */
export function menuPosition(e: React.MouseEvent<HTMLElement>): MenuPosition {
  if (e.clientX !== 0 || e.clientY !== 0) return { x: e.clientX, y: e.clientY }
  const rect = e.currentTarget.getBoundingClientRect()
  return { x: rect.left, y: rect.bottom }
}

/** How long a result ("Link copied") stays before the menu closes. */
const RESULT_MS = 800
/** Space kept between the menu and the window's edges. */
const EDGE = 8

export function ContextMenu({
  label,
  position,
  items,
  onClose,
}: {
  /** The menu's accessible name, e.g. the project's name. */
  label: string
  position: MenuPosition
  items: MenuItem[]
  /** `restoreFocus`: false when focus went somewhere else on purpose (a click outside). */
  onClose: (restoreFocus: boolean) => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [result, setResult] = useState<{ index: number; text: string } | null>(null)
  const closeRef = useRef(onClose)
  useEffect(() => {
    closeRef.current = onClose
  })

  // Placed through element.style (the CSP blocks style attributes), kept inside the window.
  useLayoutEffect(() => {
    const menu = ref.current
    if (!menu) return
    const { width, height } = menu.getBoundingClientRect()
    const x = Math.max(EDGE, Math.min(position.x, window.innerWidth - width - EDGE))
    const y = Math.max(EDGE, Math.min(position.y, window.innerHeight - height - EDGE))
    menu.style.left = `${x}px`
    menu.style.top = `${y}px`
    menuItems(menu)[0]?.focus()
  }, [position])

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) closeRef.current(false)
    }
    const dismiss = () => closeRef.current(false)
    document.addEventListener("pointerdown", onPointerDown, true)
    window.addEventListener("resize", dismiss)
    window.addEventListener("blur", dismiss)
    document.addEventListener("scroll", dismiss, true)
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true)
      window.removeEventListener("resize", dismiss)
      window.removeEventListener("blur", dismiss)
      document.removeEventListener("scroll", dismiss, true)
    }
  }, [])

  useEffect(() => {
    if (!result) return
    const id = setTimeout(() => closeRef.current(true), RESULT_MS)
    return () => clearTimeout(id)
  }, [result])

  function onKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    const menu = ref.current
    if (!menu) return
    // A page shortcut (⌘1, ⌃Tab, ⌘W…) acts on the page: the menu closes first, and the key goes on.
    if (pageShortcutFor(e.nativeEvent)) {
      onClose(true)
      return
    }
    const all = menuItems(menu)
    const at = all.indexOf(document.activeElement as HTMLElement)
    const move: Record<string, number> = {
      ArrowDown: (at + 1) % all.length,
      ArrowUp: (at - 1 + all.length) % all.length,
      Home: 0,
      End: all.length - 1,
    }
    if (e.key in move) {
      e.preventDefault()
      all[move[e.key]]?.focus()
    } else if (e.key === "Escape" || e.key === "Tab") {
      e.preventDefault()
      e.stopPropagation()
      onClose(true)
    }
  }

  async function choose(index: number) {
    if (result) return
    const outcome = items[index].onSelect()
    if (!outcome) {
      onClose(true)
      return
    }
    setResult({ index, text: await outcome })
  }

  return (
    <div
      ref={ref}
      role="menu"
      aria-label={label}
      onKeyDown={onKeyDown}
      onContextMenu={e => e.preventDefault()}
      className="fixed z-50 min-w-44 rounded-lg border border-line bg-card p-1 text-sm shadow-lg"
    >
      {items.map((item, i) => (
        <button
          key={item.label}
          type="button"
          role="menuitem"
          tabIndex={-1}
          onClick={() => void choose(i)}
          className="block w-full rounded-md px-2.5 py-1.5 text-left text-neutral-800 outline-none hover:bg-hover focus-visible:bg-hover dark:text-neutral-200"
        >
          {result?.index === i ? result.text : item.label}
        </button>
      ))}
      <p role="status" className="sr-only">
        {result?.text ?? ""}
      </p>
    </div>
  )
}

function menuItems(menu: HTMLElement): HTMLElement[] {
  return Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]'))
}
