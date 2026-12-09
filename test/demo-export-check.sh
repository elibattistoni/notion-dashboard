#!/usr/bin/env bash
# Checks the demo export (out/, from `npm run build:demo`) before it can be published:
# - no Notion code: no API routes of the local app, no Notion SDK, no Notion API host, no token prefix;
# - every asset under /demo/, where GitHub Pages serves the demo (the Scorcio product page owns /):
#   each reference to _next/ in the pages and in the React Server Components data (.html and .txt, in
#   attributes and in inline scripts, any quoting) is /demo/_next/… and points to a file in the export;
#   each page loads at least one script; no link or asset uses the old /notion-dashboard/ prefix.
# Run it after `npm run build:demo`. "Keychain" isn't checked: a made-up fixture task mentions it.
# A grep that can't finish (exit 2, e.g. an unreadable file) fails the check instead of passing it.
set -euo pipefail

OUT="${1:-out}"
BASE="/demo" # the demo's basePath (next.config.ts); the export itself sits at the root of out/
fail=0

if [ ! -f "$OUT/index.html" ]; then
  echo "FAIL: $OUT/index.html not found. Run npm run build:demo first." >&2
  exit 1
fi

# Runs grep; prints its matches. Exit 0 (match) and 1 (no match) are results, anything else an error.
search() {
  local status=0
  grep "$@" || status=$?
  if [ "$status" -gt 1 ]; then
    echo "FAIL: grep $* could not finish (exit $status)" >&2
    exit 2
  fi
}

for pattern in "api/workspace" "api/tasks" "notionhq" "api.notion.com" "ntn_" "secret_"; do
  hits=$(search -rlF -- "$pattern" "$OUT")
  if [ -n "$hits" ]; then
    echo "FAIL: \"$pattern\" found in:" >&2
    echo "$hits" | sed 's/^/  /' >&2
    fail=1
  else
    echo "ok: no \"$pattern\""
  fi
done

# Each page must load its own JavaScript: without it the page stays on the loading placeholder.
# (Whether the files exist is checked below, for every reference in the export.)
for page in index.html project/index.html project/graph/index.html project/docs/index.html 404.html; do
  if [ ! -f "$OUT/$page" ]; then
    echo "FAIL: $OUT/$page missing" >&2
    fail=1
  elif [ -z "$(search -oE "<script[^>]* src=\"$BASE/_next/[^\"]+\.js" "$OUT/$page")" ]; then
    echo "FAIL: $OUT/$page loads no script from $BASE/_next/" >&2
    fail=1
  else
    echo "ok: $page loads its scripts"
  fi
done

# The demo used to live under /notion-dashboard/ (until #12): no link or asset may still use it.
old_prefix=$(search -rlF --include='*.html' --include='*.txt' -- "/notion-dashboard/" "$OUT")
if [ -n "$old_prefix" ]; then
  echo "FAIL: the old prefix /notion-dashboard/ is still used in:" >&2
  echo "$old_prefix" | sed 's/^/  /' >&2
  fail=1
else
  echo "ok: no /notion-dashboard/ prefix"
fi

# Every _next/ reference with the path characters in front of it (so ./_next/, /_next/ and
# /other/_next/ stay distinct), whatever surrounds it: "…", '…', JSON in inline scripts.
# A file that can't be read stops the check (exit 2), see search().
refs=$(search -rhoE --include='*.html' --include='*.txt' '[A-Za-z0-9._~/-]*_next/[A-Za-z0-9._~/%@+-]*' "$OUT")
if [ -z "$refs" ]; then
  echo "FAIL: no _next/ references found in $OUT" >&2
  fail=1
else
  bad=0
  while IFS= read -r url; do
    case "$url" in
      "$BASE"/_next/*)
        if [ ! -f "$OUT/${url#"$BASE"/}" ]; then
          echo "FAIL: $url is referenced but isn't in the export" >&2
          bad=1
        fi
        ;;
      *)
        echo "FAIL: $url is referenced outside $BASE/_next/" >&2
        bad=1
        ;;
    esac
  done < <(sort -u <<<"$refs")
  if [ "$bad" -eq 0 ]; then
    echo "ok: $(wc -l <<<"$refs" | tr -d ' ') _next/ references, $(sort -u <<<"$refs" | wc -l | tr -d ' ') files, all under $BASE/_next/ and in the export"
  else
    fail=1
  fi
fi

exit "$fail"
