# notion-comments-count

One-off scripts for moving old long page-level comments of Work Hub tasks into the task pages
("Where it stands" and "Decisions" notes below a divider). Standalone Node package, not part of the
app's checks. Node >= 22.18 (runs the `.ts` files directly). It holds code only: no Notion content.

## Setup

```
cd scripts/notion-comments-count
npm ci --ignore-scripts
node --test count.test.ts
```

The Notion token comes from the macOS Keychain (service `scorcio`, account = your user name) and stays in
memory. Never put it in a file or print it. Requests are throttled to about 3 per second.

## Commands

Run from this folder. `<dir>` is a backup folder **outside any repo**: backups hold real Notion text
(files are written owner-only, mode 0600).

| Command | What it does |
| --- | --- |
| `node count.ts` | Read-only. Table of comments per project and status, and how many are over 300, 600 and 1000 characters. `Status:` comments are skipped. |
| `node migrate.ts select <dir> <n>` | The next `n` tasks with a long comment (over 300 characters) and no backup in `<dir>`, in this order: todo, merged, done, released, retired, in progress. |
| `node migrate.ts backup <dir> <pageId...>` | Saves every page-level comment of each task to `<dir>/<pageId>.json` (exact) and `<pageId>.md` (readable). Changes nothing in Notion. |
| `node migrate.ts write <proposal.md>` | Appends the approved notes to each page, below a divider. Skips a page that already has a "Where it stands" heading. Never edits existing blocks. |
| `node migrate.ts delete <dir>/<pageId>.json` | Deletes the comments marked "to migrate" in that backup. Refuses a page without notes. Skips a comment that changed since the backup. Never deletes `Status:` comments. |
| `node migrate.ts leftovers <dir>` | Writes `<dir>/still-in-notion.md`: migrated comments still in Notion (task link, date, how each starts, link), to delete by hand. |

### Proposal file (input of `write`)

```
=== <36-character page id> | <task title>
---

## Where it stands

Text. **bold**, `code` and {{mention:<36-character page id>|label}} work. No backticks inside **bold**.

## Decisions

- **6 Dec 2026 · Short title.** Reason.
```

Block markdown: `---` (divider), `## ` (heading), `- ` (bullet), anything else is a paragraph.

## Order of a migration batch

1. `select`, then `backup` the chosen ids.
2. Read the `.md` backups and write the proposal file; the owner of the notes reviews it and says go.
3. `write`, then `delete` for each backed-up task, then add one comment per task
   (`Notes updated: older long comments condensed into Where it stands and Decisions`), then `leftovers`.

## Who can delete comments (finding, 6 Dec 2026)

The Notion API only lets an integration delete comments **it wrote itself**. Comments written through the
Notion connector (Claude and Codex sessions) answer `object_not_found`, and the connector's own
delete-comment tool needs a Business plan. So most migrated comments stay in Notion: `delete` reports them
as "not deletable" and `leftovers` lists them for deleting by hand. Keep the backup folder: it is the only
full copy of those comments.
