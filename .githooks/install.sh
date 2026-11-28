#!/usr/bin/env sh
# Turns on the repo's pre-commit hook: points core.hooksPath at .githooks/.
# Run once per clone with `npm run hooks`. Note: the setting goes into the repo's git config,
# which all worktrees of this repo share.
# It never overwrites a different hook path (local or global); it explains instead.
set -eu

local_path=$(git config --local --get core.hooksPath || true)
global_path=$(git config --global --get core.hooksPath || true)

if [ -n "$local_path" ] && [ "$local_path" != ".githooks" ]; then
  echo "hooks: core.hooksPath is already \"$local_path\" in this repo; not changed." >&2
  echo "hooks: to use this repo's hook instead: git config --local core.hooksPath .githooks" >&2
  exit 1
fi
if [ -z "$local_path" ] && [ -n "$global_path" ]; then
  echo "hooks: a global core.hooksPath is set (\"$global_path\"); a repo setting would turn it off here." >&2
  echo "hooks: not changed. To use this repo's hook anyway: git config --local core.hooksPath .githooks" >&2
  exit 1
fi
git config --local core.hooksPath .githooks
echo "hooks: core.hooksPath = .githooks (shared by all worktrees of this repo)"
