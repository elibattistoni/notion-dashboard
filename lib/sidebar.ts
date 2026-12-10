// Sidebar width shared by the root layout (Server Component), the app shell and SidebarResizer
// (Client Components). A plain module, like lib/theme.ts: Server Components can import its values.
//
// The width is a CSS variable on <html> (--sidebar-width, default in app/globals.css): the sidebar's
// class reads it, SIDEBAR_SCRIPT sets the saved width before the first paint and the resizer sets it
// while dragging. Both set it through element.style (CSSOM), which the CSP allows; a style attribute
// in the HTML would be blocked (lib/security.ts).

export const SIDEBAR_STORAGE_KEY = "sidebar-width"
export const SIDEBAR_WIDTH_VAR = "--sidebar-width"

/**
 * Hidden sidebar (wide screens only): "1" in localStorage under this key, and this attribute on <html>,
 * which app/globals.css reads to hide the sidebar. Set by SIDEBAR_SCRIPT before the first paint and by
 * SidebarToggle.
 */
export const SIDEBAR_COLLAPSED_KEY = "sidebar-collapsed"
export const SIDEBAR_COLLAPSED_ATTR = "data-sidebar-collapsed"

/** Pixels. DEFAULT must match --sidebar-width in app/globals.css (a test checks it). */
export const SIDEBAR_WIDTH = { min: 192, max: 400, default: 240, step: 16 } as const

/** A whole number of pixels within the limits. */
export function clampSidebarWidth(px: number): number {
  return Math.min(SIDEBAR_WIDTH.max, Math.max(SIDEBAR_WIDTH.min, Math.round(px)))
}

/**
 * The width a stored value stands for: clamped (the limits may have changed since it was saved), or
 * null when it isn't a positive number. Same rules as SIDEBAR_SCRIPT.
 */
export function parseSidebarWidth(value: string | null): number | null {
  const px = Number(value)
  return value !== null && isFinite(px) && px > 0 ? clampSidebarWidth(px) : null
}

/**
 * Runs inline in <head> before the first paint, so a saved width or a hidden sidebar causes no layout
 * jump. Keep it in
 * sync with parseSidebarWidth(). Allowed by its hash in the CSP (lib/security.ts): its text is a
 * constant, and the stored value only ever reaches the page as a clamped number.
 */
export const SIDEBAR_SCRIPT = `(function(){try{var v=localStorage.getItem("${SIDEBAR_STORAGE_KEY}"),w=Number(v);if(v!==null&&isFinite(w)&&w>0)document.documentElement.style.setProperty("${SIDEBAR_WIDTH_VAR}",Math.min(${SIDEBAR_WIDTH.max},Math.max(${SIDEBAR_WIDTH.min},Math.round(w)))+"px");if(localStorage.getItem("${SIDEBAR_COLLAPSED_KEY}")==="1")document.documentElement.setAttribute("${SIDEBAR_COLLAPSED_ATTR}","")}catch(e){}})()`
