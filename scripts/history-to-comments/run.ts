// One-time conversion of the "History" sections (migrated from ClickUp) into native page comments.
// Node >= 22.18 (strips TypeScript types by default).
//
//   node run.ts preview <plan.json>   reads only; writes the plan and a readable preview (<plan>.md)
//   node --test run.test.ts           tests against a fake Notion (no network, no token)
//
// `apply` (create the comments, then delete the History sections) is DISABLED: the conversion ran once
// on 27 Nov 2026 (86 comments on 37 tasks, 303 blocks deleted, verified) and must not run again.
// Its logic stays in lib.ts with its tests, as a record. Known open review findings about re-running
// it (notion-dashboard PR #2, third review round) were not fixed, because it can no longer run.
//
// Each History entry starts with a paragraph that holds only a (bold) date mention; it becomes one
// page-level comment whose first line is that date. Rich text (links, bold, code, mentions) is copied
// as-is. Lists become lines starting with "– ", because comments only support inline formatting.
// The token is read from the macOS Keychain and kept in memory only.
import { execFileSync } from "node:child_process";
// The SDK is CommonJS: Node 22/24 can't detect its named exports, so import the default and destructure.
import notionClient from "@notionhq/client";
import { checkPlanPath, planTask, richToText, writePrivate, type TaskPlan } from "./lib.ts";
const { Client, isFullPage } = notionClient;

const TASKS_DS = "425542b5-bc6e-8186-a312-000b31c26489";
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
    ["find-generic-password", "-s", "notion-dashboard", "-a", process.env.USER ?? "", "-w"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
  ).trim();
  return new Client({ auth: token, notionVersion: "2026-03-11", fetch: throttledFetch });
}

async function preview(planPath: string) {
  const paths = checkPlanPath(planPath);
  const notion = client();
  const pages: any[] = [];
  let cursor: string | undefined;
  do {
    const res = await notion.dataSources.query({ data_source_id: TASKS_DS, page_size: 100, start_cursor: cursor });
    pages.push(...res.results.filter(isFullPage));
    cursor = res.has_more ? (res.next_cursor ?? undefined) : undefined;
  } while (cursor);

  const plan: TaskPlan[] = [];
  for (const p of pages) {
    const t = await planTask(notion, p);
    if (t) plan.push(t);
  }
  writePrivate(planPath, JSON.stringify(plan, null, 2));

  const md = plan.flatMap((t) => [
    `## ${t.name}`,
    `${t.url} · ${t.entries.length} entries · existing comments: ${t.existingComments} · blocks to delete: ${t.sectionBlocks.length}`,
    ...t.flags.map((f) => `⚠️ ${f}`),
    ...t.entries.map((e, i) => `\n### ${i + 1}. ${e.date}\n\n${richToText(e.richText)}`),
    "",
  ]);
  writePrivate(paths.md, md.join("\n"));

  const total = plan.reduce((s, t) => s + t.entries.length, 0);
  console.log(`Tasks scanned: ${pages.length}. With a History section: ${plan.length}. Entries: ${total}.`);
  console.log(`Blocks to delete: ${plan.reduce((s, t) => s + t.sectionBlocks.length, 0)}.`);
  console.log(`Tasks with existing comments: ${plan.filter((t) => t.existingComments > 0).map((t) => `${t.name} (${t.existingComments})`).join("; ") || "none"}`);
  const flagged = plan.filter((t) => t.flags.length);
  console.log(`Tasks with warnings: ${flagged.length}`);
  for (const t of flagged) console.log(`  ${t.name}: ${t.flags.join(" | ")}`);
  console.log(`API calls: ${callCount}`);
}

const APPLY_DISABLED =
  "apply is disabled: this one-time conversion ran on 27 Nov 2026 (86 comments on 37 tasks, 303 blocks deleted) " +
  "and must not run again. See the header of run.ts.";

const [mode, planPath] = process.argv.slice(2);
if (mode === "apply") {
  console.error(APPLY_DISABLED);
  process.exit(1);
}
if (!planPath || mode !== "preview") {
  console.error("Usage: node run.ts preview <plan.json>");
  process.exit(1);
}
try {
  checkPlanPath(planPath); // before any work
  await preview(planPath);
} catch (e: any) {
  console.error(`Error: ${e.code ?? ""} ${e.status ?? ""} ${e.message} (API calls so far: ${callCount})`);
  process.exitCode = 1;
}
