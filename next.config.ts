import type { NextConfig } from "next"
import { PHASE_DEVELOPMENT_SERVER } from "next/constants"

/**
 * Two builds from one codebase, chosen by DATA_SOURCE:
 * - notion (default): the local app. Server on 127.0.0.1:4310, proxy.local.ts (Host check, CSP with a
 *   per-request nonce), API routes that read Notion with the token from the Keychain.
 * - demo: a static export to out/ with made-up data built in the browser, for the public demo.
 *
 * Files only one build may contain end in .local.ts(x) or .demo.ts(x). Next.js picks up route files
 * (page, layout, route, proxy) only with an extension listed in pageExtensions, so the demo build has
 * no proxy, no API routes and no Notion source, and the local build has no demo layout.
 */
const source = process.env.DATA_SOURCE ?? "notion"
if (source !== "notion" && source !== "demo") {
  throw new Error(`DATA_SOURCE must be "notion" or "demo", got "${source}".`)
}
const demo = source === "demo"

/**
 * The demo is a GitHub Pages project site, served under the account's Pages domain at
 * /notion-dashboard/ (https://develysverse.com/notion-dashboard/), so every URL starts with this
 * path (next/link and the router add it). Set in every demo build, also dev:demo, so what CI builds
 * is what Pages serves.
 */
export const DEMO_BASE_PATH = "/notion-dashboard"

export default function nextConfig(phase: string): NextConfig {
  return {
    // Local-only app: no "X-Powered-By" header.
    poweredByHeader: false,
    pageExtensions: demo ? ["demo.tsx", "demo.ts", "tsx", "ts"] : ["local.tsx", "local.ts", "tsx", "ts"],
    // trailingSlash: each page becomes <route>/index.html, which any static host serves for <route>/
    // (project/ also holds project/docs/, so a project.html next to it isn't enough everywhere).
    ...(demo ? { output: "export" as const, basePath: DEMO_BASE_PATH, trailingSlash: true } : {}),
    // Next.js allows one dev server per build folder (.next/dev/lock), so dev:demo gets its own and
    // runs next to `npm run dev`. Only for dev: with output "export", a custom distDir would just
    // rename the export folder; the build itself always uses .next/, so build:demo still replaces
    // the local build there.
    ...(demo && phase === PHASE_DEVELOPMENT_SERVER ? { distDir: ".next-demo" } : {}),
  }
}
