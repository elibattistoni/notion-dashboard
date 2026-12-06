// Pure logic of the comment count: no network, no token. Tested against a fake Notion in count.test.ts.

export const THRESHOLDS = [300, 600, 1000]; // "long" = more than this many characters
export const LONG = 300; // the chosen threshold: comments longer than this are migrated

export type NotionLike = {
  dataSources: { query(args: any): Promise<any> };
  comments: { list(args: any): Promise<any>; delete?(args: any): Promise<any> };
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
export async function deleteMigrated(n: NotionLike, b: Backup): Promise<{ deleted: string[]; skipped: string[] }> {
  if (!n.comments.delete) throw new Error("this client cannot delete comments");
  const live = await snapshotTask(n, { id: b.pageId, properties: {} });
  const liveText = new Map(live.comments.map((c) => [c.id, c.text]));
  const deleted: string[] = [];
  const skipped: string[] = [];
  for (const c of b.comments.filter((x) => x.migrate)) {
    if (c.text.startsWith("Status:") || liveText.get(c.id) !== c.text) {
      skipped.push(c.id); // gone or changed since the backup: leave it
      continue;
    }
    await n.comments.delete({ comment_id: c.id });
    deleted.push(c.id);
  }
  return { deleted, skipped };
}
