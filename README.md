# notion-dashboard

A local dashboard on top of Notion (Work Hub): projects, tasks, comments and docs, with live updates while Claude Code and Codex sessions change the data.

- Stack: Next.js (App Router) + TypeScript; route handlers are the local backend.
- Notion is the only database. The Notion token stays server-side and is read from the macOS Keychain (service `notion-dashboard`), never from `.env` files.

Work in progress (R0.0).
