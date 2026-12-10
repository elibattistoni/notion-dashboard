// Every keyboard shortcut of Scorcio, in one list: what the page handles (the sidebar, the tabs) and
// what the desktop app's menu handles (src-tauri/src/main.rs, build_menu). Task 53 will make them
// editable from here. A plain module: no React, no browser APIs until a function is called.
//
// "mod" is ⌘ on a Mac and Ctrl elsewhere. A key is matched by the character it types (e.key) or by its
// place on the keyboard (e.code), so ⌘1 works on layouts where the digit row needs Shift (AZERTY), and
// ⌘⇧] works although Shift turns "]" into "}" on a US layout.

export type KeyBinding = {
  /** ⌘ on a Mac, Ctrl elsewhere. */
  mod?: boolean
  /** The Control key itself, on every system (⌃Tab). */
  ctrl?: boolean
  shift?: boolean
  alt?: boolean
  /** The character as a US layout types it without Shift, also what the UI shows. */
  key: string
  /** KeyboardEvent.code of the same key. */
  code: string
}

export type ShortcutId =
  | "toggle-sidebar"
  | `tab-${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8}`
  | "last-tab"
  | "next-tab"
  | "previous-tab"
  | "close-tab"
  | "reload"
  | "back"
  | "forward"
  | "quit"

export type Shortcut = {
  id: ShortcutId
  label: string
  /** Any of these runs it; the first is the one shown in tooltips. */
  keys: KeyBinding[]
  /**
   * Who handles it: the page (in the desktop app and in a browser, if the browser lets the key through)
   * or the desktop app's menu (desktop app only; listed here so the list is complete).
   */
  handler: "page" | "desktop-menu"
}

const TAB_NUMBERS = [1, 2, 3, 4, 5, 6, 7, 8] as const

export const SHORTCUTS: readonly Shortcut[] = [
  {
    id: "toggle-sidebar",
    label: "Hide or show the sidebar",
    keys: [{ mod: true, key: "\\", code: "Backslash" }],
    handler: "page",
  },
  ...TAB_NUMBERS.map((n): Shortcut => ({
    id: `tab-${n}`,
    label: `Go to tab ${n}`,
    keys: [{ mod: true, key: String(n), code: `Digit${n}` }],
    handler: "page",
  })),
  {
    id: "last-tab",
    label: "Go to the last tab",
    keys: [{ mod: true, key: "9", code: "Digit9" }],
    handler: "page",
  },
  {
    id: "next-tab",
    label: "Next tab",
    keys: [
      { ctrl: true, key: "Tab", code: "Tab" },
      { mod: true, shift: true, key: "]", code: "BracketRight" },
    ],
    handler: "page",
  },
  {
    id: "previous-tab",
    label: "Previous tab",
    keys: [
      { ctrl: true, shift: true, key: "Tab", code: "Tab" },
      { mod: true, shift: true, key: "[", code: "BracketLeft" },
    ],
    handler: "page",
  },
  {
    id: "close-tab",
    label: "Close the tab (the last one goes back to the Dashboard)",
    keys: [{ mod: true, key: "w", code: "KeyW" }],
    handler: "page",
  },
  { id: "reload", label: "Reload", keys: [{ mod: true, key: "r", code: "KeyR" }], handler: "desktop-menu" },
  { id: "back", label: "Back", keys: [{ mod: true, key: "[", code: "BracketLeft" }], handler: "desktop-menu" },
  { id: "forward", label: "Forward", keys: [{ mod: true, key: "]", code: "BracketRight" }], handler: "desktop-menu" },
  { id: "quit", label: "Quit Scorcio", keys: [{ mod: true, key: "q", code: "KeyQ" }], handler: "desktop-menu" },
]

export function shortcut(id: ShortcutId): Shortcut {
  const found = SHORTCUTS.find(s => s.id === id)
  if (!found) throw new Error(`Unknown shortcut ${id}`)
  return found
}

/** True on a Mac (and iPad), where "mod" is ⌘. Call it in the browser only. */
export function isMac(): boolean {
  return /Mac|iPhone|iPad/.test(navigator.platform)
}

/** The modifier keys a binding needs, as real keys on this system. */
function modifiers(b: KeyBinding, mac: boolean) {
  return {
    meta: mac && !!b.mod,
    ctrl: !!b.ctrl || (!mac && !!b.mod),
    shift: !!b.shift,
    alt: !!b.alt,
  }
}

/**
 * True when the event is this binding, with exactly its modifiers (so ⌘⌥\ stays free). Letters match
 * only the character typed: on another layout (Dvorak) the key in the place of W types something else.
 */
export function matchesBinding(e: KeyboardEvent, b: KeyBinding, mac: boolean): boolean {
  const m = modifiers(b, mac)
  if (e.metaKey !== m.meta || e.ctrlKey !== m.ctrl || e.shiftKey !== m.shift || e.altKey !== m.alt) return false
  if (e.key.toLowerCase() === b.key.toLowerCase()) return true
  return !/^[a-z]$/i.test(b.key) && e.code === b.code
}

/** The page-handled shortcut this key press is, if any. */
export function pageShortcutFor(e: KeyboardEvent, mac: boolean = isMac()): ShortcutId | null {
  for (const s of SHORTCUTS) {
    if (s.handler === "page" && s.keys.some(b => matchesBinding(e, b, mac))) return s.id
  }
  return null
}

/** How a binding reads in a tooltip: "⌘⇧]" on a Mac, "Ctrl+Shift+]" elsewhere. */
export function formatBinding(b: KeyBinding, mac: boolean): string {
  const m = modifiers(b, mac)
  const key = b.key.length === 1 ? b.key.toUpperCase() : b.key
  if (mac) return `${m.ctrl ? "⌃" : ""}${m.alt ? "⌥" : ""}${m.shift ? "⇧" : ""}${m.meta ? "⌘" : ""}${key}`
  return [m.ctrl && "Ctrl", m.alt && "Alt", m.shift && "Shift", key].filter(Boolean).join("+")
}

/** The binding in aria-keyshortcuts syntax ("Meta+Shift+]"). */
export function ariaBinding(b: KeyBinding, mac: boolean): string {
  const m = modifiers(b, mac)
  return [m.meta && "Meta", m.ctrl && "Control", m.alt && "Alt", m.shift && "Shift", b.key].filter(Boolean).join("+")
}
