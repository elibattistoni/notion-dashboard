// Pure logic of the comment count: no network, no token. Tested against a fake Notion in count.test.ts.

export const THRESHOLDS = [300, 600, 1000]; // "long" = more than this many characters
export const LONG = 300; // the chosen threshold: comments longer than this are migrated

export type NotionLike = {
  dataSources: { query(args: any): Promise<any> };
  comments: { list(args: any): Promise<any>; delete?(args: any): Promise<any> };
  blocks?: { children: { list(args: any): Promise<any>; append(args: any): Promise<any> } };
};

export type TaskRow = { id: string; name: string; status: string; project: string; comments: number[] };

export async function queryAll(n: NotionLike, dataSourceId: string): Promise<any[]> {
  const out: any[] = [];
  let cursor: string | undefined;
  do {
    const res = await n.dataSources.query({ data_source_id: dataSourceId, page_size: 100, start_cursor: cursor });
    out.push(...res.results.filter((p: any) => p.object === "page" && "properties" in p));
    cursor = res.has_more ? (res.next_cursor ?? undefined) : undefined;
  } while (cursor);
  return out;
}

const plain = (rt: any[] = []) => rt.map((t) => t.plain_text ?? "").join("");

export const titleOf = (page: any): string => {
  const prop = Object.values<any>(page.properties).find((p) => p.type === "title");
  return plain(prop?.title) || "(untitled)";
};

/** Lengths of the page-level comments that are not `Status:` comments. Unresolved only (that is what the API lists). */
export async function commentLengths(n: NotionLike, pageId: string): Promise<number[]> {
  const lengths: number[] = [];
  let cursor: string | undefined;
  do {
    const res = await n.comments.list({ block_id: pageId, page_size: 100, start_cursor: cursor });
    for (const c of res.results) {
      const text = plain(c.rich_text);
      if (text.startsWith("Status:")) continue; // never migrated (feeds the dashboard's status history)
      lengths.push(text.length);
    }
    cursor = res.has_more ? (res.next_cursor ?? undefined) : undefined;
  } while (cursor);
  return lengths;
}

export async function collect(n: NotionLike, tasksDs: string, projectsDs: string): Promise<TaskRow[]> {
  const projects = new Map((await queryAll(n, projectsDs)).map((p) => [p.id, titleOf(p)]));
  const rows: TaskRow[] = [];
  for (const page of await queryAll(n, tasksDs)) {
    const projectId = page.properties.Project?.relation?.[0]?.id;
    rows.push({
      id: page.id,
      name: titleOf(page),
      status: page.properties.Status?.status?.name ?? page.properties.Status?.select?.name ?? "(none)",
      project: (projectId && projects.get(projectId)) || "(no project)",
      comments: await commentLengths(n, page.id),
    });
  }
  return rows;
}

/** One line per project and status: tasks, comments, and how many comments / tasks exceed each threshold. */
export function summarize(rows: TaskRow[], thresholds = THRESHOLDS): string[] {
  const groups = new Map<string, TaskRow[]>();
  for (const r of rows) {
    const key = `${r.project} · ${r.status}`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  const head = ["project · status", "tasks", "comments", "chars", ...thresholds.map((t) => `>${t} (comments/tasks)`)];
  const lines = [head.join(" | ")];
  for (const [key, rs] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
    const all = rs.flatMap((r) => r.comments);
    const cols = thresholds.map((t) => {
      const tasks = rs.filter((r) => r.comments.some((l) => l > t)).length;
      return `${all.filter((l) => l > t).length}/${tasks}`;
    });
    lines.push([key, rs.length, all.length, all.reduce((s, l) => s + l, 0), ...cols].join(" | "));
  }
  const all = rows.flatMap((r) => r.comments);
  lines.push(
    ["TOTAL", rows.length, all.length, all.reduce((s, l) => s + l, 0),
      ...thresholds.map((t) => `${all.filter((l) => l > t).length}/${rows.filter((r) => r.comments.some((l) => l > t)).length}`)].join(" | "),
  );
  return lines;
}

// ---- backup and delete (migration) ----

export type BackedUpComment = { id: string; created: string; text: string; rich_text: any[]; migrate: boolean };
export type Backup = { pageId: string; name: string; takenAt: string; comments: BackedUpComment[] };

/** Every page-level comment of a task, in order. `migrate` is true only for non-Status comments longer than LONG. */
export async function snapshotTask(n: NotionLike, page: any, now = new Date()): Promise<Backup> {
  const comments: BackedUpComment[] = [];
  let cursor: string | undefined;
  do {
    const res = await n.comments.list({ block_id: page.id, page_size: 100, start_cursor: cursor });
    for (const c of res.results) {
      const text = plain(c.rich_text);
      comments.push({
        id: c.id,
        created: c.created_time,
        text,
        rich_text: c.rich_text,
        migrate: !text.startsWith("Status:") && text.length > LONG,
      });
    }
    cursor = res.has_more ? (res.next_cursor ?? undefined) : undefined;
  } while (cursor);
  return { pageId: page.id, name: titleOf(page), takenAt: now.toISOString(), comments };
}

export const backupToMarkdown = (b: Backup) =>
  [`# ${b.name}`, `page ${b.pageId} · backup ${b.takenAt}`, ""]
    .concat(b.comments.flatMap((c, i) => [`## ${i + 1} · ${c.created} · ${c.migrate ? "to migrate" : "kept"} · ${c.text.length} chars`, "", c.text, ""]))
    .join("\n");

/**
 * Deletes the comments marked `migrate` in the backup. Before each delete it re-lists the page and checks
 * that the comment still exists with the same text, and that it is not a Status comment. Returns what it did.
 */
export async function deleteMigrated(
  n: NotionLike,
  b: Backup,
): Promise<{ deleted: string[]; skipped: string[]; notOwned: string[] }> {
  if (!n.comments.delete) throw new Error("this client cannot delete comments");
  const live = await snapshotTask(n, { id: b.pageId, properties: {} });
  const liveText = new Map(live.comments.map((c) => [c.id, c.text]));
  const deleted: string[] = [];
  const skipped: string[] = [];
  const notOwned: string[] = []; // the integration can only delete comments it created itself
  for (const c of b.comments.filter((x) => x.migrate)) {
    if (c.text.startsWith("Status:") || liveText.get(c.id) !== c.text) {
      skipped.push(c.id); // gone or changed since the backup: leave it
      continue;
    }
    try {
      await n.comments.delete({ comment_id: c.id });
      deleted.push(c.id);
    } catch (e: any) {
      if (e?.code !== "object_not_found") throw e;
      notOwned.push(c.id);
    }
  }
  return { deleted, skipped, notOwned };
}

// ---- writing the approved notes ----

export const NOTES_HEADING = "Where it stands";

/** Inline markdown: **bold**, `code`, {{mention:<page id>|label}}. Text runs are split at 2000 characters. */
export function inline(text: string): any[] {
  const out: any[] = [];
  const re = /\*\*(.+?)\*\*|`([^`]+)`|\{\{mention:([0-9a-f-]{36})\|([^}]*)\}\}/g;
  const push = (content: string, annotations?: any) => {
    for (let i = 0; i < content.length; i += 2000)
      out.push({ type: "text", text: { content: content.slice(i, i + 2000) }, ...(annotations ? { annotations } : {}) });
  };
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > last) push(text.slice(last, m.index));
    if (m[1] !== undefined) push(m[1].replace(/`/g, ""), { bold: true }); // code inside bold: plain bold
    else if (m[2] !== undefined) push(m[2], { code: true });
    else out.push({ type: "mention", mention: { type: "page", page: { id: m[3] } } });
    last = m.index + m[0].length;
  }
  if (last < text.length) push(text.slice(last));
  return out;
}

/** The block markdown used in the proposal files: `---`, `## `, `- ` and paragraphs. */
export function toBlocks(body: string): any[] {
  const blocks: any[] = [];
  for (const line of body.split("\n")) {
    if (!line.trim()) continue;
    if (line.trim() === "---") blocks.push({ type: "divider", divider: {} });
    else if (line.startsWith("## ")) blocks.push({ type: "heading_2", heading_2: { rich_text: inline(line.slice(3)) } });
    else if (line.startsWith("- ")) blocks.push({ type: "bulleted_list_item", bulleted_list_item: { rich_text: inline(line.slice(2)) } });
    else blocks.push({ type: "paragraph", paragraph: { rich_text: inline(line) } });
  }
  return blocks;
}

export type ProposalTask = { pageId: string; title: string; body: string };

export function parseProposal(md: string): ProposalTask[] {
  return md
    .split(/^=== /m)
    .slice(1)
    .map((chunk) => {
      const nl = chunk.indexOf("\n");
      const [pageId, ...title] = chunk.slice(0, nl).split(" | ");
      return { pageId: pageId.trim(), title: title.join(" | ").trim(), body: chunk.slice(nl + 1).trim() };
    });
}

async function pageBlocks(n: NotionLike, pageId: string) {
  const out: any[] = [];
  let cursor: string | undefined;
  do {
    const res = await n.blocks!.children.list({ block_id: pageId, page_size: 100, start_cursor: cursor });
    out.push(...res.results);
    cursor = res.has_more ? (res.next_cursor ?? undefined) : undefined;
  } while (cursor);
  return out;
}

export async function hasNotes(n: NotionLike, pageId: string): Promise<boolean> {
  const blocks = await pageBlocks(n, pageId);
  return blocks.some((b) => b.type === "heading_2" && b.heading_2.rich_text.map((t: any) => t.plain_text).join("") === NOTES_HEADING);
}

/** Appends the notes at the end of the page. Skips a page that already has them. Never edits existing blocks. */
export async function writeNotes(n: NotionLike, t: ProposalTask): Promise<"written" | "already there"> {
  if (await hasNotes(n, t.pageId)) return "already there";
  await n.blocks!.children.append({ block_id: t.pageId, children: toBlocks(t.body) });
  return "written";
}

// ---- list of migrated comments that are still in Notion ----

const pageUrl = (id: string) => `https://app.notion.com/p/${id.replace(/-/g, "")}`;

/**
 * For one backup: the "migrate" comments that still exist in Notion with the same text, as markdown lines
 * (task link, date, how the comment starts, length, a link to the comment). The full text stays in the backup.
 */
export async function leftovers(n: NotionLike, b: Backup, startChars = 90): Promise<string[]> {
  const live = new Map<string, any>();
  let cursor: string | undefined;
  do {
    const res = await n.comments.list({ block_id: b.pageId, page_size: 100, start_cursor: cursor });
    for (const c of res.results) live.set(c.id, c);
    cursor = res.has_more ? (res.next_cursor ?? undefined) : undefined;
  } while (cursor);
  const lines: string[] = [];
  for (const c of b.comments.filter((x) => x.migrate)) {
    const l = live.get(c.id);
    if (!l || plain(l.rich_text) !== c.text) continue;
    const start = c.text.replace(/\s+/g, " ").slice(0, startChars);
    const link = l.discussion_id ? `${pageUrl(b.pageId)}?d=${String(l.discussion_id).replace(/-/g, "")}` : pageUrl(b.pageId);
    lines.push(`- ${c.created.slice(0, 10)} · ${c.text.length} chars · "${start}…" · [open comment](${link})`);
  }
  return lines;
}

// ---- choosing the next batch ----

export const STATUS_ORDER = ["todo", "merged", "done", "released", "retired", "in progress"];

/** Tasks with a comment over LONG, minus the ones already backed up, in the agreed order, first n. */
export function pickBatch(rows: TaskRow[], alreadyBackedUp: Set<string>, n: number): TaskRow[] {
  const rank = (s: string) => (STATUS_ORDER.includes(s) ? STATUS_ORDER.indexOf(s) : STATUS_ORDER.length);
  return rows
    .filter((r) => r.comments.some((l) => l > LONG) && !alreadyBackedUp.has(r.id))
    .sort((a, b) => rank(a.status) - rank(b.status) || a.project.localeCompare(b.project) || a.name.localeCompare(b.name))
    .slice(0, n);
}
