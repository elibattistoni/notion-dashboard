# notion-dashboard

A local dashboard on top of Notion (Work Hub): projects, tasks, comments and docs, with live updates while Claude Code and Codex sessions change the data.

- Stack: Next.js (App Router) + TypeScript + Tailwind CSS; route handlers are the local backend.
- Notion is the only database. The Notion token stays server-side and is read from the macOS Keychain (service `notion-dashboard`), never from `.env` files.
- The server listens on `127.0.0.1:4310` only, so it isn't reachable from the network.
- Every request that `proxy.local.ts` handles must be addressed to `127.0.0.1:4310` or `localhost:4310` (any other `Host` gets 403, against DNS rebinding) and gets a strict Content-Security-Policy and other security headers (`lib/security.ts`). That covers pages, data requests and static files. Next.js answers two kinds of request before the proxy runs:
  - Path-cleanup redirects (a trailing or double slash, e.g. `/project/`): they carry no page content and point to the same origin, where the check applies. `npm run test:smoke` checks this on the build.
  - In `next dev` only, the hot-reload websocket: Next.js blocks it for other origins itself.

Current release: **R0.0, design and proof of concept** (see [CHANGELOG.md](CHANGELOG.md)). On `main`, R0.1 is in progress: the approved prototype's screens now read Notion through a data layer, and the same app also builds as a static demo with made-up data.

## Two builds

One codebase, two builds, chosen by `DATA_SOURCE` (see `next.config.ts`):

|          | Local app (`notion`, default)                                           | Demo (`demo`)                                                         |
| -------- | ----------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Commands | `npm run dev`, `npm run build`, `npm start`                             | `npm run dev:demo`, `npm run build:demo` (static files in `out/`)     |
| Data     | Notion, read on the server through `app/api/` (token from the Keychain) | Made-up data built in the browser after load (`lib/data/fixtures.ts`) |
| Server   | `127.0.0.1:4310`, Host check and CSP with a nonce (`proxy.local.ts`)    | None: plain HTML, CSS and JS                                          |

The views read only through the data layer (`lib/data/source.ts`), so they don't know which source they run on. Files that belong to one build end in `.local.ts(x)` or `.demo.ts(x)`; Next.js picks up a route file only with an extension listed for that build, so the demo build contains no proxy, no API routes and no Notion code. URLs work without a server: `/`, `/project?id=…`, `/project/docs?id=…`, and `?task=…` on any page opens the task window (the demo serves them under `/demo/`).

## Product page and deploy

The public site is **Scorcio**: a product page at `/` (`site/`) and the demo at `/demo/`, on GitHub Pages at `scorcio.develysverse.com` (the custom domain and its DNS record are set by hand in the repo's Pages settings and the DNS provider). "Notion" stays out of the product and domain name, as Notion's brand rules ask; "works with Notion" wording is fine.

- **Page** (`site/`): plain HTML and CSS, no JavaScript and no build tool. Design D3 "Departures" from the design canvas (graphite black, signal yellow `#FFD21F`). Fonts are self-hosted in `site/fonts/` (Big Shoulders 800, Geist 400/500, DM Mono 400/500, latin, woff2, copied from the Fontsource npm packages 5.3.0 as files, not dependencies), each with its SIL OFL 1.1 licence next to it. A Content-Security-Policy `<meta>` tag (GitHub Pages sends no headers) allows only this site's styles, fonts and images. `site/404.html` is what Pages serves for any missing path, the demo's included.
- **Demo**: the same demo build with `basePath: "/demo"` (`next.config.ts`), so `npm run dev:demo` serves it at http://127.0.0.1:4311/demo/. `next/link` and the router add the prefix themselves; URLs built by hand use `BASE_PATH` (`lib/routes.ts`), as the demo's "Copy link" does. The sidebar links back to the product page with a plain `<a href="/">`; it works only where the page and the demo are served together (on Pages, or the `build:pages` preview below), so in `dev:demo` it ends on a 404.
- **`npm run build:pages`**: `build:demo`, then `test:demo` (no Notion code, every `_next/` path under `/demo/` and in the export), then `site/build.mjs`, which copies the page's files (an allowlist) and `out/` into `dist-pages/` (page at `/`, demo at `/demo/`) and checks the folder: only plain files of known types (no symbolic links: the Pages upload follows them), no Notion code or source maps anywhere; on the page no `<script>`, no inline styles, exactly the expected policy before anything loads, every link and asset present, links out only to develysverse.com and the contact address; every demo path under `/demo/` and present. It also checks that the page's figures and claims (about 20 s, 3 requests per check, 0.7 s for 119 tasks in 2 requests, the Host check, the CI scanners) still match this README, and the Next.js and React major versions match `package.json`: when one changes, update `site/index.html` and the lists at the top of `site/build.mjs` together.
- **Deploy** (`.github/workflows/pages.yml`): on a published release (only while it is the latest release) or by hand (workflow_dispatch). It runs the tests and `build:pages`, then publishes `dist-pages/`. The Pages environment accepts only `main` and `v*` tags.
- To look at the result locally: `npm run build:pages`, then serve `dist-pages/` with any static server bound to 127.0.0.1 (e.g. `python3 -m http.server 4312 --bind 127.0.0.1 --directory dist-pages`).

## Screenshots

The approved R0.0 prototype, with made-up data: dashboard, a project's task list, and a task window.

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
2. Create a Notion internal integration at https://www.notion.so/profile/integrations with **Read content** and **Read comments**, and give it access to the Work Hub page alone.
3. Store its token in the macOS Keychain. The command asks for the token, so it never lands in the shell history:

   ```sh
   security add-generic-password -U -s notion-dashboard -a "$USER" -w
   ```

4. `npm run dev` and open http://127.0.0.1:4310. Without a token, the dashboard says how to store one; `npm run dev:demo` (http://127.0.0.1:4311/demo/) runs on made-up data without one.

## Commands

```sh
npm ci                # install
npm run hooks         # once per clone: turn on the pre-commit hook (.githooks/)
npm run dev           # dev server on http://127.0.0.1:4310
npm run build         # production build
npm start             # serve the build on http://127.0.0.1:4310
npm run dev:demo      # demo (made-up data) on http://127.0.0.1:4311/demo/
npm run build:demo    # static demo export in out/ (overwrites .next/, so run it after test:smoke)
npm run build:pages   # product page + demo in dist-pages/, checked (runs build:demo and test:demo)

npm run format:check  # Prettier
npm run typecheck     # TypeScript
npm run lint          # ESLint
npm test              # Jest
npm run test:smoke    # after a build: Host check and security headers on the running app
```

CI runs the same checks on every pull request (the smoke check right after the build, then `build:pages`), plus a security workflow: TruffleHog and Semgrep on the PR's changes, and `npm audit` on the whole lockfile.

## Folders

- `site/`: the Scorcio product page (static HTML and CSS, fonts) and `build.mjs`, which puts it together with the demo for GitHub Pages.
- `app/`: routes. `(dashboard)/` holds the pages shared by both builds; `api/` (local build only) reads Notion.
- `components/dashboard/`: the views; `components/sources/`: which data source a build uses.
- `lib/data/`: the data model, the data-source interface, the demo source and the pure task logic; `lib/notion/`: server-only Notion reads.
- `spikes/`, `scripts/`: standalone Node scripts (R0.0 API test, one-time data migration), each with its own `package.json`. They are not part of the app's checks. The migration (`scripts/history-to-comments`) ran once on 27 Nov 2026; its `apply` command is disabled, so it can't run again.

## Reading a task's page

The task window loads the page body and comments on its own (`lib/notion/content.ts`): 3 requests for a typical task (page check, blocks, comments), plus one per block with nested content (list sub-items, toggles, table rows). Nested blocks are read at most 3 levels deep and with at most 12 extra requests per load, started at most about 3 per second (`paceBlockRead`), within 8 s in all, and no more once the window closes (the route passes the request's abort signal on; `lib/notion/read-signal.ts` also stops a read in flight and the SDK's retry). Past either limit, after a nested read that fails, or past 5 pages of top-level blocks, the window says the page is incomplete and points to Notion; what was read still shows. Images, files, embeds, sub-pages and columns aren't drawn: a line says what's missing. Links keep only `http(s)` and `mailto` URLs; Notion's relative page links become `app.notion.com` URLs.

## Live updates

Changes made in Notion or by an agent show up in an open window within about 20 s, without a reload.

- **Browser** (`lib/data/polling.ts`, used by `DataProvider`): checks `/api/workspace` every 20 s while the window is visible, and at once when it gets focus or the tab comes back (unless the last check started less than 5 s ago). Nothing runs in a hidden tab. A check that brings nothing new keeps the same data object, so the views don't redraw. "Updated …" in the top bar is the time of the last successful check.
- **Errors**: a failed check keeps the data on screen, turns the indicator amber with the reason and the time of the data on screen ("Couldn't update: … · Data from 18:06"), and doubles the wait (40 s, 80 s, then every 2 min) until a check works again. Screen readers hear only the failure and the recovery ("Updated again"), not the minutes passing. A failed first load shows the error with Try again, and keeps retrying by itself.
- **Server** (`lib/notion/live-workspace.ts`): keeps the last workspace it read in memory. Each check sends one query per data source for the rows edited since two minutes before the previous check started (Last edited is rounded down to the minute, and this machine's clock can differ from Notion's by up to about a minute), and merges them in by ID. Every 5 minutes a check reads everything instead: "changed since" can't see a page moved to the trash, nor a change Notion didn't stamp on the row. Checks less than 5 s apart get the last answer (or the same error) without asking Notion, and a check that is running is shared, so more tabs don't mean more requests. Elapsed times use a monotonic clock, so changing this machine's clock can't freeze the checks. After the token is renewed (a 401), the next answer comes from a full read, so no row read with the old token stays. After a 429, the server sends nothing to Notion until its Retry-After is over (60 s without one): not the SDK's retry, not queued queries, not a task's page, and every tab gets the same error. With the pacing, a check is 3 requests and about 1 s.

## Known limitations (R0.0)

- The dashboard UI is a prototype with made-up data; only the home page reads Notion (the latest edited task).
- macOS only: the token is read from the macOS Keychain.
- Read-only: no editing, search or keyboard shortcuts yet.
- Content-Security-Policy: inline `style` attributes are still allowed, and Next.js's built-in 500 page loses its dark-mode styling (own error pages come in R0.1).
- No static export yet (`proxy.ts` and per-request rendering need a server), so no hosted demo.
