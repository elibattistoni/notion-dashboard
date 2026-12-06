import localFont from "next/font/local"

// Sora 600 for titles (the wordmark, page and card titles, the number in the chart); body text keeps
// the system font. Self-hosted: the CSP allows fonts from this origin only (font-src 'self'), so
// nothing is fetched from Google at run time or at build time. Latin subset, copied as a file from the
// Fontsource package @fontsource/sora 5.3.0 (not a dependency); its licence (SIL OFL 1.1) is next to it.
// The font sets a CSS variable on <html>; globals.css maps it to Tailwind's font-display.
export const sora = localFont({
  src: "./Sora-600.woff2",
  weight: "600",
  variable: "--font-sora",
  display: "swap",
})
