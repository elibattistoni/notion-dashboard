// Logic of the History → comments conversion. The Notion client is passed in, so tests can use a fake.
//
// Safety rules for apply (one task at a time):
// - Progress is tied to the exact plan (SHA-256 of the plan file); another plan is rejected before any write.
// - Before creating comments and again before deleting, the remaining History blocks are re-read and
//   compared with the plan (IDs, order and a fingerprint of their content). Any difference stops the task.
// - A pending write is saved before the request. On restart it is reconciled with what Notion has:
//   a comment that was created but not recorded is adopted (no duplicate); a block that was deleted
//   but not recorded is counted as deleted.
// - The History heading is deleted last, so a half-finished cleanup can still be found.
// - Every file is written atomically (temp file + rename) with owner-only permissions (0600).
import { createHash } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import notionClient from "@notionhq/client";
const { isFullBlock } = notionClient;

export type RT = any; // rich text item (request shape)
export type Entry = { date: string; richText: RT[] };
export type SectionBlock = { id: string; fp: string };
export type TaskPlan = {
  id: string;
  name: string;
  url: string;
  existingComments: number;
  sectionBlocks: SectionBlock[]; // heading first, then every top-level block of the section
  entries: Entry[];
  flags: string[];
};
export type TaskProgress = {
  created: string[];
  pendingCreate?: { index: number; at: string };
  deletedBlocks: string[];
  pendingDelete?: string;
  deleted: boolean;
};
export type Progress = { planHash: string; tasks: Record<string, TaskProgress> };

// The subset of the Notion SDK client this module uses.
export type NotionLike = {
  blocks: {
    children: { list(args: { block_id: string; page_size?: number; start_cursor?: string }): Promise<any> };
    retrieve(args: { block_id: string }): Promise<any>;
    delete(args: { block_id: string }): Promise<any>;
  };
  comments: {
    create(args: any): Promise<any>;
    list(args: { block_id: string; page_size?: number; start_cursor?: string }): Promise<any>;
  };
  users: { me(args: object): Promise<any> };
};

export const LIMIT = 2000; // characters per rich text item

const plain = (rt: any[]) => rt.map((t) => t.plain_text).join("");
const nl = (): RT => ({ type: "text", text: { content: "\n" } });
const txt = (content: string): RT => ({ type: "text", text: { content } });

/** Splits text into pieces of at most `max` UTF-16 units without cutting a surrogate pair (emoji) in half. */
export function splitText(s: string, max = LIMIT): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < s.length) {
    let end = Math.min(i + max, s.length);
    const last = s.charCodeAt(end - 1);
    if (end < s.length && last >= 0xd800 && last <= 0xdbff) end--; // high surrogate: keep the pair together
    out.push(s.slice(i, end));
    i = end;
  }
  return out;
}

/** Writes a file atomically, readable only by its owner. */
export function writePrivate(path: string, data: string) {
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, data, { mode: 0o600 });
  renameSync(tmp, path);
}

/** The plan path must end in .json, so the preview (.md) and progress files never overwrite it. */
export function checkPlanPath(planPath: string) {
  if (!planPath.endsWith(".json")) throw new Error(`the plan path must end in .json: ${planPath}`);
  return {
    md: planPath.replace(/\.json$/, ".md"),
    progress: planPath.replace(/\.json$/, ".progress.json"),
  };
}

export async function listChildren(n: NotionLike, blockId: string) {
  const out: any[] = [];
  let cursor: string | undefined;
  do {
    const res = await n.blocks.children.list({ block_id: blockId, page_size: 100, start_cursor: cursor });
    out.push(...res.results.filter(isFullBlock));
    cursor = res.has_more ? (res.next_cursor ?? undefined) : undefined;
  } while (cursor);
  return out;
}

/** Fingerprint of a block and everything inside it (text, links, formatting, checkbox, table cells). */
export async function fingerprint(n: NotionLike, b: any): Promise<string> {
  const body = b[b.type] ?? {};
  const rich = (rt: any[] = []) => rt.map((t) => [t.plain_text, t.href ?? null, t.annotations ?? null]);
  const children = b.has_children && b.type !== "child_page" && b.type !== "child_database"
    ? await Promise.all((await listChildren(n, b.id)).map((c) => fingerprint(n, c)))
    : [];
  const data = {
    type: b.type,
    text: rich(body.rich_text),
    checked: body.checked ?? null,
    cells: body.cells ? body.cells.map((c: any[]) => rich(c)) : null,
    children,
  };
  return createHash("sha256").update(JSON.stringify(data)).digest("hex");
}

// Response rich text → request rich text. Unknown mention types fall back to their plain text.
export function toRequest(rt: any[], flags: string[]): RT[] {
  const out: RT[] = [];
  for (const t of rt) {
    const annotations = t.annotations;
    if (t.type === "text") {
      for (const piece of splitText(t.text.content))
        out.push({ type: "text", text: { content: piece, link: t.text.link }, annotations });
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
export function merge(items: RT[]): RT[] {
  const out: RT[] = [];
  for (const it of items) {
    const prev = out[out.length - 1];
    const same =
      prev && prev.type === "text" && it.type === "text" &&
      JSON.stringify(prev.annotations ?? null) === JSON.stringify(it.annotations ?? null) &&
      JSON.stringify(prev.text.link ?? null) === JSON.stringify(it.text.link ?? null) &&
      prev.text.content.length + it.text.content.length <= LIMIT;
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
async function blockLines(n: NotionLike, b: any, indent: string, flags: string[]): Promise<{ lines: RT[][]; list: boolean }> {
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
    lines.push(splitText(indent + plain(b.code.rich_text)).map((piece) => ({ type: "text", text: { content: piece }, annotations: { code: true } })));
  } else if (t === "table") {
    // a table becomes one line per row, cells separated by " | "
    for (const row of await listChildren(n, b.id)) {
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
    for (const c of await listChildren(n, b.id)) lines.push(...(await blockLines(n, c, indent + "    ", flags)).lines);
  }
  return { lines, list };
}

const isHistoryHeading = (b: any) => b.type?.startsWith("heading_") && plain(b[b.type].rich_text).trim() === "History";

/** The History heading and the top-level blocks under it, from a page's current top-level blocks. */
function findSection(blocks: any[], headingId?: string) {
  const h = headingId ? blocks.findIndex((b) => b.id === headingId) : blocks.findIndex(isHistoryHeading);
  if (h === -1) return null;
  const level = Number(blocks[h].type.slice(-1));
  let end = blocks.length;
  for (let i = h + 1; i < blocks.length; i++) {
    const t = blocks[i].type;
    if (t.startsWith("heading_") && Number(t.slice(-1)) <= level) { end = i; break; }
  }
  return { heading: blocks[h], content: blocks.slice(h + 1, end), last: end === blocks.length };
}

export async function planTask(n: NotionLike, page: any): Promise<TaskPlan | null> {
  const blocks = await listChildren(n, page.id);
  const found = findSection(blocks);
  if (!found) return null;
  const { heading, content: section } = found;
  const flags: string[] = [];
  if (!found.last) flags.push("History is not the last section (content after it is kept)");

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
    const { lines, list } = await blockLines(n, b, "", flags);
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

  const comments = await n.comments.list({ block_id: page.id, page_size: 100 });
  const titleProp: any = Object.values(page.properties ?? {}).find((p: any) => p.type === "title");
  return {
    id: page.id,
    name: plain(titleProp?.title ?? []),
    url: page.url,
    existingComments: comments.results.length,
    sectionBlocks: await Promise.all([heading, ...section].map(async (b) => ({ id: b.id, fp: await fingerprint(n, b) }))),
    entries,
    flags,
  };
}

export const richToText = (rt: RT[]) =>
  rt.map((t) => (t.type === "mention" ? (t.mention.date ? t.mention.date.start : "@mention") : t.type === "equation" ? t.equation.expression : t.text.content)).join("");

/** Returns null if the not-yet-deleted History blocks still match the plan, otherwise the reason. */
async function sourceDifference(n: NotionLike, t: TaskPlan, p: TaskProgress): Promise<string | null> {
  const [heading, ...content] = t.sectionBlocks;
  const found = findSection(await listChildren(n, t.id), heading.id);
  if (!found) return "the History heading is gone";
  const expected = content.filter((b) => !p.deletedBlocks.includes(b.id));
  const actual = found.content;
  if (actual.length !== expected.length || actual.some((b, i) => b.id !== expected[i].id))
    return `the History section has different blocks (${actual.length} found, ${expected.length} expected)`;
  if ((await fingerprint(n, found.heading)) !== heading.fp) return "the History heading changed";
  for (const [i, b] of actual.entries())
    if ((await fingerprint(n, b)) !== expected[i].fp) return `block ${b.id} changed since the preview`;
  return null;
}

async function listPageComments(n: NotionLike, pageId: string) {
  const all: any[] = [];
  let cursor: string | undefined;
  do {
    const res = await n.comments.list({ block_id: pageId, page_size: 100, start_cursor: cursor });
    all.push(...res.results);
    cursor = res.has_more ? (res.next_cursor ?? undefined) : undefined;
  } while (cursor);
  return all;
}

// The first piece of real text in an entry (after the date), used to recognise its comment.
const snippet = (e: Entry) => (e.richText.find((t) => t.type === "text" && t.text.content.trim() !== "")?.text.content.trim() ?? "").slice(0, 40);

export type ApplyResult = { created: number; deletedBlocks: number; skipped: number; stopped: string[] };

export async function apply(n: NotionLike, planPath: string, only?: string, log = console.log): Promise<ApplyResult> {
  const paths = checkPlanPath(planPath);
  const planText = readFileSync(planPath, "utf8");
  const planHash = createHash("sha256").update(planText).digest("hex");
  const all: TaskPlan[] = JSON.parse(planText);
  const plan = only ? all.filter((t) => t.id.replaceAll("-", "") === only.replaceAll("-", "")) : all;

  const progress: Progress = existsSync(paths.progress)
    ? JSON.parse(readFileSync(paths.progress, "utf8"))
    : { planHash, tasks: {} };
  if (progress.planHash !== planHash)
    throw new Error(`${paths.progress} belongs to a different plan. Nothing was written. Finish or remove it before using a new preview.`);
  const save = () => writePrivate(paths.progress, JSON.stringify(progress, null, 2));

  const me = await n.users.me({});
  const result: ApplyResult = { created: 0, deletedBlocks: 0, skipped: 0, stopped: [] };
  const stop = (t: TaskPlan, why: string) => {
    log(`STOP ${t.name}: ${why}. Nothing more is changed on this task.`);
    result.skipped++;
    result.stopped.push(t.id);
  };

  for (const t of plan) {
    const p: TaskProgress = (progress.tasks[t.id] ??= { created: [], deletedBlocks: [], deleted: false });
    if (p.deleted) continue;
    if (t.flags.length) { log(`SKIP (warnings): ${t.name}`); result.skipped++; continue; }

    // 1. Reconcile writes whose outcome was not recorded.
    if (p.pendingDelete) {
      const b = await n.blocks.retrieve({ block_id: p.pendingDelete }).catch(() => null);
      if (b && (b.in_trash || b.archived)) p.deletedBlocks.push(p.pendingDelete);
      delete p.pendingDelete;
      save();
    }
    const heading = t.sectionBlocks[0].id;
    if (p.deletedBlocks.includes(heading)) { p.deleted = true; save(); continue; } // heading goes last: all done
    if (p.pendingCreate) {
      const { index, at } = p.pendingCreate;
      const since = Math.floor(new Date(at).getTime() / 60000) * 60000; // created_time is minute-rounded
      const want = snippet(t.entries[index]);
      const candidates = (await listPageComments(n, t.id)).filter(
        (c) => c.created_by?.id === me.id && !p.created.includes(c.id) &&
          new Date(c.created_time).getTime() >= since && plain(c.rich_text).includes(want),
      );
      if (candidates.length > 1) { stop(t, `${candidates.length} comments could be entry ${index + 1}; check by hand`); continue; }
      if (candidates.length === 1) p.created.push(candidates[0].id); // created before the crash: adopt it
      delete p.pendingCreate;
      save();
    }

    // 2. The source must still match the plan before anything is created.
    let diff = await sourceDifference(n, t, p);
    if (diff) { stop(t, diff); continue; }

    // 3. Create the missing comments, oldest first.
    for (let i = p.created.length; i < t.entries.length; i++) {
      p.pendingCreate = { index: i, at: new Date().toISOString() };
      save();
      const c = await n.comments.create({ parent: { page_id: t.id }, rich_text: t.entries[i].richText });
      p.created.push(c.id);
      delete p.pendingCreate;
      save();
      result.created++;
    }

    // 4. Every recorded comment must be on the page.
    const onPage = new Set((await listPageComments(n, t.id)).map((c) => c.id));
    const missing = p.created.filter((id) => !onPage.has(id));
    if (missing.length) { stop(t, `${missing.length} created comments not found; section kept`); continue; }

    // 5. Check the source again right before deleting (it may have changed while comments were created).
    diff = await sourceDifference(n, t, p);
    if (diff) { stop(t, diff); continue; }

    // 6. Delete the content first and the heading last.
    const [, ...content] = t.sectionBlocks.map((b) => b.id);
    for (const id of [...content, heading]) {
      if (p.deletedBlocks.includes(id)) continue;
      p.pendingDelete = id;
      save();
      try {
        await n.blocks.delete({ block_id: id });
      } catch (e) {
        const b = await n.blocks.retrieve({ block_id: id }).catch(() => null);
        if (!(b && (b.in_trash || b.archived))) throw e; // not deleted: stop, pendingDelete is reconciled next time
      }
      p.deletedBlocks.push(id);
      delete p.pendingDelete;
      save();
      result.deletedBlocks++;
    }
    p.deleted = true;
    save();
    log(`OK ${t.name}: ${t.entries.length} comments, ${t.sectionBlocks.length} blocks deleted`);
  }
  return result;
}
