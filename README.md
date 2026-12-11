# Scorcio

A local dashboard on top of Notion (Work Hub): projects, tasks, comments and docs, with live updates while Claude Code and Codex sessions change the data.

- Stack: Next.js (App Router) + TypeScript + Tailwind CSS; route handlers are the local backend.
- Notion is the only database. The Notion token stays server-side and is read from the macOS Keychain (service `scorcio`), never from `.env` files.
- The server listens on `127.0.0.1:4310` only, so it isn't reachable from the network.
- Every request that `proxy.local.ts` handles must be addressed to `127.0.0.1:4310` or `localhost:4310` (any other `Host` gets 403, against DNS rebinding) and gets a strict Content-Security-Policy and other security headers (`lib/security.ts`). That covers pages, data requests and static files. Next.js answers two kinds of request before the proxy runs:
  - Path-cleanup redirects (a trailing or double slash, e.g. `/project/`): they carry no page content and point to the same origin, where the check applies. `npm run test:smoke` checks this on the build.
  - In `next dev` only, the hot-reload websocket: Next.js blocks it for other origins itself.
- Look (design task 32, artboards S3 and C1 on the design canvas): titles in Sora 600, body text in the system font; stone backgrounds in light mode, graphite in dark. Every colour is a CSS variable with a light and a dark value in `app/globals.css` (surfaces, status pills, chips, links); title styles are in `components/typography.ts`. Sora is served by the app itself (`app/fonts/`, through `next/font/local`), because the CSP allows fonts from this origin only. Secondary text uses one grey per theme (`text-muted`) chosen to reach 4.5:1 on every surface.
- In production the CSP has no `'unsafe-inline'`: scripts and `<style>` tags need the request's nonce (the theme script is allowed by its hash), and `style` attributes are blocked. Style with classes or SVG attributes; ESLint forbids the `style` prop. `app/error.tsx` and `app/global-error.tsx` replace Next.js's built-in error pages, which use inline styles. Next.js still builds its own static 500 page, but no request tried so far serves it: `/500` is the app's 404 (`npm run test:smoke` checks it), a failing proxy answers a plain-text 500, and page and layout errors get the app's pages.

Current release: **R0.0, design and proof of concept** (see [CHANGELOG.md](CHANGELOG.md)). On `main`, R0.1 is in progress: the approved prototype's screens now read Notion through a data layer, and the same app also builds as a static demo with made-up data.

## Two builds

One codebase, two builds, chosen by `DATA_SOURCE` (see `next.config.ts`):

|          | Local app (`notion`, default)                                           | Demo (`demo`)                                                         |
| -------- | ----------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Commands | `npm run dev`, `npm run build`, `npm start`                             | `npm run dev:demo`, `npm run build:demo` (static files in `out/`)     |
| Data     | Notion, read on the server through `app/api/` (token from the Keychain) | Made-up data built in the browser after load (`lib/data/fixtures.ts`) |
| Server   | `127.0.0.1:4310`, Host check and CSP with a nonce (`proxy.local.ts`)    | None: plain HTML, CSS and JS                                          |

The views read only through the data layer (`lib/data/source.ts`), so they don't know which source they run on. Files that belong to one build end in `.local.ts(x)` or `.demo.ts(x)`; Next.js picks up a route file only with an extension listed for that build, so the demo build contains no proxy, no API routes and no Notion code. URLs work without a server: `/`, `/project?id=…`, `/project/graph?id=…`, `/project/docs?id=…`, and `?task=…` or `?doc=…` on any page opens the task or doc window, one at a time (the demo serves them under `/demo/`).

## Product page and deploy

The public site is **Scorcio**: a product page at `/` (`site/`) and the demo at `/demo/`, on GitHub Pages at `scorcio.develysverse.com` (the custom domain and its DNS record are set by hand in the repo's Pages settings and the DNS provider). "Notion" stays out of the product and domain name, as Notion's brand rules ask; "works with Notion" wording is fine.

- **Page** (`site/`): plain HTML and CSS, no JavaScript and no build tool. Design P1 "Lifecycle" from the design canvas, in the dashboard's colours, light only: the sections follow the task statuses down a tree line (todo, in progress, done, merged, released), and the four views are drawn as small pieces of the app in HTML and CSS, on made-up demo data. Titles in Sora 600, self-hosted in `site/fonts/` (latin, woff2, copied from the Fontsource npm package 5.3.0 as a file, not a dependency) with its SIL OFL 1.1 licence next to it; body text uses the system font. The favicon is a ring in the status colours. "Download · coming soon" is a label, not a link, until the app's distribution is decided. A Content-Security-Policy `<meta>` tag (GitHub Pages sends no headers) allows only this site's styles, fonts and images. `site/404.html` is what Pages serves for any missing path, the demo's included.
- **Demo**: the same demo build with `basePath: "/demo"` (`next.config.ts`), so `npm run dev:demo` serves it at http://127.0.0.1:4311/demo/. `next/link` and the router add the prefix themselves; URLs built by hand use `BASE_PATH` (`lib/routes.ts`), as the demo's "Copy link" does. The sidebar links back to the product page with a plain `<a href="/">`; it works only where the page and the demo are served together (on Pages, or the `build:pages` preview below), so in `dev:demo` it ends on a 404.
- **`npm run build:pages`**: `build:demo`, then `test:demo` (no Notion code, every `_next/` path under `/demo/` and in the export), then `site/build.mjs`, which copies the page's files (an allowlist) and `out/` into `dist-pages/` (page at `/`, demo at `/demo/`) and checks the folder: only plain files of known types (no symbolic links: the Pages upload follows them), no Notion code or source maps anywhere; on the page no `<script>`, no inline styles, exactly the expected policy before anything loads, every link and asset present, links out only to develysverse.com and the contact address; every demo path under `/demo/` and present. It also checks that the page's figures and claims (0 requests while Scorcio is in the background, 3 requests per check, 0.7 s for 119 tasks in 2 requests, the Host check, the CI scanners) still match this README, and the Next.js and React major versions match `package.json`: when one changes, update `site/index.html` and the lists at the top of `site/build.mjs` together.
- **Deploy** (`.github/workflows/pages.yml`): on a published release (only while it is the latest release) or by hand (workflow_dispatch). It runs the tests and `build:pages`, then publishes `dist-pages/`. The Pages environment accepts only `main` and `v*` tags.
- To look at the result locally: `npm run build:pages`, then serve `dist-pages/` with any static server bound to 127.0.0.1 (e.g. `python3 -m http.server 4312 --bind 127.0.0.1 --directory dist-pages`).

## Screenshots

The demo, with made-up data: dashboard, a project's task list, and a task window.

![Dashboard: tasks by status, with the "in progress" tasks open next to the chart; High priority and Due soon lists](docs/screenshots/dashboard-light.png)

![A project's task list, grouped by status, with subtasks drawn as a tree](docs/screenshots/project-list-light.png)

![Task window in dark mode, with the comments panel open](docs/screenshots/task-window-dark.png)

## Requirements

- Node 26 (see `.nvmrc`) and npm.
- Optional: `gitleaks` for the pre-commit secret scan (`brew install gitleaks`).
- Optional, for the desktop app: Rust and cargo 1.92 or later (checked with 1.100.1), macOS.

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
   security add-generic-password -U -s scorcio -a "$USER" -w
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
npm run app:build     # desktop app: src-tauri/target/release/bundle/macos/Scorcio.app (see "Desktop app")

npm run format:check  # Prettier
npm run typecheck     # TypeScript
npm run lint          # ESLint
npm test              # Jest
npm run test:smoke    # after a build: Host check, security headers and no blocked inline styles on the running app
```

CI runs the same checks on every pull request (the smoke check right after the build, then `build:pages`), plus a security workflow: TruffleHog and Semgrep on the PR's changes, and `npm audit` on the whole lockfile.

## Launcher: `scorcio`

One command, from any folder: it opens the Scorcio desktop app (see "Desktop app") or brings its window to the front, can move the window to a project, a task or a doc, and can quit the app. The app starts and stops the dashboard server itself. macOS only, like the app.

```sh
scorcio                   # open or focus the dashboard
scorcio --project garden  # open a project: exact name or unique start, any case, leading emoji ignored
scorcio --task <page>     # open a task (its window, over its project's list)
scorcio --doc <page>      # open a doc's window over its project's Docs tab
scorcio --restart         # after a new build: quit the app (which stops its server), then open it
scorcio --quit            # quit the app (which stops its server), as ⌘Q does
```

`--quit` can't be combined with `--restart`, `--project`, `--task` or `--doc`. If a dashboard still answers after the quit (a server the app didn't start, e.g. `npm start`), the command says that it keeps running. There is no `--stop` any more: use `--quit`.

`<page>` is the Notion page's ID (with or without dashes) or a Notion link to it: `app.notion.com/p/<id>`, `notion.so/<workspace>/<Title>-<id>`, or a database view with the page open on the side (`…?v=<view>&p=<id>`; the page counts, not the database). The command looks the page up in the server's workspace (`GET /api/workspace`) to find its project. The server answers from its snapshot when its last check of Notion is under 5 s old, so a page created a moment ago may be missing: the command then waits 5.5 s and asks once more. That answer comes from a check of Notion at most about 5 s old (the server's own, or one a dashboard tab started meanwhile). It says so when the ID belongs to the other kind of page (a doc given to `--task`) or isn't in the Tasks or Documents database. A task or doc without a known project opens over the home page. `--project`, `--task` and `--doc` can't be combined or repeated. Names from Notion are printed with control characters escaped (`\u{a}` for a newline), so a title can't break the output or send codes to the terminal.

**Install** (once per computer): build the app and copy it to `/Applications` (see "Desktop app"), then link the command from the main checkout, which must stay on `main`:

```sh
ln -s "$PWD/scripts/scorcio/scorcio" ~/.local/bin/scorcio
```

`~/.local/bin` must be on `PATH`. No install scripts: the link is the whole installation, so `git pull` updates the command too. To open another build of the app (e.g. one from a worktree, to try it), set `SCORCIO_APP` to its absolute `.app` path.

**Switching from the Chrome window** (once): the old command's server keeps running and the new command doesn't stop servers. Before pulling this change, run `scorcio --stop`. Already pulled: check with `lsof -nP -iTCP:4310 -sTCP:LISTEN` that the process on the port is `node` (`next-server`), then `kill <its PID>`. The old `server.pid` and `server.starting` in `~/Library/Application Support/scorcio/` are no longer used and can be deleted.

**Node:** the command itself runs on any `node` on `PATH` that runs TypeScript without a flag (22.18+ in the 22 line, 23.6+, or 24 and later). The server's Node is the app's business (see "Desktop app").

**What it runs:** the app runs the last build of the checkout it was built in (the main checkout), not GitHub's `main`. A merged PR reaches the dashboard only after you pull and build; until then the window shows the older code. Notion data needs none of this: it updates in the open window on its own (see "Live updates"). The command's own options (e.g. `--task`) are the exception: they come from the checkout's files, so a `git pull` is enough.

**After a merge:** `git pull && npm ci && npm run build`, then `scorcio --restart`. Rebuild and copy the app too when `src-tauri/` changed. When the checkout changed after its build (a pull or a checkout, from git's reflog), the command says so when it opens the app.

**How it works** (`scripts/scorcio/`: `cli.ts` runs the processes, `lib.ts` holds the logic, `node --test lib.test.ts` tests it):

- **Is it running?** `GET http://127.0.0.1:4310/api/health` (500 ms timeout). The route answers `{"app":"scorcio"}` without reading Notion, so the command can tell the dashboard from another program on the port. If something else answers, it stops and says so. A dashboard server the app didn't start (e.g. `npm start` in another worktree) counts as running: the app shows it, and `--restart` says it can't restart it.
- **Pages:** `--project`, `--task` and `--doc` need the server's workspace. If nothing answers, the command opens the app, which starts the server, and waits up to 20 s for it.
- **Handing over the page:** the command sends the page's URL (or nothing, to only bring the window forward) through the app's socket (`app.sock` in `~/Library/Application Support/scorcio/`, after checking that the folder is a real folder of yours that others can't write to) and waits for the app's "ok"; the app checks that the sender is your own user. No app listening: `open -a /Applications/Scorcio.app --args --url <url>`. macOS hands arguments only to a new app process, so when the app is quitting (it sends no "ok"), the command waits until it has gone (AppleScript `application id … is running`, up to 12 s) before opening it again.
- **`--restart`:** asks the app to quit (AppleScript), waits until it has gone, then opens it. If a dashboard still answers then, the app didn't start that server: the command says so instead of reporting a restart.
- **Timing** (this Mac, measured once with the app built from a worktree and a server already running): app running 0.0 s, app not running 0.3 s, `--task` 0.2 s, a page right after a quit request 1.2 s.

## Desktop app

Scorcio as a Mac app (Tauri 2) instead of a Chrome window: the app starts the dashboard server or reuses one that is running, shows the dashboard in its own window, opens links to other sites in the default browser, and stops the server it started when it quits. macOS only for now. From the terminal, `scorcio` (above) opens it.

**Build and install** (from the main checkout, on `main`: the app runs the build of the checkout it was built in, a path fixed when the app is compiled):

```sh
npm ci && npm run build      # the dashboard build the app serves
npm run app:build            # the app; needs Rust and cargo
ditto src-tauri/target/release/bundle/macos/Scorcio.app /Applications/Scorcio.app
```

The app is unsigned: built on this Mac, it opens without the warning macOS shows for downloaded apps. A dashboard change needs only `npm run build` and a restart of the app (quit and open it); a change in `src-tauri/` needs `npm run app:build` and the copy again. The icon is the product page's ring (`site/favicon.svg`) on the light page colour, drawn at 1024 px (`src-tauri/icons/icon.png`; `npx tauri icon` makes `icon.icns` from it).

**How it works** (`src-tauri/`: `src/main.rs` the window, menu and app events; `src/server.rs` the server; `src/links.rs` which URLs stay in the window; `cargo test` in `src-tauri/` tests the last two):

- **Server:** on launch the window shows the app's own page ("Starting the dashboard…") and the app asks `GET /api/health` (at most 500 ms for the whole check). If the dashboard answers, the app uses it and leaves it running when it quits. If something accepts the connection but doesn't answer in time (e.g. a server started by hand, still setting up), it keeps asking for up to 15 s. If nothing answers, it starts `next start` from the checkout's last build: Node from nvm's install of the `.nvmrc` version, an environment with only `HOME`, user, locale, temp folder, `PATH=/usr/bin:/bin:/usr/sbin:/sbin`, `NODE_ENV=production` and `DATA_SOURCE=notion`, output in `~/Library/Logs/scorcio/server.log` (never opened through a symlink; a regular file of yours, in a folder of yours that others can't write to). It waits up to 15 s; if its own server exits because another one (e.g. started by hand at the same moment) took the port, it keeps waiting for that one. If something else answers, the build or Node is missing, or the server doesn't start, the window says what to fix, and ⌘R tries again. ⌘R retries only from that error page: while the app is starting it does nothing, so a second attempt can't replace the page the first one is about to show. The page the start asked for is kept until the dashboard has loaded, so a ⌘R or a retry in between shows it again instead of Home. If the starting page is still there after 40 s, it turns into an error page too. Measured on this Mac: the server answers 0.7 s after the app opens.
- **Stopping:** the app holds the server's stdin open as a pipe, and `src-tauri/server/stop-with-app.js` (loaded with `node --require`) stops the server when that pipe closes; if Next.js's shutdown takes more than 5 s (it finishes open requests first), the process exits anyway. So the server stops when the app quits (⌘Q, or closing the window), also during startup, and when the app crashes or is force-quit: measured 0.14 s after both ⌘Q and `kill -9`. On ⌘Q the app also signals the server and kills it after 5 s. `scorcio --restart` quits the app, so its server stops this way.
- **Links:** only pages of `http://127.0.0.1:4310` and the app's own page open in the window. Links to other sites (`http`, `https`, `mailto`), `target="_blank"` ones included, go to `/usr/bin/open`, which opens them in the default browser; other schemes (`file:`, `javascript:`, other apps) are dropped. The app never opens a second window.
- **No native access for the page:** the app grants the page no capabilities (there is no `src-tauri/capabilities/`) and registers no commands of its own, so the dashboard page, or a bug in it, can't call Tauri's commands: from the page, `app.version`, `window.title` and `webview.get_all_webviews` are refused (checked once with a debug build). Tauri's internal channel to the page stays (it answers only this window's own pending calls, of which there are none). The Notion token, the Host check and the CSP stay in the Next.js server as before.
- **One instance:** the first launch holds a lock file (`app.lock`, released by macOS when the app ends in any way) and listens on a socket (`app.sock`), both in `~/Library/Application Support/scorcio/`, a folder only you can write to (checked like the log folder). A later launch finds the lock taken, sends its requested page through the socket and waits for the app's "ok", then exits; the window comes to the front. The app answers "ok" only if its window is still there, and stops taking pages as soon as it starts to quit (the window closing, or a quit request), so a launch during a quit keeps trying for up to 8 s in all, and becomes the new app once the old one has gone; if it can't, it exits with an error rather than open a second window. Both ends check that the other side is your own user, and a message is limited to 4 KiB (refused by the sender) and 1 s for the whole read. If the check itself can't work (the folder isn't private, or its socket path is longer than macOS's 103 bytes), the app runs without it and says so on stderr. With `--url <page>` the window moves to that page (also while the server is still starting); only a URL of `http://127.0.0.1:4310` counts, anything else is ignored. Example: `/Applications/Scorcio.app/Contents/MacOS/scorcio --url 'http://127.0.0.1:4310/'`.
- **Menu:** the usual Mac menus, plus View > Reload (⌘R), Back (⌘[) and Forward (⌘]), without Window > Close Window: its ⌘W would quit the app, so ⌘W reaches the page and closes a tab (see "Keyboard shortcuts"). The window's close button and ⌘Q quit. The window title follows the page's.
- **Not yet:** find in page (⌘F), remembering the window's size and position, Linux, start at login, a CI check for the Rust code.

## Keyboard shortcuts

They work while Scorcio is the window in front (the desktop app or a browser tab), so they can't clash with other apps. On Windows and Linux, Ctrl takes the place of ⌘. All of them are defined in one list, `lib/shortcuts.ts` (also the desktop menu's, which `src-tauri/src/main.rs` sets up), so they can become editable later (task 53).

- **⌘\\**: hide or show the sidebar (wide screens; also the button at the top left of the page). The choice is kept in `localStorage` (`sidebar-collapsed`) and applied by the sidebar script in `<head>` before the first paint, like the sidebar's width (`lib/sidebar.ts`). That script is allowed by its hash in the CSP, which `lib/security.ts` computes from its text.
- **⌘1…⌘8**: go to that tab; **⌘9**: the last tab.
- **⌃Tab / ⌃⇧Tab**, or **⌘⇧] / ⌘⇧[**: next / previous tab (wrapping around at the ends).
- **⌘W**: close the tab; on the last tab, go back to the Dashboard.
- **⌘R, ⌘[, ⌘], ⌘Q**: reload, Back, Forward, quit (desktop app menu).

Browsers keep ⌘1–⌘9, ⌃Tab, ⌘⇧[ ], and ⌘W for their own tabs, so in a browser the tab shortcuts reach Scorcio only where the browser lets them through; the tab bar and the right-click menu work everywhere. In the desktop app they all work.

## Tabs

Several pages open in tabs inside the one window (`components/dashboard/Tabs.tsx`, rules in `lib/tabs.ts`), not as native macOS tabs: all tabs share one data connection, so five tabs check Notion as often as one, and it works the same in a browser and in the demo.

- **A tab is a page of the app**: project, view (List, Graph, Docs) and an open task or doc window. The address bar shows the active tab's page; a link moves the active tab. The bar above the page always shows, also with one tab.
- **Opening:** ⌘-click (Ctrl-click elsewhere), Shift-click or middle-click a project or the Dashboard in the sidebar, or right-click a project (or focus it and press the menu key or Shift+F10) for a menu with _Open in new tab_ and _Copy link_ (the same link as the page's Copy link button). A new tab goes after the others and is shown; at most 50 tabs are open (`MAX_TABS`), past that opening one does nothing. A middle-click on a tab closes it. A page shortcut pressed in the right-click menu closes the menu, then runs.
- **Back and Forward:** the browser keeps one history for the window, and each history entry is marked with the id of the tab that was active on it (`lib/tab-history.ts`). Where the Navigation API exists (Chrome, Safari 26.2+, the desktop app) the mark is kept by the entry's key in `sessionStorage` (`tab-entries`): the key stays the same when the entry's state is replaced, which Next.js does on every Back and Forward, on a link to the page already shown and on a refresh, and each of those also clears the Navigation API's own entry state (checked in Chrome). The mark is also in `history.state`, the only place left without the Navigation API. Back or Forward switches to the entry's tab and shows the entry's page, so Back after a tab switch returns to the tab you came from, and inside one tab it goes back through that tab's own pages, also with two tabs on one project. The entry is read whenever the router shows the page, not from the timing of the popstate event (a page that needs loading arrives after the event), and only when the address bar is on that page. A switch to another tab on the same page adds an entry with the History API (Next.js's router skips a push to the URL it is on); a tab action that changes no page leaves the history alone. While the router loads a tab's page, tab actions and Back compare with the page shown, not with the tab chosen: choosing a tab on the page shown cancels the load, and Back that cancels it shows the tab of the entry it lands on. Closing a task window goes back only to an entry known to be the same tab's, else it replaces the URL.
- **Kept between launches** in `localStorage` (`open-tabs`: each tab's id and page, and which one is active). A reload stays in the tab its history entry belongs to. When the window opens on the plain Dashboard (how the desktop app starts) it shows the tab that was active last time; a page a saved tab shows (a reload) stays in that tab; any other page (`scorcio --url`, a pasted link) opens in a new tab. While the window moves to the restored tab's page, the start page changes nothing (React runs effects twice in development). Saved pages go to the router only after a check that they are pages of the app (`appHref` in `lib/tabs.ts`), as Next.js warns that an unchecked URL there can run script.

## Folders

- `site/`: the Scorcio product page (static HTML and CSS, fonts) and `build.mjs`, which puts it together with the demo for GitHub Pages.
- `app/`: routes. `(dashboard)/` holds the pages shared by both builds; `api/` (local build only) reads Notion.
- `components/dashboard/`: the views; `components/sources/`: which data source a build uses.
- `lib/data/`: the data model, the data-source interface, the demo source and the pure task logic; `lib/notion/`: server-only Notion reads.
- `src-tauri/`: the desktop app (Tauri 2, Rust), see "Desktop app". Not part of CI yet: `cargo test` and `cargo clippy` run by hand in that folder.
- `spikes/`, `scripts/`: standalone Node scripts (R0.0 API test, one-time data migration, the `scorcio` launcher), each with its own `package.json`. They are not part of the app's checks. The migration (`scripts/history-to-comments`) ran once on 27 Nov 2026; its `apply` command is disabled, so it can't run again.

## Reading a task's page

The task window loads the page body and comments on its own (`lib/notion/content.ts`): 3 requests for a typical task (page check, blocks, comments), plus one per block with nested content (list sub-items, toggles, table rows). Nested blocks are read at most 3 levels deep and with at most 12 extra requests per load, started at most about 3 per second (`paceBlockRead`), within 8 s in all, and no more once the window closes (the route passes the request's abort signal on; `lib/notion/read-signal.ts` also stops a read in flight and the SDK's retry). Past either limit, after a nested read that fails, or past 5 pages of top-level blocks, the window says the page is incomplete and points to Notion; what was read still shows. Images, embeds and sub-pages show as one line that links to them in Notion (no image proxy: the CSP keeps `img-src 'self'`); files, videos, columns and other blocks the dashboard doesn't draw get a line that says what's missing. Links keep only `http(s)` and `mailto` URLs; Notion's relative page links become `app.notion.com` URLs.

**Colours:** the reader keeps Notion's nine text colours and highlights, on pieces of text (comments included) and on paragraphs, headings, list items, to-dos, quotes, callouts and toggles; `default` and colours it doesn't know are dropped. `PageBody` draws them with one class per colour (`nc-<colour>`, values in `app/globals.css`, light and dark). A block's colour covers its nested blocks. Two exceptions keep their own colour: a link, and the text of a ticked to-do, which stays grey so it reads as done. `__tests__/notion-colors.test.tsx` checks 4.5:1 for every text colour, the body and quote greys, links and secondary text on every highlight and surface: run it after changing a colour.

## Tracked time

Agents (the `aw-timelog` skill) and Elisa log time in the Work Hub's **Time log** database, one row per stretch of work, each linked to a task. The dashboard only reads it:

- **Total:** each task row (from 36rem wide) and the task window show the task's Time spent, e.g. "2 h 10 min", from the Tasks rollup `Time spent (min)`. It comes with the workspace query, so it costs no extra request. The app formats the minutes itself rather than reading the `Time spent` text formula. Only a number result counts: Notion can return `unsupported` or `incomplete` for a rollup, and those show as unknown (`minutesOf` in `lib/notion/workspace.ts`).
- **More than 25 entries:** a task read through a query carries at most 25 related rows, and Notion's docs say a rollup "can depend on references that the page response does not fully load". When the task's `Time log` relation has more (`has_more`), the total shows a "+" and "(may be incomplete)". The busiest task had 14 entries on 9 Dec 2026.
- **Entries:** the task window's Time log panel lists them (date, source, duration), newest first. They load only while the panel is open, with one query on the Time log data source for the rows whose Task is this task (`/api/tasks/<id>/time-log`, `lib/notion/time-log.ts`), paced like every query, and stop when the panel or window closes. Up to 100 entries; past that the panel says some are missing (Notion picks them by Start, and a row without a Start shows its creation time, so they need not be the oldest). The route reads no page first: the query can only return Time log rows, so a wrong ID gets an empty list. A row without a Start (a manual row with minutes only) shows the time it was created.

## Reading a doc

A doc (a row of the Documents database) opens in its own window, from the project's Docs tab or a task's Linked docs; "Open in Notion" stays one click away. Opened from Linked docs, it takes the task's place, and closing it shows the task again. The route (`/api/docs/<id>/content`, `loadDocContent` in `lib/notion/content.ts`) serves only rows of the Documents database that are not in the trash (Notion still serves a trashed page by ID, with its old parent; the task routes refuse trashed tasks the same way): it reads the page first, on every open, which checks its parent and gives its Last edited (1 request). Docs have no comments to read.

- **Reading:** the same block reader as a task, with higher limits (`DOC_LIMITS`): up to 10 pages of top-level blocks (100 blocks each, read one after the other, like a task's), then up to 60 nested reads within 30 s, at the task's pace (`paceBlockRead`, shared with open tasks). The 30 s count only the nested reads: a slow Notion can make the top-level pages take longer (each request has its own deadline), though most docs fit in one page. Measured on 38 docs on 8 Dec 2026: median 1.4 s, 90% within 8.5 s, the longest 16.8 s (about 40 requests, nearly one per table).
- **Cache:** the body stays in server memory (`DocCache`, up to 50 docs), keyed by page ID and Last edited, so opening an unchanged doc again costs that 1 request (about 0.3 s). Last edited is rounded down to the minute and this machine's clock can differ from Notion's, so a body read less than 2 minutes after its Last edited is read again on the next open, and only that later read is reused. A read that a failed nested read cut short (`bodyReadFailed`) is never kept; one past the size limits is. Editing a nested block (e.g. a table cell) changes the doc's Last edited: checked on 8 Dec 2026. The cache is per server process and empties on restart.

## Project graph

The project page's Graph tab (`/project/graph?id=…`) shows in which order the open tasks can be done. It needs no extra Notion request: it reads Parent task and Blocked by, already in the workspace.

- **Layout** (`buildProjectGraph` in `lib/data/graph.ts`, pure and tested): one card per open task (todo, in progress); milestones head the lanes instead. A task's lane is the nearest milestone above it by Parent task, else a milestone with the same release (dashed card), else "No milestone". Its column is 0 ("Ready now") when nothing open blocks it, else 1 + the highest column among its open blockers: cards in one column can run in parallel. A task waiting on an open milestone, or in a loop, goes in column 1 at least, so "Ready now" holds only tasks that wait on nothing open (a partial Blocked by list still shows "Blocked?").
- **Extra cards:** a closed task that blocks an open one goes in a "Done" column on the left (a checkbox hides them); an open blocker of another project goes in the "Other projects" lane, counted as column 0 (its own chain isn't followed, so its description says it is outside the graph instead of "Ready now").
- **Loops** (tasks that wait on each other, also a task that waits on itself) are found with Tarjan's algorithm, written without recursion: the tasks of a loop share a column (1 at least) and a warning names them, so the layout always ends. Building the graph stays linear: 10,000 tasks waiting on one blocker are a test case.
- **Milestones in Blocked by** draw no arrow: the lane header counts a milestone's own open blockers, and a task waiting on an open milestone keeps its Blocked chip and names the milestone in its screen-reader description.
- **Sub-tasks** are cards like any task: Parent task only chooses the lane (the nearest milestone above), and there is no arrow from a sub-task to its parent. A sub-task whose parent is a task (not the lane's milestone) shows "in <parent>" on its card.
- **Drawing** (`components/dashboard/ProjectGraph.tsx`): cards have a fixed size, so positions and SVG arrows come from numbers (`graphGeometry`, `edgePath`) without measuring the page. The CSP blocks `style` attributes, so each position is written in a `data-place` attribute and copied to `element.style` (which the CSP allows) before paint. An arrow that skips a column rises into the gap above its row, so it never runs behind a card in between. Cards are links, in keyboard order column by column, each with a screen-reader description of its lane, column and what it waits on (the SVG is hidden from screen readers); the graph scrolls sideways inside its box.

## Live updates

Changes made in Notion or by an agent show up in an open window when it comes back to the front, or on ⌘R, without a timer: 0 requests while Scorcio is in the background or left idle (decided on 9 Dec 2026, to limit the calls to Notion; until then it checked every 20 s while visible, about 540 requests an hour). A window that sits next to the terminal without focus doesn't update while an agent works; the planned refresh hook (task 15) is meant to cover that.

- **Browser** (`checkOnWake` in `lib/data/polling.ts`, used by `DataProvider`): checks `/api/workspace` on the first load, and when the window gets focus or the tab comes back, unless the last check started less than 30 s ago (`CHECK_GAP_MS`): switching windows back and forth costs one check. A clock set back counts as long enough, so changing this machine's clock can't block the checks. A focus within the 30 s is dropped, not delayed: nothing is ever scheduled. ⌘R reloads the page (in the desktop app too, `src-tauri/src/main.rs`), which loads everything again. Only the first load runs in a hidden tab (e.g. the dashboard opened in a background tab), as the page needs its data. A check that brings nothing new keeps the same data object, so the views don't redraw. "Updated …" in the top bar is the time of the last successful check.
- **Errors**: a failed check keeps the data on screen and turns the indicator amber with the reason and the time of the data on screen ("Couldn't update: … · Data from 18:06"). There is no retry timer: the next focus (30 s or more after the failed check) or ⌘R tries again, so a Notion outage costs one check per return to the window. Screen readers hear only the failure and the recovery ("Updated again"), not the minutes passing. A failed first load shows the error with Try again; a later focus also tries again.
- **Server** (`lib/notion/live-workspace.ts`): keeps the last workspace it read in memory. Each check sends one query per data source for the rows edited since two minutes before the previous check started (Last edited is rounded down to the minute, and this machine's clock can differ from Notion's by up to about a minute), and merges them in by ID. When the last full read is more than 5 minutes old, a check reads everything instead: "changed since" can't see a page moved to the trash, nor a change Notion didn't stamp on the row. Checks less than 5 s apart get the last answer (or the same error) without asking Notion, and a check that is running is shared, so more tabs don't mean more requests. Elapsed times use a monotonic clock, so changing this machine's clock can't freeze the checks. After the token is renewed (a 401), the next answer comes from a full read, so no row read with the old token stays. After a 429, the server sends nothing to Notion until its Retry-After is over (60 s without one): not the SDK's retry, not queued queries, not a task's page, and every tab gets the same error. With the pacing, a check is 3 requests and about 1 s.
- **Open doc window** (`useDocContent` in `components/dashboard/DataProvider.tsx`): its body follows the same rules as a task's body below (`reloadBody`, shared by both): read again when the doc's Last edited changes, once more at the first check at least 2 minutes after it, with the old body on screen meanwhile, the same retry at the next check after a failed read and the same 3 partial reads at most. A reload of an unchanged doc is answered from the server's cache.
- **Open task window** (`useTaskContent` in `components/dashboard/DataProvider.tsx`): its properties come with the workspace checks. Its **body** is read again when the task's Last edited changes, and once more at the first check at least 2 minutes after that Last edited when the body was read within that time (Last edited is rounded down to the minute, so a second edit in the same minute leaves it unchanged). The old body stays on screen while it reloads and when the reload fails, with no loading state and no error; a failed reload is tried again at the next workspace check, never at once. A read that a failed nested read cut short (a timeout, a 429: `bodyReadFailed`, unlike the size limits) counts as failed too: a complete body on screen stays while the read is tried again, a partial one is replaced by the newer one, and after 3 partial reads in a row for the same Last edited (the 2-minute read included) no more are made for it and the last one is shown, even over a complete body: it has the latest edits, and its note says part of the page couldn't be read. These reloads follow the workspace checks (so, like them, run only on focus and ⌘R) and are not made in a hidden tab; the window's first load still runs there (e.g. a task opened in a background tab). Its **comments** don't change Last edited, so the window checks them on its own (`/api/tasks/<id>/comments`), on the same focus and visibility rules as the workspace (`checkOnWake`, at most every 30 s), and not while the task is missing from the workspace; there is no check right after the window opens, as its first load brought the comments. The route reads the page first and checks its current parent, like the content route, so a doc, a project or a page moved out of Tasks never has its comments read; then one `comments.list` request (up to 5 for a task with more than 100 comments). Both go through the same deadline and 429 pause as every other request, and stop when the window closes (as all of a body read's requests do). An answer older than one already shown is dropped, and one that brings nothing new keeps the same content object. Each open window costs 2 requests per focus check, plus body reads of 3 requests or more each (see "Reading a task's page"): one per change to its task, one more when the 2-minute read is due, and up to 2 retries when Notion fails a nested read (3 partial reads in a row at most). Known gap: Last edited is a local time without its offset, so in the hour repeated when daylight saving time ends (once a year, at night), an edit can go unseen until the next one.
- **Tracked time** (`useTaskTimeLog`): adding a Time log entry doesn't change the task's Last edited (checked on 130 tasks on 9 Dec 2026: 12 were last edited before their newest entry), so "changed since" doesn't see a new total. It shows up at the next full read (the first check once the last full read is more than 5 minutes old, so an idle window waits for the next focus), unless the task was edited at about the same time. The Time log panel loads its entries each time it opens, and again when the task's total changes while it is open (in a hidden tab, once the tab is visible again); while it reloads, the entries on screen stay, and a failed reload keeps them with a note and Try again. Decided on 9 Dec 2026: no extra query per check for this.

## Settings kept in the browser

The theme (`components/ThemeToggle.tsx`) and the sidebar's width (`components/dashboard/SidebarResizer.tsx`) are kept in `localStorage`, per browser. Each has a small script in `<head>` (`lib/theme.ts`, `lib/sidebar.ts`) that applies it before the first paint, so a reload shows no flash or layout jump. The CSP allows the two scripts by their hashes (`lib/security.ts`): change a script's text and its hash changes with it, and `test/security-smoke.sh` counts them.

The sidebar's width is the CSS variable `--sidebar-width` (default in `app/globals.css`), read by the sidebar's `md:w-(--sidebar-width)` class. The scripts set it through `element.style` (CSSOM), which the CSP allows; a `style` attribute in the HTML would be blocked. Drag the separator, or focus it and use ←/→ (16 px), Home and End; double-click resets it. Between 192 and 400 px, on wide screens only.

The sidebar's stage filter (`components/dashboard/StageFilter.tsx`, rules in `lib/data/stage-filter.ts`) is kept in `localStorage` too, under `project-stage-filter`, but needs no head script: the server and the first browser render use the default (Active) and the saved choice applies right after. Each project has a **Stage** in Notion (Projects database, select: `active`, `backlog`, `paused`), read with the workspace query, so it costs no extra request. The filter shows one stage or All; a project without a stage counts as active. The filter is strict: a project of another stage isn't listed even while its page is open, and nothing is highlighted until you pick a project in the list or switch the filter to its stage. A new stage in Notion needs one line in `STAGES` (`lib/data/types.ts`).

The open tabs are kept in `localStorage` too, under `open-tabs`, without a head script: see "Tabs".

## Known limitations (R0.0)

- The dashboard UI is a prototype with made-up data; only the home page reads Notion (the latest edited task).
- macOS only: the token is read from the macOS Keychain.
- Read-only: no editing, search or keyboard shortcuts yet.
- Content-Security-Policy: inline `style` attributes are still allowed, and Next.js's built-in 500 page loses its dark-mode styling (own error pages come in R0.1).
- No static export yet (`proxy.ts` and per-request rendering need a server), so no hosted demo.

## Licence

Scorcio (this repo) is licensed under the [Functional Source License, Version 1.1, ALv2 Future License](LICENSE.md) (FSL-1.1-ALv2), from [fsl.software](https://fsl.software). You may use, copy, change and share it for any purpose except a Competing Use: offering it, or something with the same or very similar features, in a commercial product or service. Using it at work to see your own Notion workspace is allowed. Two years after each version is released, that version is also available under the Apache License 2.0.

Copyright 2026 Elisa Battistoni.

- The fonts in `site/fonts/` and `app/fonts/` (Sora 600, latin, copied from the Fontsource package `@fontsource/sora` 5.3.0 as a file, not a dependency) keep their own licence, the SIL Open Font License 1.1 (the `*-OFL.txt` file next to each font). npm dependencies keep their own licences (e.g. `@notionhq/client`, MIT).
- Notion is a trademark of Notion Labs, Inc. Scorcio works with Notion through its public API and is not affiliated with, endorsed or sponsored by Notion Labs. Each user connects it with their own Notion integration token, under Notion's own terms.
- Pull requests from outside the project aren't accepted for now, so the code keeps a single copyright holder.
