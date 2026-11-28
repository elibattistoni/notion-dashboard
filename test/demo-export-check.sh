#!/usr/bin/env bash
# Checks the demo export (out/, from `npm run build:demo`) before it can be published:
# - no Notion code: no API routes of the local app, no Notion SDK, no Notion API host, no token prefix;
# - every page under the GitHub Pages base path: each local script and stylesheet URL starts with it
#   and points to a file in the export.
# Run it after `npm run build:demo`. "Keychain" isn't checked: a made-up fixture task mentions it.
# A grep that can't finish (exit 2, e.g. an unreadable file) fails the check instead of passing it.
set -euo pipefail

OUT="${1:-out}"
BASE="/notion-dashboard"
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

for page in index.html project/index.html project/docs/index.html 404.html; do
  file="$OUT/$page"
  if [ ! -f "$file" ]; then
    echo "FAIL: $file missing" >&2
    fail=1
    continue
  fi
  # Local asset URLs: src="/…" or href="/…" ending in .js or .css (query string allowed).
  assets=$(search -oE '(src|href)="/[^"]*\.(js|css)(\?[^"]*)?"' "$file" | sed -E 's/^(src|href)="//; s/"$//; s/\?.*$//')
  if [ -z "$assets" ]; then
    echo "FAIL: $file loads no local scripts or stylesheets" >&2
    fail=1
    continue
  fi
  page_ok=1
  while IFS= read -r url; do
    case "$url" in
      "$BASE"/_next/*)
        if [ ! -f "$OUT/${url#"$BASE"/}" ]; then
          echo "FAIL: $file loads $url, which isn't in the export" >&2
          page_ok=0
        fi
        ;;
      *)
        echo "FAIL: $file loads $url, outside $BASE/_next/" >&2
        page_ok=0
        ;;
    esac
  done <<<"$assets"
  if [ "$page_ok" -eq 1 ]; then
    echo "ok: $page loads $(wc -l <<<"$assets" | tr -d ' ') assets from $BASE/_next/"
  else
    fail=1
  fi
done

exit "$fail"
