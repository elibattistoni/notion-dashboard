# Changelog

## R0.0: design and proof of concept (`v0.0.0`, 28 Nov 2026)

Goal: know exactly what to build and that the Notion API supports it, with the data in its final shape.

### What's new

- **Notion API test** (#1): reads, paging, status writes, "changed since" polling, comments and rate limits tested against Work Hub. Findings are in the project brief; for example, all 119 tasks load in 2 requests, about 0.7 s.
- **Native comments** (#2): the History sections migrated from ClickUp became 86 native Notion comments on 37 tasks (a one-time script, now disabled).
- **Repo and CI** (#3): Next.js 16, TypeScript, Tailwind, Jest; CI on every PR (format, typecheck, lint, tests, build) and a security workflow (TruffleHog, Semgrep, `npm audit`); pre-commit hook with gitleaks, ESLint and Prettier; Dependabot with a 7-day cooldown. The home page reads the latest edited task from Notion, with the token from the macOS Keychain.
- **Clickable UI prototype** (#7): dashboard, project list and task window under `/prototype`, with made-up data. Approved after 5 review rounds.
- **Request boundary** (#8): the server answers only `127.0.0.1:4310` / `localhost:4310` (403 otherwise, against DNS rebinding) and sends a nonce-based Content-Security-Policy and other security headers; a smoke check on the build runs in CI.
- Outside the repo: the feature list is approved, and the docs moved into a Documents database in Notion.

### Known limitations

See [Known limitations (R0.0)](README.md#known-limitations-r00) in the README.

### What's next: R0.1, read-only dashboard

The prototype's screens on real Notion data: browse projects and tasks, open a task with its description, comments and docs, and see changes made in Notion or by an agent within about 30 s, without reloading.
