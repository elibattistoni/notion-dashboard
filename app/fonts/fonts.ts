import localFont from "next/font/local"

// The Scorcio fonts, self-hosted: the CSP allows fonts from this origin only (font-src 'self'), so
// nothing is fetched from Google at run time or at build time. Latin subset as served by Google Fonts;
// each family's licence (SIL OFL 1.1) is next to its files. Each font sets a CSS variable on <html>;
// globals.css maps them to Tailwind's font-sans, font-display and font-mono.

/** Geist: all body text. Variable font, weights 400 to 600. */
export const geist = localFont({
  src: "./Geist-variable.woff2",
  weight: "400 600",
  variable: "--font-geist",
  display: "swap",
})

/** Big Shoulders 800, always uppercase: the wordmark, page and task titles, the number in the chart. */
export const bigShoulders = localFont({
  src: "./BigShoulders-800.woff2",
  weight: "800",
  variable: "--font-big-shoulders",
  display: "swap",
})

/** DM Mono: small uppercase labels, and code. */
export const dmMono = localFont({
  src: [
    { path: "./DMMono-400.woff2", weight: "400" },
    { path: "./DMMono-500.woff2", weight: "500" },
  ],
  variable: "--font-dm-mono",
  display: "swap",
})

/** The classes that define the three CSS variables, for the <html> element. */
export const FONT_VARIABLES = `${geist.variable} ${bigShoulders.variable} ${dmMono.variable}`
