/** @jest-environment node */
import { createHash } from "node:crypto"
import { NextRequest } from "next/server"
import { renderToStaticMarkup } from "react-dom/server"
import { RootDocument } from "@/components/RootDocument"
import { buildCsp, createNonce, isAllowedHost, SIDEBAR_SCRIPT_HASH, THEME_SCRIPT_HASH } from "@/lib/security"
import { proxy } from "@/proxy.local"

const request = (host: string | null, path = "/") => {
  const headers = new Headers()
  if (host !== null) headers.set("host", host)
  return new NextRequest(`http://127.0.0.1:4310${path}`, { headers })
}

const directive = (csp: string, name: string) =>
  csp
    .split("; ")
    .find(d => d.startsWith(`${name} `))
    ?.slice(name.length + 1)

describe("isAllowedHost", () => {
  it.each(["127.0.0.1:4310", "localhost:4310", "LOCALHOST:4310"])("accepts %s", host => {
    expect(isAllowedHost(host)).toBe(true)
  })

  it.each([
    "evil.example:4310",
    "evil.example",
    "127.0.0.1",
    "localhost",
    "127.0.0.1:80",
    "127.0.0.1:43100",
    "localhost.:4310",
    "sub.localhost:4310",
    "[::1]:4310",
    "127.0.0.1:4310.evil.example",
    "",
  ])("rejects %j", host => {
    expect(isAllowedHost(host)).toBe(false)
  })

  it("rejects a missing Host", () => {
    expect(isAllowedHost(null)).toBe(false)
    expect(isAllowedHost(undefined)).toBe(false)
  })
})

describe("proxy", () => {
  it("answers a foreign Host with 403 and still sends the security headers", async () => {
    const res = proxy(request("evil.example:4310"))
    expect(res.status).toBe(403)
    expect(await res.text()).toBe("Host not allowed\n")
    expect(res.headers.get("content-security-policy")).toBe("default-src 'none'; frame-ancestors 'none'")
    expect(res.headers.get("x-content-type-options")).toBe("nosniff")
    expect(res.headers.get("referrer-policy")).toBe("no-referrer")
    expect(res.headers.get("cache-control")).toBe("no-store")
  })

  it("rejects static files and requests without a Host too", () => {
    expect(proxy(request("evil.example:4310", "/_next/static/chunks/app.js")).status).toBe(403)
    expect(proxy(request(null)).status).toBe(403)
  })

  it("lets an allowed Host through with the CSP and security headers", () => {
    const res = proxy(request("localhost:4310", "/prototype"))
    expect(res.status).toBe(200)
    expect(res.headers.get("x-middleware-next")).toBe("1")
    const csp = res.headers.get("content-security-policy") ?? ""
    expect(directive(csp, "frame-ancestors")).toBe("'none'")
    expect(directive(csp, "script-src")).toMatch(/'nonce-[A-Za-z0-9+/]{22}=='/)
    expect(res.headers.get("x-content-type-options")).toBe("nosniff")
    expect(res.headers.get("referrer-policy")).toBe("no-referrer")
    expect(res.headers.get("x-frame-options")).toBe("DENY")
  })

  it("passes the same CSP to the render (Next.js reads the nonce from the request header)", () => {
    const res = proxy(request("127.0.0.1:4310"))
    expect(res.headers.get("x-middleware-request-content-security-policy")).toBe(
      res.headers.get("content-security-policy"),
    )
  })

  it("uses a new nonce for every request", () => {
    const nonce = () =>
      proxy(request("127.0.0.1:4310"))
        .headers.get("content-security-policy")
        ?.match(/'nonce-([^']+)'/)?.[1]
    expect(nonce()).not.toBe(nonce())
  })
})

describe("buildCsp", () => {
  const nonce = createNonce()

  it("production: no unsafe-inline or unsafe-eval for scripts, nonce-only styles", () => {
    const csp = buildCsp(nonce, false)
    expect(directive(csp, "script-src")).toBe(
      `'self' 'nonce-${nonce}' 'strict-dynamic' ${THEME_SCRIPT_HASH} ${SIDEBAR_SCRIPT_HASH}`,
    )
    expect(directive(csp, "style-src")).toBe(`'self' 'nonce-${nonce}'`)
    expect(directive(csp, "connect-src")).toBe("'self'")
    expect(directive(csp, "object-src")).toBe("'none'")
    expect(directive(csp, "base-uri")).toBe("'none'")
    expect(directive(csp, "frame-ancestors")).toBe("'none'")
    expect(csp).not.toMatch(/upgrade-insecure-requests/) // plain http on 127.0.0.1 would break
    // No inline anything: style attributes fall back to style-src, where the nonce doesn't cover them.
    expect(csp).not.toContain("'unsafe-inline'")
    expect(directive(csp, "style-src-attr")).toBeUndefined()
  })

  it("development: allows what next dev needs (eval, inline styles, HMR websocket)", () => {
    const csp = buildCsp(nonce, true)
    expect(directive(csp, "script-src")).toContain("'unsafe-eval'")
    expect(directive(csp, "style-src")).toBe("'self' 'unsafe-inline'")
    expect(directive(csp, "connect-src")).toBe("'self' ws://127.0.0.1:4310 ws://localhost:4310")
  })
})

describe("inline script hashes", () => {
  it("match the inline scripts exactly as both root layouts render them (theme, then sidebar width)", () => {
    const html = renderToStaticMarkup(RootDocument({ children: null }))
    const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1])
    const hashes = inline.map(script => `'sha256-${createHash("sha256").update(script).digest("base64")}'`)
    expect(hashes).toEqual([THEME_SCRIPT_HASH, SIDEBAR_SCRIPT_HASH])
  })
})
