import { test } from "node:test";
import assert from "node:assert/strict";
import { collect, summarize, type NotionLike } from "./lib.ts";

const rt = (s: string) => [{ plain_text: s }];
const page = (id: string, name: string, status: string, project?: string) => ({
  object: "page",
  id,
  properties: {
    Name: { type: "title", title: rt(name) },
    Status: { type: "status", status: { name: status } },
    Project: { relation: project ? [{ id: project }] : [] },
  },
});

function fake(comments: Record<string, string[][]>): { n: NotionLike; calls: string[] } {
  const calls: string[] = [];
  const n: NotionLike = {
    dataSources: {
      async query({ data_source_id, start_cursor }) {
        calls.push(`query ${data_source_id} ${start_cursor ?? ""}`);
        if (data_source_id === "projects") return { results: [page("p1", "Alpha", "x")], has_more: false };
        // two pages of tasks, to cover paging
        if (!start_cursor)
          return { results: [page("t1", "One", "done", "p1"), { object: "database" }], has_more: true, next_cursor: "c2" };
        return { results: [page("t2", "Two", "todo")], has_more: false };
      },
    },
    comments: {
      async list({ block_id, start_cursor }) {
        calls.push(`comments ${block_id} ${start_cursor ?? ""}`);
        const pages = comments[block_id] ?? [[]];
        const i = start_cursor ? Number(start_cursor) : 0;
        return {
          results: pages[i].map((t) => ({ rich_text: rt(t) })),
          has_more: i + 1 < pages.length,
          next_cursor: String(i + 1),
        };
      },
    },
  };
  return { n, calls };
}

test("collects tasks across pages, skips Status comments, follows comment paging", async () => {
  const { n } = fake({
    t1: [["Status: todo → done · 6 Dec", "x".repeat(400)], ["y".repeat(50)]],
    t2: [[]],
  });
  const rows = await collect(n, "tasks", "projects");
  assert.deepEqual(
    rows.map((r) => [r.name, r.status, r.project, r.comments]),
    [["One", "done", "Alpha", [400, 50]], ["Two", "todo", "(no project)", []]],
  );
});

test("summary counts comments and tasks over each threshold", async () => {
  const { n } = fake({ t1: [["x".repeat(700), "x".repeat(350)]], t2: [["x".repeat(1200)]] });
  const lines = summarize(await collect(n, "tasks", "projects"));
  assert.equal(lines[0], "project · status | tasks | comments | chars | >300 (comments/tasks) | >600 (comments/tasks) | >1000 (comments/tasks)");
  assert.equal(lines[1], "(no project) · todo | 1 | 1 | 1200 | 1/1 | 1/1 | 1/1");
  assert.equal(lines[2], "Alpha · done | 1 | 2 | 1050 | 2/1 | 1/1 | 0/0");
  assert.equal(lines[3], "TOTAL | 2 | 3 | 2250 | 3/2 | 2/2 | 1/1");
});

test("never prints comment text", async () => {
  const { n } = fake({ t1: [["secret words here"]] });
  assert.ok(!summarize(await collect(n, "tasks", "projects")).join("\n").includes("secret"));
});

// ---- backup and delete ----
import { backupToMarkdown, deleteMigrated, snapshotTask } from "./lib.ts";

function commentsFake(initial: { id: string; text: string }[]) {
  let live = [...initial];
  const deleted: string[] = [];
  const n: NotionLike = {
    dataSources: { async query() { return { results: [], has_more: false }; } },
    comments: {
      async list() {
        return { results: live.map((c) => ({ id: c.id, created_time: "2026-01-01T00:00:00Z", rich_text: rt(c.text) })), has_more: false };
      },
      async delete({ comment_id }) {
        deleted.push(comment_id);
        live = live.filter((c) => c.id !== comment_id);
        return {};
      },
    },
  };
  return { n, deleted, edit: (id: string, text: string) => (live = live.map((c) => (c.id === id ? { ...c, text } : c))) };
}

const sample = [
  { id: "a", text: "x".repeat(400) },
  { id: "b", text: "Status: todo → done · 6 Dec 2026, 10:00 CET" },
  { id: "c", text: "short event" },
  { id: "d", text: "Status: " + "y".repeat(500) },
];

test("snapshot marks only long non-Status comments for migration", async () => {
  const { n } = commentsFake(sample);
  const b = await snapshotTask(n, { id: "p", properties: {} });
  assert.deepEqual(b.comments.map((c) => [c.id, c.migrate]), [["a", true], ["b", false], ["c", false], ["d", false]]);
  assert.ok(backupToMarkdown(b).includes("to migrate"));
});

test("delete removes only migrate comments", async () => {
  const f = commentsFake(sample);
  const b = await snapshotTask(f.n, { id: "p", properties: {} });
  const r = await deleteMigrated(f.n, b);
  assert.deepEqual(r, { deleted: ["a"], skipped: [] });
  assert.deepEqual(f.deleted, ["a"]);
});

test("delete skips a comment that changed or vanished since the backup, and never touches Status", async () => {
  const f = commentsFake(sample);
  const b = await snapshotTask(f.n, { id: "p", properties: {} });
  f.edit("a", "x".repeat(401));
  b.comments[1].migrate = true; // even a tampered backup must not delete a Status comment
  const r = await deleteMigrated(f.n, b);
  assert.deepEqual(r, { deleted: [], skipped: ["a", "b"] });
  assert.deepEqual(f.deleted, []);
});
