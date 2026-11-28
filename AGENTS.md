# notion-dashboard: project instructions for coding agents

This is the single instruction file for every coding agent (Codex reads it directly,
Claude Code reads it through `CLAUDE.md`). Keep agent-specific files as thin pointers.

## What this project is

Elisa's own interface on top of Notion (Work Hub): projects, tasks, comments and docs,
updated live while Claude Code and Codex sessions change the data. Also a portfolio project.
Plan, decisions and releases: the "Project brief" in the Notion Documents database
(project "Notion Dashboard").

## Tech stack

- Next.js 16 (App Router), React 19, TypeScript 6, Tailwind 4. Server Components and route
  handlers are the local backend.
- Notion is the only database (at most a local cache). SDK `@notionhq/client`, API version
  pinned in `lib/notion/client.ts`.
- Tests: Jest + Testing Library.

## Commands

`npm ci` · `npm run hooks` (once per clone) · `npm run dev` (http://127.0.0.1:4310) · `npm run format:check` · `npm run typecheck` ·
`npm run lint` · `npm test` · `npm run build` · `npm run test:smoke` (after a build) · `npm run dev:demo` (made-up data, http://127.0.0.1:4311/notion-dashboard/) · `npm run build:demo` (static export in `out/`). CI runs the checks on every PR.

## Notion rules

- The token comes only from the macOS Keychain (service `notion-dashboard`) through
  `lib/notion/token.ts`. Never read it from `.env`; never log it, print it, write it to a file
  or send it to the browser. Code that talks to Notion imports `server-only`.
- The server listens on `127.0.0.1` only. Don't change the host.
- Last edited is rounded down to the minute: poll "changed since" from the last full minute and
  skip rows already seen. A conflict check compares values, not only the timestamp.
- Never send a write that changes nothing: it still updates Last edited.
- Comments don't update a page's Last edited: poll an open task's comments separately.
  Write comments at page level only.
- Stay well under the rate limits (about 3 requests/s): one query instead of many fetches,
  reuse IDs, no tight polling loops.
- Every status change: fill Start/Completed with date and time, and add a comment
  `Status: old → new · date, time`.
- Two builds (`DATA_SOURCE`, see `next.config.ts`). Files only one build may contain end in `.local.ts(x)` or `.demo.ts(x)`; the demo build must never import `lib/notion/` or `lib/data/notion-source.ts`.

## Working conventions

- One branch per change, each in its own worktree. Conventional commits with a scope
  (e.g. `feat(notion):`, `ci(repo):`).
- Never merge a PR without Elisa's explicit go: she merges, or asks the agent to.
- No AI co-author trailers in commits, no AI-attribution line in PR descriptions.
- Never trigger an AI review (e.g. `@codex review`); suggest it to Elisa.
- `spikes/` and `scripts/` are standalone Node packages (own `package.json`, Node >= 22.18),
  not part of the app's checks.

## Security

- The repo is private, but treat it as if it could become public: no secrets or real Notion
  content (task text, comments) in commits, fixtures or tests. Use made-up data.
- The pre-commit hook (`.githooks/pre-commit`, switched on once per clone by `npm run hooks`) runs gitleaks, ESLint
  and Prettier on the staged files. Never bypass it with `--no-verify`; fix the finding.
- Workflows: minimal permissions per job, every action pinned to a full commit SHA with a
  version comment, never `${{ github.event.* }}` inside `run:`.
- A new dependency needs a reason: pin the exact version, prefer releases at least 7 days old,
  install with `--ignore-scripts`, check `npm audit`.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
