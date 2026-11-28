import { NextResponse, type NextRequest } from "next/server"
import { buildCsp, createNonce, isAllowedHost, REJECTED_CSP, STATIC_SECURITY_HEADERS } from "@/lib/security"

/**
 * Runs before every request Next.js routes to the app (no matcher on purpose: static files and RSC
 * requests are covered too). Exception: Next.js's own path-cleanup redirects (trailing or double
 * slash) answer before this runs; they carry no page content and point to the same origin, where
 * this check applies. test/security-smoke.sh checks that on the build.
 * 1. Rejects a foreign Host header: listening on 127.0.0.1 alone doesn't stop DNS rebinding.
 * 2. Sets the Content-Security-Policy with a per-request nonce, plus the other security headers.
 */
export function proxy(request: NextRequest) {
  if (!isAllowedHost(request.headers.get("host"))) {
    return new NextResponse("Host not allowed\n", {
      status: 403,
      headers: {
        ...STATIC_SECURITY_HEADERS,
        "Content-Security-Policy": REJECTED_CSP,
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
      },
    })
  }

  const csp = buildCsp(createNonce(), process.env.NODE_ENV === "development")

  // Next.js takes the nonce from the request's CSP header while rendering.
  const requestHeaders = new Headers(request.headers)
  requestHeaders.set("Content-Security-Policy", csp)

  const response = NextResponse.next({ request: { headers: requestHeaders } })
  response.headers.set("Content-Security-Policy", csp)
  for (const [name, value] of Object.entries(STATIC_SECURITY_HEADERS)) response.headers.set(name, value)
  return response
}
