// Backup and delete step of the comment migration (the condensed notes are written separately).
// Node >= 22.18.
//
//   node migrate.ts backup <dir> <pageId...>   saves every page-level comment of each task to <dir>/<pageId>.json
//                                              and a readable <pageId>.md (owner-only files); changes nothing in Notion
//   node migrate.ts write <proposal.md>        appends the approved notes (blocks "=== <pageId> | title") to each page,
//                                              below a divider; skips a page that already has "Where it stands"
//   node migrate.ts leftovers <dir>           writes <dir>/still-in-notion.md: migrated comments still in Notion, with
//                                              task link, date, how each starts and a link to it (delete by hand)
//   node migrate.ts delete <dir>/<pageId>.json deletes only the comments marked "migrate" in that backup, after
//                                              checking each still exists with the same text, and only if the page has
//                                              its notes; comments the integration didn't write are left; Status: never
//
// Keep <dir> outside any repo: the backups hold real Notion content. The token is read from the
// macOS Keychain and kept in memory only.
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import notionClient from "@notionhq/client";
import { backupToMarkdown, deleteMigrated, hasNotes, leftovers, parseProposal, snapshotTask, writeNotes, type Backup } from "./lib.ts";
const { Client } = notionClient;

const MIN_INTERVAL_MS = 350; // stay under ~3 requests/s
let lastCall = 0;
let callCount = 0;
const throttledFetch: typeof fetch = async (input, init) => {
  const wait = lastCall + MIN_INTERVAL_MS - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastCall = Date.now();
  callCount++;
  return fetch(input, init);
};

function client() {
  const token = execFileSync(
    "security",
    ["find-generic-password", "-s", "scorcio", "-a", process.env.USER ?? "", "-w"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
  ).trim();
  return new Client({ auth: token, notionVersion: "2026-03-11", fetch: throttledFetch });
}

function writePrivate(path: string, data: string) {
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, data, { mode: 0o600 });
  renameSync(tmp, path);
}

const [mode, ...rest] = process.argv.slice(2);
try {
  if (mode === "backup" && rest.length >= 2) {
    const [dir, ...ids] = rest;
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
    const notion = client();
    for (const id of ids) {
      const page: any = await notion.pages.retrieve({ page_id: id });
      const b = await snapshotTask(notion, page);
      writePrivate(join(dir, `${b.pageId}.json`), JSON.stringify(b, null, 2));
      writePrivate(join(dir, `${b.pageId}.md`), backupToMarkdown(b));
      console.log(`${b.pageId}: ${b.comments.length} comments, ${b.comments.filter((c) => c.migrate).length} to migrate`);
    }
  } else if (mode === "write" && rest.length === 1) {
    const notion = client();
    for (const t of parseProposal(readFileSync(rest[0], "utf8"))) {
      console.log(`${t.pageId}: ${await writeNotes(notion, t)}`);
    }
  } else if (mode === "leftovers" && rest.length === 1) {
    // Writes <dir>/still-in-notion.md: migrated comments that are still in Notion (to delete by hand).
    const dir = rest[0];
    const notion = client();
    const out = ["# Migrated comments still in Notion", "", `Made ${new Date().toISOString()}. Full texts are in the <pageId>.md files of this folder.`, ""];
    let total = 0;
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".json")).sort()) {
      const b: Backup = JSON.parse(readFileSync(join(dir, f), "utf8"));
      if (!(await hasNotes(notion, b.pageId))) continue; // notes not written yet: not a leftover
      const lines = await leftovers(notion, b);
      if (!lines.length) continue;
      total += lines.length;
      out.push(`## ${b.name}`, `[task](https://app.notion.com/p/${b.pageId.replace(/-/g, "")}) · backup: ${b.pageId}.md`, "", ...lines, "");
    }
    writePrivate(join(dir, "still-in-notion.md"), out.join("\n"));
    console.log(`${total} migrated comments still in Notion, listed in ${join(dir, "still-in-notion.md")}`);
  } else if (mode === "delete" && rest.length === 1) {
    const b: Backup = JSON.parse(readFileSync(rest[0], "utf8"));
    const notion = client();
    if (!(await hasNotes(notion, b.pageId))) throw new Error(`${b.pageId}: no "Where it stands" notes on the page yet, nothing deleted`);
    const { deleted, skipped, notOwned } = await deleteMigrated(notion, b);
    console.log(`${b.pageId}: deleted ${deleted.length}, skipped ${skipped.length}, not deletable (written by you): ${notOwned.length}`);
  } else {
    console.error("Usage: node migrate.ts backup <dir> <pageId...> | node migrate.ts delete <backup.json>");
    process.exitCode = 1;
  }
  console.log(`API calls: ${callCount}`);
} catch (e: any) {
  console.error(`Error: ${e.code ?? ""} ${e.status ?? ""} ${e.message} (API calls so far: ${callCount})`);
  process.exitCode = 1;
}
