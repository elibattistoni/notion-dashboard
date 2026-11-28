# notion-dashboard

A local dashboard on top of Notion (Work Hub): projects, tasks, comments and docs, with live updates while Claude Code and Codex sessions change the data.

- Stack: Next.js (App Router) + TypeScript + Tailwind CSS; route handlers are the local backend.
- Notion is the only database. The Notion token stays server-side and is read from the macOS Keychain (service `notion-dashboard`), never from `.env` files.
- The server listens on `127.0.0.1:4310` only, so it isn't reachable from the network.
- Every request that `proxy.ts` handles must be addressed to `127.0.0.1:4310` or `localhost:4310` (any other `Host` gets 403, against DNS rebinding) and gets a strict Content-Security-Policy and other security headers (`lib/security.ts`). That covers pages, data requests and static files. Next.js answers two kinds of request before `proxy.ts` runs:
  - Path-cleanup redirects (a trailing or double slash, e.g. `/prototype/`): they carry no page content and point to the same origin, where the check applies. `npm run test:smoke` checks this on the build.
  - In `next dev` only, the hot-reload websocket: Next.js blocks it for other origins itself.

Work in progress (R0.0).

## Requirements

- Node 26 (see `.nvmrc`) and npm.
- Optional: `gitleaks` for the pre-commit secret scan (`brew install gitleaks`).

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
- `spikes/`, `scripts/`: standalone Node scripts (R0.0 API test, one-time data migration), each with its own `package.json`. They are not part of the app's checks.
