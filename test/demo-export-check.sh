#!/usr/bin/env bash
# Checks the demo export (out/, from `npm run build:demo`) before it can be published:
# - no Notion code: no API routes of the local app, no Notion SDK, no Notion API host, no token prefix;
# - every page under the GitHub Pages base path, so links and assets resolve there.
# Run it after `npm run build:demo`. "Keychain" isn't checked: a made-up fixture task mentions it.
set -euo pipefail

OUT="${1:-out}"
BASE="/notion-dashboard"
fail=0

if [ ! -f "$OUT/index.html" ]; then
  echo "FAIL: $OUT/index.html not found. Run npm run build:demo first." >&2
  exit 1
fi

for pattern in "api/workspace" "api/tasks" "notionhq" "api.notion.com" "ntn_" "secret_"; do
  hits=$(grep -rlF -- "$pattern" "$OUT" || true)
  if [ -n "$hits" ]; then
    echo "FAIL: \"$pattern\" found in:" >&2
    echo "$hits" | sed 's/^/  /' >&2
    fail=1
  else
    echo "ok: no \"$pattern\""
  fi
done

for page in index.html project/index.html project/docs/index.html 404.html; do
  if [ ! -f "$OUT/$page" ]; then
    echo "FAIL: $OUT/$page missing" >&2
    fail=1
  elif ! grep -qF "\"$BASE/_next/" "$OUT/$page"; then
    echo "FAIL: $OUT/$page doesn't load its scripts from $BASE/_next/" >&2
    fail=1
  else
    echo "ok: $page under $BASE"
  fi
done

exit "$fail"
