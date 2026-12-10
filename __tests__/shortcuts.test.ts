import { ariaBinding, formatBinding, pageShortcutFor, shortcut, SHORTCUTS } from "@/lib/shortcuts"

const press = (init: KeyboardEventInit) => new KeyboardEvent("keydown", init)

describe("SHORTCUTS", () => {
  it("has unique ids, and no key runs two page shortcuts", () => {
    expect(new Set(SHORTCUTS.map(s => s.id)).size).toBe(SHORTCUTS.length)
    const seen = new Set<string>()
    for (const s of SHORTCUTS.filter(s => s.handler === "page")) {
      for (const b of s.keys) {
        const key = JSON.stringify([!!b.mod, !!b.ctrl, !!b.shift, !!b.alt, b.code])
        expect(seen.has(key)).toBe(false)
        seen.add(key)
      }
    }
  })
})

describe("pageShortcutFor", () => {
  it("finds the tab shortcuts on a Mac", () => {
    expect(pageShortcutFor(press({ key: "1", code: "Digit1", metaKey: true }), true)).toBe("tab-1")
    expect(pageShortcutFor(press({ key: "9", code: "Digit9", metaKey: true }), true)).toBe("last-tab")
    expect(pageShortcutFor(press({ key: "Tab", code: "Tab", ctrlKey: true }), true)).toBe("next-tab")
    expect(pageShortcutFor(press({ key: "Tab", code: "Tab", ctrlKey: true, shiftKey: true }), true)).toBe(
      "previous-tab",
    )
    expect(pageShortcutFor(press({ key: "w", code: "KeyW", metaKey: true }), true)).toBe("close-tab")
  })

  it("matches ⌘⇧] although Shift turns the key into }", () => {
    const e = press({ key: "}", code: "BracketRight", metaKey: true, shiftKey: true })
    expect(pageShortcutFor(e, true)).toBe("next-tab")
  })

  it("matches digits by their place on layouts where they need Shift (AZERTY)", () => {
    expect(pageShortcutFor(press({ key: "&", code: "Digit1", metaKey: true }), true)).toBe("tab-1")
  })

  it("matches letters only by the character typed (Dvorak's key in the place of W types ,)", () => {
    expect(pageShortcutFor(press({ key: ",", code: "KeyW", metaKey: true }), true)).toBeNull()
    expect(pageShortcutFor(press({ key: "w", code: "Comma", metaKey: true }), true)).toBe("close-tab")
  })

  it("needs exactly the binding's modifiers", () => {
    expect(pageShortcutFor(press({ key: "w", code: "KeyW", metaKey: true, altKey: true }), true)).toBeNull()
    expect(pageShortcutFor(press({ key: "w", code: "KeyW", ctrlKey: true }), true)).toBeNull()
    expect(pageShortcutFor(press({ key: "[", code: "BracketLeft", metaKey: true }), true)).toBeNull() // Back: the app menu
  })

  it("uses Ctrl for ⌘ on other systems", () => {
    expect(pageShortcutFor(press({ key: "2", code: "Digit2", ctrlKey: true }), false)).toBe("tab-2")
    expect(pageShortcutFor(press({ key: "2", code: "Digit2", metaKey: true }), false)).toBeNull()
    expect(pageShortcutFor(press({ key: "Tab", code: "Tab", ctrlKey: true }), false)).toBe("next-tab")
  })
})

describe("formatBinding and ariaBinding", () => {
  it("reads like the menus of each system", () => {
    const next = shortcut("next-tab").keys
    expect(formatBinding(next[0], true)).toBe("⌃Tab")
    expect(formatBinding(next[1], true)).toBe("⇧⌘]")
    expect(formatBinding(next[1], false)).toBe("Ctrl+Shift+]")
    expect(formatBinding(shortcut("close-tab").keys[0], true)).toBe("⌘W")
    expect(ariaBinding(next[1], true)).toBe("Meta+Shift+]")
    expect(ariaBinding(shortcut("toggle-sidebar").keys[0], false)).toBe("Control+\\")
  })
})
