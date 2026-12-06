// Pure logic of the comment count: no network, no token. Tested against a fake Notion in count.test.ts.

export const THRESHOLDS = [300, 600, 1000]; // "long" = more than this many characters

export type NotionLike = {
  dataSources: { query(args: any): Promise<any> };
  comments: { list(args: any): Promise<any> };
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
