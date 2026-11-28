// R0.0 throwaway test of the Notion API behaviour the dashboard relies on.
// Run (Node >= 22.18, which strips TypeScript types by default):
//   node test.ts <read|comments-write|comment-inline|comments-read|change|status-noop>
// The token is read from the macOS Keychain and kept in memory only. Nothing here prints it.
import { execFileSync } from "node:child_process";
// The SDK is CommonJS: Node 22/24 can't detect its named exports, so import the default and destructure.
import notionClient from "@notionhq/client";
const { Client, isFullBlock, isFullPage } = notionClient;

const NOTION_VERSION = "2026-03-11";
const PROJECTS_DS = "425542b5-bc6e-81a0-8656-000b3f3bb4e5";
const TASKS_DS = "425542b5-bc6e-8186-a312-000b31c26489";
const PROJECT_PAGE = "425542b5bc6e81c8aeb4e7a2afb1e571"; // Notion Dashboard
const TEST_TASK = "425542b5bc6e81c0bf99c430f6bc253e"; // Test the Notion API for the dashboard

function readToken(): string {
  return execFileSync(
    "security",
    ["find-generic-password", "-s", "notion-dashboard", "-a", process.env.USER ?? "", "-w"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
  ).trim();
}

type Call = { method: string; path: string; status: number; ms: number; rateHeaders: string[] };
const calls: Call[] = [];

// Wraps fetch to record status, timing and any rate-limit headers. Never touches request headers.
const recordingFetch: typeof fetch = async (input, init) => {
  const started = performance.now();
  const res = await fetch(input, init);
  const url = new URL(String(input));
  calls.push({
    method: init?.method ?? "GET",
    path: url.pathname,
    status: res.status,
    ms: Math.round(performance.now() - started),
    rateHeaders: [...res.headers].filter(([k]) => /rate|retry/i.test(k)).map(([k, v]) => `${k}: ${v}`),
  });
  return res;
};

const notion = new Client({ auth: readToken(), notionVersion: NOTION_VERSION, fetch: recordingFetch });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const short = (s: string, n = 70) => (s.length > n ? s.slice(0, n) + "…" : s);
const plain = (rt: Array<{ plain_text: string }>) => rt.map((t) => t.plain_text).join("");

async function pageLastEdited(id: string): Promise<string> {
  const p = await notion.pages.retrieve({ page_id: id });
  return isFullPage(p) ? p.last_edited_time : "?";
}

const minuteStart = (d = new Date()) => Math.floor(d.getTime() / 60000) * 60000;

// last_edited_time is rounded down to the minute: a "before" value from the current minute could
// hide a real edit. Only measure from a baseline that is in an earlier minute.
async function earlierMinuteBaseline(id: string): Promise<string> {
  const before = await pageLastEdited(id);
  if (new Date(before).getTime() >= minuteStart()) throw new Error("page already edited this minute: wait a minute and run again");
  return before;
}

async function queryAll(dataSourceId: string, pageSize: number) {
  const rows: any[] = [];
  let cursor: string | undefined;
  let requests = 0;
  const started = performance.now();
  do {
    const res = await notion.dataSources.query({ data_source_id: dataSourceId, page_size: pageSize, start_cursor: cursor });
    requests++;
    rows.push(...res.results);
    cursor = res.has_more ? (res.next_cursor ?? undefined) : undefined;
  } while (cursor);
  return { rows, requests, ms: Math.round(performance.now() - started) };
}

async function read() {
  const me = await notion.users.me({});
  console.log(`Bot: ${me.name} (${me.type})`);

  const ds = await notion.dataSources.retrieve({ data_source_id: TASKS_DS });
  console.log("\nTasks properties (name → type):");
  for (const [name, p] of Object.entries((ds as any).properties)) console.log(`  ${name} → ${(p as any).type}`);

  const projects = await queryAll(PROJECTS_DS, 2);
  console.log(`\nProjects: ${projects.rows.length} rows in ${projects.requests} requests (page_size 2), ${projects.ms} ms`);
  const tasks = await queryAll(TASKS_DS, 100);
  console.log(`Tasks: ${tasks.rows.length} rows in ${tasks.requests} requests (page_size 100), ${tasks.ms} ms`);

  const stamps = tasks.rows.map((r) => r.last_edited_time as string);
  const nonZeroSeconds = stamps.filter((s) => !/:00\.000Z$/.test(s)).length;
  console.log(`last_edited_time with seconds ≠ 00.000: ${nonZeroSeconds}/${stamps.length} (sample: ${stamps.slice(0, 3).join(", ")})`);

  const truncatedRelations = tasks.rows.flatMap((r) =>
    Object.entries(r.properties).filter(([, p]: any) => p.type === "relation" && p.has_more).map(([n]) => `${r.id}:${n}`),
  );
  console.log(`Relation properties with has_more=true (over 25 links): ${truncatedRelations.length}`);

  const test = tasks.rows.find((r) => r.id.replaceAll("-", "") === TEST_TASK);
  if (test) {
    console.log("\nShapes on the API test task:");
    for (const n of ["Status", "Start", "Release", "Project", "Branch"]) console.log(`  ${n}: ${JSON.stringify(test.properties[n]).slice(0, 220)}`);
  }

  const children = await notion.blocks.children.list({ block_id: PROJECT_PAGE, page_size: 100 });
  console.log("\nNotion Dashboard project page, child pages/databases:");
  for (const b of children.results)
    if (isFullBlock(b) && (b.type === "child_page" || b.type === "child_database"))
      console.log(`  ${b.type}: ${b.type === "child_page" ? b.child_page.title : b.child_database.title}`);
}

async function commentsWrite() {
  const before = await earlierMinuteBaseline(TEST_TASK);
  const a = await notion.comments.create({
    parent: { page_id: TEST_TASK },
    rich_text: [{ text: { content: "API test 1/3: top-level comment from the Notion Dashboard connection. Elisa resolves this one in the UI." } }],
  });
  const b = await notion.comments.create({
    parent: { page_id: TEST_TASK },
    rich_text: [{ text: { content: "API test 2/3: top-level comment that gets a reply." } }],
  });
  const reply = await notion.comments.create({
    discussion_id: (b as any).discussion_id,
    rich_text: [{ text: { content: "API test 3/3: reply in the same discussion as 2/3." } }],
  });
  await sleep(5000); // give a possible timestamp update time to show
  const after = await pageLastEdited(TEST_TASK);
  console.log(`Created comments: ${a.id}, ${b.id}, reply ${reply.id}`);
  console.log(`Page last_edited_time before/after comments: ${before} → ${after} (${before === after ? "unchanged" : "changed"})`);
}

async function doneWhenBlockId(): Promise<string> {
  const blocks = await notion.blocks.children.list({ block_id: TEST_TASK, page_size: 100 });
  const b = blocks.results.find((b) => isFullBlock(b) && b.type === "paragraph" && plain(b.paragraph.rich_text).startsWith("Done when"));
  if (!b) throw new Error('"Done when" paragraph not found');
  return b.id;
}

async function commentInline() {
  const blockId = await doneWhenBlockId();
  const before = await earlierMinuteBaseline(TEST_TASK);
  const c = await notion.comments.create({
    parent: { block_id: blockId },
    rich_text: [{ text: { content: "API test 4/4: comment anchored to this line. Elisa resolves this one in the UI." } }],
  });
  await sleep(5000); // give a possible timestamp update time to show
  const after = await pageLastEdited(TEST_TASK);
  console.log(`Created block comment ${c.id} in discussion ${(c as any).discussion_id}`);
  console.log(`Page last_edited_time before/after: ${before} → ${after} (${before === after ? "unchanged" : "changed"})`);
}

async function listComments(blockId: string) {
  const all: any[] = [];
  let cursor: string | undefined;
  do {
    const res = await notion.comments.list({ block_id: blockId, page_size: 100, start_cursor: cursor });
    all.push(...res.results);
    cursor = res.has_more ? (res.next_cursor ?? undefined) : undefined;
  } while (cursor);
  return all;
}

async function commentsRead() {
  const onPage = await listComments(TEST_TASK);
  const onBlock = await listComments(await doneWhenBlockId());
  console.log(`List by page id: ${onPage.length} comments · list by "Done when" block id: ${onBlock.length}`);
  const all = [...onPage, ...onBlock];

  const names = new Map<string, string>();
  for (const id of new Set(all.map((c) => c.created_by.id))) {
    try {
      const u: any = await notion.users.retrieve({ user_id: id });
      names.set(id, `${u.name ?? "?"} (${u.type})`);
    } catch (e: any) {
      names.set(id, `unreadable: ${e.code ?? e.message}`);
    }
  }
  console.log(`${all.length} comments returned:`);
  for (const c of all)
    console.log(
      `  discussion ${c.discussion_id.slice(-6)} · ${c.created_time} · by ${names.get(c.created_by.id)} · parent ${c.parent.type} · "${short(plain(c.rich_text))}"` +
        (c.display_name ? ` · display_name ${JSON.stringify(c.display_name)}` : ""),
    );
  console.log(`Fields on a comment: ${Object.keys(all[0] ?? {}).join(", ")}`);
}

async function change() {
  // 1) Tick a checkbox in the page body (a block edit), then see how fast a last_edited_time query finds the page.
  const blocks = await notion.blocks.children.list({ block_id: TEST_TASK, page_size: 100 });
  const todo = blocks.results.find(
    (b) => isFullBlock(b) && b.type === "to_do" && plain(b.to_do.rich_text).startsWith("Create a Notion internal integration"),
  );
  if (!todo || !isFullBlock(todo) || todo.type !== "to_do") throw new Error("checkbox not found");
  // The measurement is only valid if the tick is a real change and the page was not already
  // edited in the current minute (last_edited_time is minute-rounded, so the query would
  // match the old version and report the change as visible immediately).
  if (todo.to_do.checked) throw new Error("checkbox already ticked: the edit would change nothing, so there is nothing to measure");
  const l0 = await earlierMinuteBaseline(TEST_TASK);

  // The clock starts when the edit is sent; polling starts right after the edit is acknowledged.
  const editSentAt = new Date();
  const editSent = performance.now();
  await notion.blocks.update({ block_id: todo.id, to_do: { checked: true } });
  const ackMs = Math.round(performance.now() - editSent);
  const since = new Date(minuteStart(editSentAt)).toISOString();

  // Poll until the page shows up or the time budget (counted from the edit) runs out.
  const BUDGET_MS = 60_000;
  const deadline = editSent + BUDGET_MS;
  let foundAfterMs: number | null = null;
  let queries = 0;
  while (foundAfterMs === null && performance.now() < deadline) {
    // follow next_cursor: the page may not be in the first 100 results
    let cursor: string | undefined;
    do {
      const res = await notion.dataSources.query({
        data_source_id: TASKS_DS,
        filter: { timestamp: "last_edited_time", last_edited_time: { on_or_after: since } },
        page_size: 100,
        start_cursor: cursor,
      });
      queries++;
      if (res.results.some((r) => r.id.replaceAll("-", "") === TEST_TASK)) {
        foundAfterMs = Math.round(performance.now() - editSent); // captured at the matching response
        break;
      }
      cursor = res.has_more && performance.now() < deadline ? (res.next_cursor ?? undefined) : undefined;
    } while (cursor);
    if (foundAfterMs === null) await sleep(Math.max(0, Math.min(2000, deadline - performance.now())));
  }
  const elapsedMs = Math.round(performance.now() - editSent);

  console.log(`Checkbox ticked at ${editSentAt.toISOString()} (acknowledged after ${ackMs} ms)`);
  if (foundAfterMs !== null)
    console.log(`"Changed since ${since}" query returned the page ${foundAfterMs} ms after the edit was sent (${queries} queries)`);
  else {
    console.log(`INCONCLUSIVE: the page was not returned within ${elapsedMs} ms (budget ${BUDGET_MS} ms, ${queries} queries)`);
    process.exitCode = 2;
  }
  // Diagnostic only: a failure here must not hide the result above.
  try {
    console.log(`Page last_edited_time ${l0} → ${await pageLastEdited(TEST_TASK)}`);
  } catch (e: any) {
    console.log(`(could not read last_edited_time afterwards: ${e.code ?? e.message})`);
  }
}

// Write Status with the value it already has, and see whether a no-op write bumps last_edited_time.
async function statusNoop() {
  const current = await notion.pages.retrieve({ page_id: TEST_TASK });
  if (!isFullPage(current)) throw new Error("could not read the page");
  const l0 = current.last_edited_time;
  if (new Date(l0).getTime() >= minuteStart()) throw new Error("page already edited this minute: wait a minute and run again");
  const currentStatus: string | undefined = (current.properties as any).Status?.status?.name;
  if (!currentStatus) throw new Error("could not read the current Status");
  await notion.pages.update({ page_id: TEST_TASK, properties: { Status: { status: { name: currentStatus } } } as any });
  await sleep(5000); // give a possible timestamp update time to show
  const page = await notion.pages.retrieve({ page_id: TEST_TASK });
  const l1 = isFullPage(page) ? page.last_edited_time : "?";
  const status = isFullPage(page) ? (page.properties as any).Status : undefined;
  console.log(
    `No-op Status write (${JSON.stringify(currentStatus)} → same): last_edited_time ${l0} → ${l1} (${l0 === l1 ? "unchanged" : "changed"}); read back: ${JSON.stringify(status?.status?.name)}`,
  );
}

const phases: Record<string, () => Promise<void>> = {
  read,
  "comments-write": commentsWrite,
  "comment-inline": commentInline,
  "comments-read": commentsRead,
  change,
  "status-noop": statusNoop,
};
const phase = process.argv[2] ?? "";
if (!phases[phase]) {
  console.error(`Usage: node test.ts <${Object.keys(phases).join("|")}>`);
  process.exit(1);
}
try {
  await phases[phase]();
} catch (e: any) {
  console.error(`Error: ${e.code ?? ""} ${e.status ?? ""} ${e.message}`);
  process.exitCode = 1;
} finally {
  const rate = [...new Set(calls.flatMap((c) => c.rateHeaders))];
  const statuses = calls.reduce<Record<number, number>>((m, c) => ((m[c.status] = (m[c.status] ?? 0) + 1), m), {});
  const avg = calls.length ? Math.round(calls.reduce((s, c) => s + c.ms, 0) / calls.length) : 0;
  console.log(`\n[${calls.length} HTTP calls, statuses ${JSON.stringify(statuses)}, avg ${avg} ms; rate/retry headers seen: ${rate.length ? rate.join("; ") : "none"}]`);
}
