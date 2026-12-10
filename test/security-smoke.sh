#!/usr/bin/env bash
# Checks the request boundary on the built app (run `npm run build` first): Host check and security
# headers as a browser would see them. Starts `next start` on 127.0.0.1:4310 and stops it at the end.
# Requests only pages, static files and the health route (which never reads Notion), so it needs no
# Notion token and never reads Notion (the pages load their data in the browser, which curl doesn't
# run). The other API routes are requested only with a foreign Host, which never reaches them.
set -euo pipefail

BASE="http://127.0.0.1:4310"
FOREIGN="Host: evil.example:4310"
TMP="$(mktemp -d)"
failures=0

trap 'rm -rf "$TMP"' EXIT

# Test only the server started here: another one on the port (an older build, another worktree)
# would answer instead and could pass.
if curl -s -o /dev/null "$BASE/"; then
  echo "FAIL something already listens on $BASE: stop that server first."
  exit 1
fi

npx next start --hostname 127.0.0.1 --port 4310 >"$TMP/server.log" 2>&1 &
SERVER_PID=$!
trap 'kill "$SERVER_PID" 2>/dev/null || true; rm -rf "$TMP"' EXIT

server_alive() { kill -0 "$SERVER_PID" 2>/dev/null; }
stop_with_log() { # <message>
  echo "FAIL $1. Server log:"
  cat "$TMP/server.log"
  exit 1
}

ready=false
for _ in $(seq 1 60); do
  server_alive || stop_with_log "the server exited during startup (did \`npm run build\` run?)"
  if curl -s -o /dev/null "$BASE/"; then
    ready=true
    break
  fi
  sleep 0.5
done
[ "$ready" = true ] || stop_with_log "the server didn't answer on $BASE within 30 s"
server_alive || stop_with_log "the server exited right after startup"

pass() { echo "ok   $1"; }
fail() {
  echo "FAIL $1"
  failures=$((failures + 1))
}
expect_status() { # <name> <expected> <curl args...>
  local name=$1 expected=$2 status
  shift 2
  status=$(curl -s -o /dev/null -w "%{http_code}" "$@")
  if [ "$status" = "$expected" ]; then pass "$name ($status)"; else fail "$name: expected $expected, got $status"; fi
}
check() { # <name> <command...>: passes when the command succeeds
  local name=$1
  shift
  if "$@"; then pass "$name"; else fail "$name"; fi
}
header() { # <name> <headers file>; empty when the header is missing (no exit under pipefail)
  { grep -i "^$1:" "$2" || true; } | head -1 | cut -d: -f2- | sed 's/^ *//' | tr -d '\r'
}
contains() { grep -qF -- "$2" <<<"$1"; } # <text> <fixed string>
lacks() { ! contains "$1" "$2"; }
script_tags() { grep -o '<script[^>]*>' "$1" || true; } # <html file>
# Inline styles the production CSP blocks: style attributes on any tag, and <style> tags without the
# response's nonce. Prints them, one per line; empty output means none. Reads tags the way HTML allows
# them, not only the way React writes them: across lines, any letter case, spaces around "=", values in
# double, single or no quotes, a ">" inside a quoted value. A missing or empty file is reported too.
TAG_RE="<[a-zA-Z]([^>\"']|\"[^\"]*\"|'[^']*')*>"
NONCE_ATTR_RE="[[:space:]]nonce[[:space:]]*=[[:space:]]*(\"[^\"]*\"|'[^']*'|[^[:space:]>\"']+)"
blocked_styles() { # <html file> <nonce>
  local file=$1 nonce=$2 tag value
  if [ ! -s "$file" ]; then
    echo "no HTML in $file"
    return
  fi
  while IFS= read -r tag; do
    if grep -qiE '[[:space:]]style[[:space:]]*=' <<<"$tag"; then
      echo "${tag:0:120}"
    elif grep -qiE '^<style([[:space:]/>])' <<<"$tag"; then
      value=$({ grep -oiE "$NONCE_ATTR_RE" <<<"$tag" || true; } | head -1 | sed -E "s/^[^=]*=[[:space:]]*//; s/^[\"']//; s/[\"']\$//")
      if [ -z "$nonce" ] || [ "$value" != "$nonce" ]; then echo "${tag:0:120}"; fi
    fi
  done < <(tr '\n\r\t' '   ' <"$file" | { grep -oE "$TAG_RE" || true; })
}

# Own Host: page with all headers, and every script but the two head scripts (theme, sidebar width)
# carries this response's nonce. Those two are allowed by their hashes (lib/security.ts).
status=$(curl -s -D "$TMP/own.h" -o "$TMP/own.html" -w "%{http_code}" "$BASE/")
check "own Host, page: status 200 (got $status)" test "$status" = 200
csp=$(header content-security-policy "$TMP/own.h")
nonce=$(sed -n "s/.*'nonce-\([^']*\)'.*/\1/p" <<<"$csp")
check "CSP has a nonce" test -n "$nonce"
check "CSP has frame-ancestors 'none'" contains "$csp" "frame-ancestors 'none'"
check "production CSP has no 'unsafe-eval'" lacks "$csp" "'unsafe-eval'"
check "production CSP has no 'unsafe-inline'" lacks "$csp" "'unsafe-inline'"
check "X-Content-Type-Options: nosniff" test "$(header x-content-type-options "$TMP/own.h")" = "nosniff"
check "Referrer-Policy: no-referrer" test "$(header referrer-policy "$TMP/own.h")" = "no-referrer"
scripts=$(script_tags "$TMP/own.html" | wc -l | tr -d ' ')
# " nonce=": the whole attribute name, so data-nonce="…" doesn't count (React writes one space between attributes).
with_nonce=$(script_tags "$TMP/own.html" | grep -cF " nonce=\"$nonce\"" || true)
check "$with_nonce of $scripts scripts carry the nonce (the other two are the head scripts, allowed by hash)" \
  test "$scripts" -gt 2 -a -n "$nonce" -a "$with_nonce" = "$((scripts - 2))"
# The count alone would pass if a head script gained the nonce while another script lost it: every
# script without this response's nonce must be inline, and its exact text must hash to a source in
# script-src. Prints the scripts that fail; empty output means none.
unhashed_scripts() { # <html file> <nonce> <csp>
  HTML_FILE=$1 NONCE=$2 CSP=$3 node -e '
    const { createHash } = require("node:crypto")
    const html = require("node:fs").readFileSync(process.env.HTML_FILE, "utf8")
    const scriptSrc = (process.env.CSP.split("; ").find(d => d.startsWith("script-src ")) ?? "").split(" ")
    for (const [, attrs, body] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
      if (attrs.includes(` nonce="${process.env.NONCE}"`)) continue // whole name: not data-nonce
      const hash = `'\''sha256-${createHash("sha256").update(body).digest("base64")}'\''`
      if (/\ssrc\s*=/i.test(attrs) || !scriptSrc.includes(hash)) console.log(`<script${attrs}>${body.slice(0, 80)}`)
    }'
}
unhashed=$(unhashed_scripts "$TMP/own.html" "$nonce" "$csp")
if [ -z "$unhashed" ]; then
  pass "every script without the nonce is inline and allowed by its hash in script-src"
else
  fail "scripts without the nonce that no hash in script-src allows: $(head -c 200 <<<"$unhashed")"
fi

status=$(curl -s -D "$TMP/404.h" -o "$TMP/404.html" -w "%{http_code}" "$BASE/no-such-page")
check "own Host, missing page: status 404 (got $status)" test "$status" = 404
check "404 page has a CSP" test -n "$(header content-security-policy "$TMP/404.h")"

# Next.js builds its own static 500 page, with inline styles the CSP blocks. /500 must stay the app's 404.
status=$(curl -s -o "$TMP/500.html" -w "%{http_code}" "$BASE/500")
check "/500 is the app's 404 page, not Next.js's static 500 page (status $status)" \
  test "$status" = 404 -a "$(grep -c "Page not found" "$TMP/500.html" || true)" -gt 0

# No inline styles the CSP would block, on every page (each response has its own nonce).
for path in / /project /project/graph /project/docs /no-such-page /500; do
  curl -s -D "$TMP/page.h" -o "$TMP/page.html" "$BASE$path"
  page_nonce=$(header content-security-policy "$TMP/page.h" | sed -n "s/.*'nonce-\([^']*\)'.*/\1/p")
  blocked=$(blocked_styles "$TMP/page.html" "$page_nonce")
  if [ -n "$page_nonce" ] && [ -z "$blocked" ]; then
    pass "$path: no style attributes, every <style> carries the nonce"
  else
    fail "$path: nonce '$page_nonce', inline styles the CSP blocks: $(head -c 200 <<<"$blocked")"
  fi
done

# Foreign Host: 403 on pages, RSC requests and static files.
chunk=$({ grep -o '/_next/static/[^"]*\.js' "$TMP/own.html" || true; } | head -1)
check "page links a static chunk" test -n "$chunk"
expect_status "own Host, static chunk" 200 "$BASE$chunk"
expect_status "foreign Host, page" 403 -H "$FOREIGN" "$BASE/"
expect_status "foreign Host, RSC request" 403 -H "$FOREIGN" -H "RSC: 1" "$BASE/project"
expect_status "foreign Host, static chunk" 403 -H "$FOREIGN" "$BASE$chunk"
expect_status "foreign Host, POST" 403 -X POST -H "$FOREIGN" "$BASE/"
# The API routes read Notion: the Host check runs before them, so they never start for a foreign Host.
expect_status "foreign Host, workspace API" 403 -H "$FOREIGN" "$BASE/api/workspace"
expect_status "foreign Host, task content API" 403 -H "$FOREIGN" "$BASE/api/tasks/00000000000040008000000000000001/content"
expect_status "foreign Host, task comments API" 403 -H "$FOREIGN" "$BASE/api/tasks/00000000000040008000000000000001/comments"
expect_status "foreign Host, task time log API" 403 -H "$FOREIGN" "$BASE/api/tasks/00000000000040008000000000000001/time-log"
expect_status "foreign Host, doc content API" 403 -H "$FOREIGN" "$BASE/api/docs/00000000000040008000000000000001/content"
expect_status "own Host, health API" 200 "$BASE/api/health"
curl -s -D "$TMP/health.h" -o /dev/null "$BASE/api/health"
check "health API has a CSP" test -n "$(header content-security-policy "$TMP/health.h")"
check "health API is never cached" test "$(header cache-control "$TMP/health.h")" = "no-store"
expect_status "foreign Host, health API" 403 -H "$FOREIGN" "$BASE/api/health"

# Known exception: Next.js's path-cleanup redirects (trailing or double slash) answer before proxy.ts.
# They must carry no page content, and point back to the same origin, where the check applies.
for path in /project/ //project; do
  curl -s -D "$TMP/redirect.h" -o "$TMP/redirect.body" -H "$FOREIGN" "$BASE$path"
  status=$(head -1 "$TMP/redirect.h" | cut -d' ' -f2)
  location=$(header location "$TMP/redirect.h")
  if [ "$status" = "308" ] && [ "$location" = "/project" ] && ! grep -q "<" "$TMP/redirect.body"; then
    pass "foreign Host, $path: 308 to /project with no page content"
  else
    fail "foreign Host, $path: status $status, location '$location', body $(wc -c <"$TMP/redirect.body") bytes"
  fi
done

server_alive || fail "the server started here is still running (otherwise another one answered)"

if [ "$failures" -gt 0 ]; then
  echo "$failures check(s) failed. Server log:"
  cat "$TMP/server.log"
  exit 1
fi
echo "All security smoke checks passed."
