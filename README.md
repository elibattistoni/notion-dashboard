# notion-dashboard

A local dashboard on top of Notion (Work Hub): projects, tasks, comments and docs, with live updates while Claude Code and Codex sessions change the data.

- Stack: Next.js (App Router) + TypeScript + Tailwind CSS; route handlers are the local backend.
- Notion is the only database. The Notion token stays server-side and is read from the macOS Keychain (service `notion-dashboard`), never from `.env` files.
- The server listens on `127.0.0.1:4310` only, so it isn't reachable from the network.
- Every request that `proxy.local.ts` handles must be addressed to `127.0.0.1:4310` or `localhost:4310` (any other `Host` gets 403, against DNS rebinding) and gets a strict Content-Security-Policy and other security headers (`lib/security.ts`). That covers pages, data requests and static files. Next.js answers two kinds of request before the proxy runs:
  - Path-cleanup redirects (a trailing or double slash, e.g. `/project/`): they carry no page content and point to the same origin, where the check applies. `npm run test:smoke` checks this on the build.
  - In `next dev` only, the hot-reload websocket: Next.js blocks it for other origins itself.
- In production the CSP has no `'unsafe-inline'`: scripts and `<style>` tags need the request's nonce (the theme script is allowed by its hash), and `style` attributes are blocked. Style with classes or SVG attributes; ESLint forbids the `style` prop. `app/error.tsx` and `app/global-error.tsx` replace Next.js's built-in error pages, which use inline styles. Next.js still builds its own static 500 page, but no request tried so far serves it: `/500` is the app's 404 (`npm run test:smoke` checks it), a failing proxy answers a plain-text 500, and page and layout errors get the app's pages.

Current release: **R0.0, design and proof of concept** (see [CHANGELOG.md](CHANGELOG.md)). On `main`, R0.1 is in progress: the approved prototype's screens now read Notion through a data layer, and the same app also builds as a static demo with made-up data.

## Two builds

One codebase, two builds, chosen by `DATA_SOURCE` (see `next.config.ts`):

|          | Local app (`notion`, default)                                           | Demo (`demo`)                                                         |
| -------- | ----------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Commands | `npm run dev`, `npm run build`, `npm start`                             | `npm run dev:demo`, `npm run build:demo` (static files in `out/`)     |
| Data     | Notion, read on the server through `app/api/` (token from the Keychain) | Made-up data built in the browser after load (`lib/data/fixtures.ts`) |
| Server   | `127.0.0.1:4310`, Host check and CSP with a nonce (`proxy.local.ts`)    | None: plain HTML, CSS and JS                                          |

The views read only through the data layer (`lib/data/source.ts`), so they don't know which source they run on. Files that belong to one build end in `.local.ts(x)` or `.demo.ts(x)`; Next.js picks up a route file only with an extension listed for that build, so the demo build contains no proxy, no API routes and no Notion code. URLs work without a server: `/`, `/project?id=…`, `/project/docs?id=…`, and `?task=…` on any page opens the task window.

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

4. `npm run dev` and open http://127.0.0.1:4310. Without a token, the dashboard says how to store one; `npm run dev:demo` (http://127.0.0.1:4311) runs on made-up data without one.

## Commands

```sh
npm ci                # install
npm run hooks         # once per clone: turn on the pre-commit hook (.githooks/)
npm run dev           # dev server on http://127.0.0.1:4310
npm run build         # production build
npm start             # serve the build on http://127.0.0.1:4310
npm run dev:demo      # demo (made-up data) on http://127.0.0.1:4311
npm run build:demo    # static demo export in out/ (overwrites .next/, so run it after test:smoke)

npm run format:check  # Prettier
npm run typecheck     # TypeScript
npm run lint          # ESLint
npm test              # Jest
npm run test:smoke    # after a build: Host check, security headers and no blocked inline styles on the running app
```

CI runs the same checks on every pull request (the smoke check right after the build, then the demo build), plus a security workflow: TruffleHog and Semgrep on the PR's changes, and `npm audit` on the whole lockfile.

## Folders

- `app/`: routes. `(dashboard)/` holds the pages shared by both builds; `api/` (local build only) reads Notion.
- `components/dashboard/`: the views; `components/sources/`: which data source a build uses.
- `lib/data/`: the data model, the data-source interface, the demo source and the pure task logic; `lib/notion/`: server-only Notion reads.
- `spikes/`, `scripts/`: standalone Node scripts (R0.0 API test, one-time data migration), each with its own `package.json`. They are not part of the app's checks. The migration (`scripts/history-to-comments`) ran once on 27 Nov 2026; its `apply` command is disabled, so it can't run again.

## Reading a task's page

The task window loads the page body and comments on its own (`lib/notion/content.ts`): 3 requests for a typical task (page check, blocks, comments), plus one per block with nested content (list sub-items, toggles, table rows). Nested blocks are read at most 3 levels deep and with at most 12 extra requests per load, started at most about 3 per second (`paceBlockRead`), within 8 s in all, and no more once the window closes (the route passes the request's abort signal on; `lib/notion/read-signal.ts` also stops a read in flight and the SDK's retry). Past either limit, after a nested read that fails, or past 5 pages of top-level blocks, the window says the page is incomplete and points to Notion; what was read still shows. Images, files, embeds, sub-pages and columns aren't drawn: a line says what's missing. Links keep only `http(s)` and `mailto` URLs; Notion's relative page links become `app.notion.com` URLs.

## Live updates

Changes made in Notion or by an agent show up in an open window within about 20 s, without a reload.

- **Browser** (`lib/data/polling.ts`, used by `DataProvider`): checks `/api/workspace` every 20 s while the window is visible, and at once when it gets focus or the tab comes back (unless the last check started less than 5 s ago). The checks pause in a hidden tab; only the first load runs there (e.g. the dashboard opened in a background tab), as the page needs its data. A check that brings nothing new keeps the same data object, so the views don't redraw. "Updated …" in the top bar is the time of the last successful check.
- **Errors**: a failed check keeps the data on screen, turns the indicator amber with the reason and the time of the data on screen ("Couldn't update: … · Data from 18:06"), and doubles the wait (40 s, 80 s, then every 2 min) until a check works again. Screen readers hear only the failure and the recovery ("Updated again"), not the minutes passing. A failed first load shows the error with Try again, and keeps retrying by itself.
- **Server** (`lib/notion/live-workspace.ts`): keeps the last workspace it read in memory. Each check sends one query per data source for the rows edited since two minutes before the previous check started (Last edited is rounded down to the minute, and this machine's clock can differ from Notion's by up to about a minute), and merges them in by ID. Every 5 minutes a check reads everything instead: "changed since" can't see a page moved to the trash, nor a change Notion didn't stamp on the row. Checks less than 5 s apart get the last answer (or the same error) without asking Notion, and a check that is running is shared, so more tabs don't mean more requests. Elapsed times use a monotonic clock, so changing this machine's clock can't freeze the checks. After the token is renewed (a 401), the next answer comes from a full read, so no row read with the old token stays. After a 429, the server sends nothing to Notion until its Retry-After is over (60 s without one): not the SDK's retry, not queued queries, not a task's page, and every tab gets the same error. With the pacing, a check is 3 requests and about 1 s.
- **Open task window** (`useTaskContent` in `components/dashboard/DataProvider.tsx`): its properties come with the workspace checks. Its **body** is read again when the task's Last edited changes, and once more about 2 minutes after that Last edited when the body was read within that time (Last edited is rounded down to the minute, so a second edit in the same minute leaves it unchanged). The old body stays on screen while it reloads and when the reload fails, with no loading state and no error; a failed reload is tried again at a later workspace check, after 40 s, 80 s, then 2 min. A read that a failed nested read cut short (a timeout, a 429: `bodyReadFailed`, unlike the size limits) counts as failed too: a complete body on screen stays while the read is tried again, a partial one is replaced by the newer one, and after 3 partial reads in a row for the same Last edited (the 2-minute read included) no more are made for it and the last one is shown, even over a complete body: it has the latest edits, and its note says part of the page couldn't be read. These reloads follow the workspace checks and are not made in a hidden tab; the window's first load still runs there (e.g. a task opened in a background tab). Its **comments** don't change Last edited, so the window polls them on its own every 30 s (`/api/tasks/<id>/comments`), with the same visibility, focus and backoff rules as the workspace, and not while the task is missing from the workspace; the first poll waits 30 s, as the window's first load brought the comments. The route reads the page first and checks its current parent, like the content route, so a doc, a project or a page moved out of Tasks never has its comments read; then one `comments.list` request (up to 5 for a task with more than 100 comments). Both go through the same deadline and 429 pause as every other request, and stop when the window closes (as all of a body read's requests do). An answer older than one already shown is dropped, and one that brings nothing new keeps the same content object. Each open window costs 2 requests every 30 s while visible, plus body reads of 3 requests or more each (see "Reading a task's page"): one per change to its task, one more when the 2-minute read is due, and up to 2 retries when Notion fails a nested read (3 partial reads in a row at most). Known gap: Last edited is a local time without its offset, so in the hour repeated when daylight saving time ends (once a year, at night), an edit can go unseen until the next one.

## Known limitations (R0.0)

- The dashboard UI is a prototype with made-up data; only the home page reads Notion (the latest edited task).
- macOS only: the token is read from the macOS Keychain.
- Read-only: no editing, search or keyboard shortcuts yet.
- Content-Security-Policy: inline `style` attributes are still allowed, and Next.js's built-in 500 page loses its dark-mode styling (own error pages come in R0.1).
- No static export yet (`proxy.ts` and per-request rendering need a server), so no hosted demo.
