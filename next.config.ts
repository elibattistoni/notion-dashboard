import type { NextConfig } from "next"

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

const nextConfig: NextConfig = {
  // Local-only app: no "X-Powered-By" header.
  poweredByHeader: false,
  pageExtensions: demo ? ["demo.tsx", "demo.ts", "tsx", "ts"] : ["local.tsx", "local.ts", "tsx", "ts"],
  ...(demo ? { output: "export" as const } : {}),
}

export default nextConfig
