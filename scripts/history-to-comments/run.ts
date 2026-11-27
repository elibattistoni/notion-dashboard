// One-time conversion of the "History" sections (migrated from ClickUp) into native page comments.
// Node >= 22.18 (strips TypeScript types by default).
//
//   node run.ts preview <plan.json>    reads only; writes the plan and a readable preview next to it
//   node run.ts apply   <plan.json>    per task: creates the comments, verifies them, then deletes the section
//
// Each History entry starts with a paragraph that holds only a (bold) date mention; it becomes one
// page-level comment whose first line is that date. Rich text (links, bold, code, mentions) is copied
// as-is. Lists become lines starting with "– ", because comments only support inline formatting.
// Progress is saved after every write (<plan>.progress.json), so a re-run resumes without duplicates.
// The token is read from the macOS Keychain and kept in memory only.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
// The SDK is CommonJS: Node 22/24 can't detect its named exports, so import the default and destructure.
import notionClient from "@notionhq/client";
const { Client, isFullBlock, isFullPage } = notionClient;

const TASKS_DS = "425542b5-bc6e-8186-a312-000b31c26489";
const MIN_INTERVAL_MS = 350; // stay under ~3 requests/s

const token = execFileSync(
  "security",
  ["find-generic-password", "-s", "notion-dashboard", "-a", process.env.USER ?? "", "-w"],
  { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
).trim();

let lastCall = 0;
let callCount = 0;
const throttledFetch: typeof fetch = async (input, init) => {
  const wait = lastCall + MIN_INTERVAL_MS - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastCall = Date.now();
  callCount++;
  return fetch(input, init);
};
const notion = new Client({ auth: token, notionVersion: "2026-03-11", fetch: throttledFetch });

type RT = any; // rich text item (request shape)
type Entry = { date: string; richText: RT[] };
type TaskPlan = {
  id: string;
  name: string;
  url: string;
  lastEdited: string;
  existingComments: number;
  sectionBlockIds: string[]; // heading + every top-level block of the section
  entries: Entry[];
  flags: string[];
};
type Progress = Record<string, { created: string[]; deleted: boolean; deletedBlocks?: string[] }>;

const plain = (rt: any[]) => rt.map((t) => t.plain_text).join("");
const nl = (): RT => ({ type: "text", text: { content: "\n" } });
const txt = (content: string): RT => ({ type: "text", text: { content } });

async function listChildren(blockId: string) {
  const out: any[] = [];
  let cursor: string | undefined;
  do {
    const res = await notion.blocks.children.list({ block_id: blockId, page_size: 100, start_cursor: cursor });
    out.push(...res.results.filter(isFullBlock));
    cursor = res.has_more ? (res.next_cursor ?? undefined) : undefined;
  } while (cursor);
  return out;
}

// Response rich text → request rich text. Unknown mention types fall back to their plain text.
function toRequest(rt: any[], flags: string[]): RT[] {
  const out: RT[] = [];
  for (const t of rt) {
    const annotations = t.annotations;
    if (t.type === "text") {
      for (let i = 0; i < t.text.content.length; i += 2000)
        out.push({ type: "text", text: { content: t.text.content.slice(i, i + 2000), link: t.text.link }, annotations });
    } else if (t.type === "mention") {
      const m = t.mention;
      const mention =
        m.type === "date" ? { date: m.date }
        : m.type === "page" ? { page: { id: m.page.id } }
        : m.type === "database" ? { database: { id: m.database.id } }
        : m.type === "user" ? { user: { id: m.user.id } }
        : null;
      if (mention) out.push({ type: "mention", mention, annotations });
      else {
        flags.push(`mention type "${m.type}" copied as plain text: "${t.plain_text}"`);
        out.push({ type: "text", text: { content: t.plain_text, link: t.href ? { url: t.href } : null }, annotations });
      }
    } else if (t.type === "equation") {
      out.push({ type: "equation", equation: { expression: t.equation.expression }, annotations });
    }
  }
  return out;
}

// Merge neighbouring plain-text items with the same formatting and link (comments allow 100 items).
function merge(items: RT[]): RT[] {
  const out: RT[] = [];
  for (const it of items) {
    const prev = out[out.length - 1];
    const same =
      prev && prev.type === "text" && it.type === "text" &&
      JSON.stringify(prev.annotations ?? null) === JSON.stringify(it.annotations ?? null) &&
      JSON.stringify(prev.text.link ?? null) === JSON.stringify(it.text.link ?? null) &&
      prev.text.content.length + it.text.content.length <= 2000;
    if (same) prev.text = { ...prev.text, content: prev.text.content + it.text.content };
    else out.push(structuredClone(it));
  }
  return out;
}

const isDateLine = (b: any) => {
  if (b.type !== "paragraph") return false;
  const items = b.paragraph.rich_text.filter((t: any) => !(t.type === "text" && t.plain_text.trim() === ""));
  return items.length === 1 && items[0].type === "mention" && items[0].mention.type === "date";
};

// One block (and its children) → lines of rich text.
async function blockLines(b: any, indent: string, flags: string[]): Promise<{ lines: RT[][]; list: boolean }> {
  const lines: RT[][] = [];
  let list = false;
  const t = b.type;
  if (t === "paragraph") {
    if (plain(b.paragraph.rich_text).trim() !== "") lines.push([txt(indent), ...toRequest(b.paragraph.rich_text, flags)]);
  } else if (t === "bulleted_list_item" || t === "numbered_list_item" || t === "to_do") {
    list = true;
    const prefix = t === "to_do" ? (b.to_do.checked ? "☑ " : "☐ ") : "– ";
    lines.push([txt(indent + prefix), ...toRequest(b[t].rich_text, flags)]);
  } else if (t === "quote") {
    lines.push([txt(indent + "“"), ...toRequest(b.quote.rich_text, flags), txt("”")]);
  } else if (t === "code") {
    // split into items of at most 2000 characters (the API limit per rich text item)
    const code = indent + plain(b.code.rich_text);
    const line: RT[] = [];
    for (let i = 0; i < code.length; i += 2000) line.push({ type: "text", text: { content: code.slice(i, i + 2000) }, annotations: { code: true } });
    lines.push(line);
  } else if (t === "table") {
    // a table becomes one line per row, cells separated by " | "
    for (const row of await listChildren(b.id)) {
      if (row.type !== "table_row") continue;
      const line: RT[] = [txt(indent)];
      row.table_row.cells.forEach((cell: any[], i: number) => {
        if (i > 0) line.push(txt(" | "));
        line.push(...toRequest(cell, flags));
      });
      lines.push(line);
    }
    return { lines, list: true };
  } else if (t !== "divider") {
    flags.push(`block type "${t}" not converted`);
  }
  if (b.has_children && t !== "child_page" && t !== "child_database") {
    for (const c of await listChildren(b.id)) lines.push(...(await blockLines(c, indent + "    ", flags)).lines);
  }
  return { lines, list };
}

async function planTask(page: any): Promise<TaskPlan | null> {
  const blocks = await listChildren(page.id);
  const h = blocks.findIndex((b) => b.type?.startsWith("heading_") && plain(b[b.type].rich_text).trim() === "History");
  if (h === -1) return null;
  const level = Number(blocks[h].type.slice(-1));
  let end = blocks.length;
  for (let i = h + 1; i < blocks.length; i++) {
    const t = blocks[i].type;
    if (t.startsWith("heading_") && Number(t.slice(-1)) <= level) { end = i; break; }
  }
  const section = blocks.slice(h + 1, end);
  const flags: string[] = [];
  if (end !== blocks.length) flags.push("History is not the last section (content after it is kept)");

  const entries: Entry[] = [];
  let current: { date: string; lines: RT[][]; prevList: boolean } | null = null;
  const flush = () => {
    if (!current) return;
    const rt: RT[] = [];
    // keep the original date as a bold first line
    rt.push({ type: "mention", mention: { date: { start: current.date } }, annotations: { bold: true } });
    for (const line of current.lines) rt.push(nl(), ...line);
    entries.push({ date: current.date, richText: merge(rt) });
  };
  for (const b of section) {
    if (isDateLine(b)) {
      flush();
      const m = b.paragraph.rich_text.find((t: any) => t.type === "mention");
      current = { date: m.mention.date.start, lines: [], prevList: false };
      continue;
    }
    if (!current) {
      if (plain(b[b.type]?.rich_text ?? []).trim() !== "" || b.type !== "paragraph") flags.push(`content before the first date: "${plain(b[b.type]?.rich_text ?? []).slice(0, 60)}"`);
      continue;
    }
    const { lines, list } = await blockLines(b, "", flags);
    if (lines.length === 0) continue;
    if (!(list && current.prevList) && current.lines.length > 0) current.lines.push([]); // blank line between paragraphs
    current.lines.push(...lines);
    current.prevList = list;
  }
  flush();

  for (let i = 1; i < entries.length; i++)
    if (entries[i].date < entries[i - 1].date) flags.push(`dates not in ascending order at entry ${i + 1}`);
  for (const [i, e] of entries.entries())
    if (e.richText.length > 100) flags.push(`entry ${i + 1} has ${e.richText.length} rich text items (limit 100)`);
  if (entries.length === 0) flags.push("History heading without dated entries");

  const comments = await notion.comments.list({ block_id: page.id, page_size: 100 });
  const titleProp: any = Object.values(page.properties).find((p: any) => p.type === "title");
  const name = plain(titleProp?.title ?? []);
  return {
    id: page.id,
    name,
    url: page.url,
    lastEdited: page.last_edited_time,
    existingComments: comments.results.length,
    sectionBlockIds: [blocks[h].id, ...section.map((b) => b.id)],
    entries,
    flags,
  };
}

const richToText = (rt: RT[]) =>
  rt.map((t) => (t.type === "mention" ? (t.mention.date ? t.mention.date.start : "@mention") : t.type === "equation" ? t.equation.expression : t.text.content)).join("");

async function preview(planPath: string) {
  const pages: any[] = [];
  let cursor: string | undefined;
  do {
    const res = await notion.dataSources.query({ data_source_id: TASKS_DS, page_size: 100, start_cursor: cursor });
    pages.push(...res.results.filter(isFullPage));
    cursor = res.has_more ? (res.next_cursor ?? undefined) : undefined;
  } while (cursor);

  const plan: TaskPlan[] = [];
  for (const p of pages) {
    const t = await planTask(p);
    if (t) plan.push(t);
  }
  writeFileSync(planPath, JSON.stringify(plan, null, 2));

  const md = plan.flatMap((t) => [
    `## ${t.name}`,
    `${t.url} · ${t.entries.length} entries · existing comments: ${t.existingComments} · blocks to delete: ${t.sectionBlockIds.length}`,
    ...t.flags.map((f) => `⚠️ ${f}`),
    ...t.entries.map((e, i) => `\n### ${i + 1}. ${e.date}\n\n${richToText(e.richText)}`),
    "",
  ]);
  writeFileSync(planPath.replace(/\.json$/, ".md"), md.join("\n"));

  const total = plan.reduce((s, t) => s + t.entries.length, 0);
  console.log(`Tasks scanned: ${pages.length}. With a History section: ${plan.length}. Entries: ${total}.`);
  console.log(`Blocks to delete: ${plan.reduce((s, t) => s + t.sectionBlockIds.length, 0)}.`);
  console.log(`Tasks with existing comments: ${plan.filter((t) => t.existingComments > 0).map((t) => `${t.name} (${t.existingComments})`).join("; ") || "none"}`);
  const flagged = plan.filter((t) => t.flags.length);
  console.log(`Tasks with warnings: ${flagged.length}`);
  for (const t of flagged) console.log(`  ${t.name}: ${t.flags.join(" | ")}`);
  console.log(`API calls: ${callCount}`);
}

async function apply(planPath: string, only?: string) {
  const all: TaskPlan[] = JSON.parse(readFileSync(planPath, "utf8"));
  const plan = only ? all.filter((t) => t.id.replaceAll("-", "") === only.replaceAll("-", "")) : all; // optional: one task id
  const progressPath = planPath.replace(/\.json$/, ".progress.json");
  const progress: Progress = existsSync(progressPath) ? JSON.parse(readFileSync(progressPath, "utf8")) : {};
  const save = () => writeFileSync(progressPath, JSON.stringify(progress, null, 2));
  let created = 0, deletedBlocks = 0, skipped = 0;

  for (const t of plan) {
    const p = (progress[t.id] ??= { created: [], deleted: false });
    p.deletedBlocks ??= [];
    if (p.deleted) continue;
    if (t.flags.length) { console.log(`SKIP (warnings): ${t.name}`); skipped++; continue; }
    // Once deletion has started, our own deletes have changed last_edited_time: resume without the check.
    if (p.deletedBlocks.length === 0) {
      const page = await notion.pages.retrieve({ page_id: t.id });
      if (!isFullPage(page) || page.last_edited_time !== t.lastEdited) {
        console.log(`SKIP (page changed since the preview): ${t.name}`); skipped++; continue;
      }
    }
    for (let i = p.created.length; i < t.entries.length; i++) {
      const c = await notion.comments.create({ parent: { page_id: t.id }, rich_text: t.entries[i].richText });
      p.created.push(c.id); save(); created++;
    }
    // verify every created comment is on the page before deleting anything
    const ids = new Set<string>();
    let cursor: string | undefined;
    do {
      const res = await notion.comments.list({ block_id: t.id, page_size: 100, start_cursor: cursor });
      res.results.forEach((c) => ids.add(c.id));
      cursor = res.has_more ? (res.next_cursor ?? undefined) : undefined;
    } while (cursor);
    const missing = p.created.filter((id) => !ids.has(id));
    if (missing.length) { console.log(`STOP: ${missing.length} created comments not found on ${t.name}; section kept`); skipped++; continue; }
    // Delete the section's content first and the History heading last, so an interrupted run can
    // still be found by a new preview. Every delete is saved, so a re-run continues where it stopped.
    const [heading, ...content] = t.sectionBlockIds;
    for (const id of [...content, heading]) {
      if (p.deletedBlocks.includes(id)) continue;
      try {
        await notion.blocks.delete({ block_id: id });
      } catch (e) {
        // already deleted (e.g. the run stopped right after the delete, before saving)?
        const b: any = await notion.blocks.retrieve({ block_id: id }).catch(() => null);
        if (!(b && (b.in_trash || b.archived))) throw e;
      }
      p.deletedBlocks.push(id); save(); deletedBlocks++;
    }
    p.deleted = true; save();
    console.log(`OK ${t.name}: ${t.entries.length} comments, ${t.sectionBlockIds.length} blocks deleted`);
  }
  console.log(`\nComments created: ${created}. Blocks deleted: ${deletedBlocks}. Tasks skipped: ${skipped}. API calls: ${callCount}`);
}

const [mode, planPath, only] = process.argv.slice(2);
if (!planPath || !["preview", "apply"].includes(mode)) {
  console.error("Usage: node run.ts preview <plan.json> | node run.ts apply <plan.json> [task-id]");
  process.exit(1);
}
try {
  await (mode === "preview" ? preview(planPath) : apply(planPath, only));
} catch (e: any) {
  console.error(`Error: ${e.code ?? ""} ${e.status ?? ""} ${e.message} (API calls so far: ${callCount})`);
  process.exitCode = 1;
}
