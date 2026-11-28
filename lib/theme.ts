// Theme constants shared by the root layout (Server Component) and ThemeToggle (Client Component).
// They live here, not in the "use client" module: a Server Component importing a value from a client
// module may get a client reference instead of the value, so only plain modules are safe to share.

export const THEME_STORAGE_KEY = "theme"

/**
 * Runs inline in <head> before the first paint. Keep it in sync with applyTheme() in ThemeToggle.
 * Reading storage has its own try: when storage is blocked, the OS setting still decides (System).
 */
export const THEME_SCRIPT = `(function(){var t=null;try{t=localStorage.getItem("${THEME_STORAGE_KEY}")}catch(e){}try{var d=t==="dark"||(t!=="light"&&matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.classList.toggle("dark",d)}catch(e){}})()`
