# notion-dashboard

A local dashboard on top of Notion (Work Hub): projects, tasks, comments and docs, with live updates while Claude Code and Codex sessions change the data.

- Stack: Next.js (App Router) + TypeScript + Tailwind CSS; route handlers are the local backend.
- Notion is the only database. The Notion token stays server-side and is read from the macOS Keychain (service `notion-dashboard`), never from `.env` files.
- The server listens on `127.0.0.1:4310` only, so it isn't reachable from the network.
- Every request that `proxy.ts` handles must be addressed to `127.0.0.1:4310` or `localhost:4310` (any other `Host` gets 403, against DNS rebinding) and gets a strict Content-Security-Policy and other security headers (`lib/security.ts`). That covers pages, data requests and static files. Next.js answers two kinds of request before `proxy.ts` runs:
  - Path-cleanup redirects (a trailing or double slash, e.g. `/prototype/`): they carry no page content and point to the same origin, where the check applies. `npm run test:smoke` checks this on the build.
  - In `next dev` only, the hot-reload websocket: Next.js blocks it for other origins itself.

Current release: **R0.0, design and proof of concept** (see [CHANGELOG.md](CHANGELOG.md)). The dashboard UI is a clickable prototype with made-up data under `/prototype`; R0.1 connects it to Notion.

## Screenshots

Prototype with made-up data (`/prototype`): dashboard, a project's task list, and a task window.

![Dashboard: tasks by status, with the "in progress" tasks open next to the chart; High priority and Due soon lists](docs/screenshots/dashboard-light.png)

![A project's task list, grouped by status, with subtasks drawn as a tree](docs/screenshots/project-list-light.png)

![Task window in dark mode, with the comments panel open](docs/screenshots/task-window-dark.png)

## Requirements

- Node 26 (see `.nvmrc`) and npm.
- Optional: `gitleaks` for the pre-commit secret scan (`brew install gitleaks`).

## Case study

**Problem.** My projects, tasks and docs live in Notion, and Claude Code and Codex sessions update them while they work: they move statuses, add comments, link PRs. Notion's own interface is built for everything, so following that work means many clicks, and nothing shows what an agent just changed.

**Who it's for.** Developers who run AI coding agents against a shared task tracker, and freelancers or small teams who keep Notion as their database but want a focused interface for their own workflow. The Notion data stays where it is; the dashboard is a view on top of it.

**Result so far (R0.0).** The API was tested before building (all 119 tasks load in 2 requests, about 0.7 s; comments and edit times have quirks the design now handles), the history from the previous tool became native Notion comments, and a clickable prototype was approved after 5 review rounds. Security came first: the Notion token stays in the macOS Keychain and on the server, the local server answers only its own address, pages carry a strict Content-Security-Policy, and every change runs through tests, secret scanning and code scanning in CI. R0.1 puts the prototype on live Notion data.

**As a service.** A custom dashboard or internal tool on top of a client's existing Notion workspace: the views their team actually uses, read-only or with safe edits, kept up to date while people and agents change the data, delivered with tests and a security review.

## Setup

1. `npm ci` and, once per clone, `npm run hooks`.
2. Create a Notion internal integration at https://www.notion.so/profile/integrations with **Read content** (R0.1 adds **Read comments**), and give it access to the Work Hub page alone.
3. Store its token in the macOS Keychain. The command asks for the token, so it never lands in the shell history:

   ```sh
   security add-generic-password -U -s notion-dashboard -a "$USER" -w
   ```

4. `npm run dev` and open http://127.0.0.1:4310. Without a token, the home page says how to store one; `/prototype` works without one.

## Commands

```sh
npm ci                # install
npm run hooks         # once per clone: turn on the pre-commit hook (.githooks/)
npm run dev           # dev server on http://127.0.0.1:4310
npm run build         # production build
npm start             # serve the build on http://127.0.0.1:4310

npm run format:check  # Prettier
npm run typecheck     # TypeScript
npm run lint          # ESLint
npm test              # Jest
npm run test:smoke    # after a build: Host check and security headers on the running app
```

CI runs the same checks on every pull request (the smoke check right after the build), plus a security workflow: TruffleHog and Semgrep on the PR's changes, and `npm audit` on the whole lockfile.

## Folders

- `app/`: the Next.js app.
- `spikes/`, `scripts/`: standalone Node scripts (R0.0 API test, one-time data migration), each with its own `package.json`. They are not part of the app's checks. The migration (`scripts/history-to-comments`) ran once on 27 Nov 2026; its `apply` command is disabled, so it can't run again.

## Known limitations (R0.0)

- The dashboard UI is a prototype with made-up data; only the home page reads Notion (the latest edited task).
- macOS only: the token is read from the macOS Keychain.
- Read-only: no editing, search or keyboard shortcuts yet.
- Content-Security-Policy: inline `style` attributes are still allowed, and Next.js's built-in 500 page loses its dark-mode styling (own error pages come in R0.1).
- No static export yet (`proxy.ts` and per-request rendering need a server), so no hosted demo.
