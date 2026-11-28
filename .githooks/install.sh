#!/usr/bin/env sh
# Turns on the repo's pre-commit hook: points core.hooksPath at .githooks/.
# Run once per clone with `npm run hooks`. Note: the setting goes into the repo's git config,
# which all worktrees of this repo share.
# It never replaces a hook path that git already uses (from any scope: worktree, repo, global,
# system, or an included file); it explains instead.
set -eu

# The value git actually uses, across all scopes and included files.
effective=$(git config --get core.hooksPath || true)

if [ "$effective" = ".githooks" ]; then
  echo "hooks: already on (core.hooksPath = .githooks)"
  exit 0
fi
if [ -n "$effective" ]; then
  origin=$(git config --show-scope --show-origin --get core.hooksPath || true)
  echo "hooks: git already uses core.hooksPath \"$effective\" (from: $origin); not changed." >&2
  echo "hooks: to use this repo's hook instead, change that setting by hand." >&2
  exit 1
fi

git config --local core.hooksPath .githooks

# Check that git now really uses it.
effective=$(git config --get core.hooksPath || true)
if [ "$effective" != ".githooks" ]; then
  echo "hooks: core.hooksPath was set in the repo config, but git uses \"$effective\"." >&2
  exit 1
fi
echo "hooks: core.hooksPath = .githooks (shared by all worktrees of this repo)"
