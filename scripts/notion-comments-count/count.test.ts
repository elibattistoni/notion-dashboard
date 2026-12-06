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
import { backupToMarkdown, deleteMigrated, inline, leftovers, pickBatch, parseProposal, snapshotTask, toBlocks, writeNotes } from "./lib.ts";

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
  assert.deepEqual(r, { deleted: ["a"], skipped: [], notOwned: [] });
  assert.deepEqual(f.deleted, ["a"]);
});

test("delete skips a comment that changed or vanished since the backup, and never touches Status", async () => {
  const f = commentsFake(sample);
  const b = await snapshotTask(f.n, { id: "p", properties: {} });
  f.edit("a", "x".repeat(401));
  b.comments[1].migrate = true; // even a tampered backup must not delete a Status comment
  const r = await deleteMigrated(f.n, b);
  assert.deepEqual(r, { deleted: [], skipped: ["a", "b"], notOwned: [] });
  assert.deepEqual(f.deleted, []);
});

test("a comment the integration doesn't own is reported, not an error, and the rest still go", async () => {
  const f = commentsFake([...sample, { id: "e", text: "z".repeat(500) }]);
  const del = f.n.comments.delete!;
  f.n.comments.delete = async (args: any) => {
    if (args.comment_id === "a") throw Object.assign(new Error("nope"), { code: "object_not_found" });
    return del(args);
  };
  const b = await snapshotTask(f.n, { id: "p", properties: {} });
  assert.deepEqual(await deleteMigrated(f.n, b), { deleted: ["e"], skipped: [], notOwned: ["a"] });
});

test("other delete errors stop the run", async () => {
  const f = commentsFake(sample);
  f.n.comments.delete = async () => {
    throw Object.assign(new Error("rate"), { code: "rate_limited" });
  };
  const b = await snapshotTask(f.n, { id: "p", properties: {} });
  await assert.rejects(deleteMigrated(f.n, b));
});

// ---- writing notes ----

const ID = "429542b5-bc6e-81c3-819a-f50d238b211f";

test("inline handles bold, code, mentions and splits long text", () => {
  const parts = inline(`a **b** \`c\` {{mention:${ID}|T080}} ${"x".repeat(2500)}`);
  assert.deepEqual(parts[1].annotations, { bold: true });
  assert.deepEqual(parts[3].annotations, { code: true });
  assert.equal(parts[5].mention.page.id, ID);
  assert.deepEqual(parts.slice(6).map((p) => p.text.content.length), [2000, 501]);
});

test("toBlocks maps divider, heading, bullets and paragraphs", () => {
  const types = toBlocks("---\n\n## Where it stands\n\nText\n\n## Decisions\n\n- one\n- **two** x").map((b) => b.type);
  assert.deepEqual(types, ["divider", "heading_2", "paragraph", "heading_2", "bulleted_list_item", "bulleted_list_item"]);
});

test("parseProposal splits on === blocks", () => {
  const t = parseProposal("intro\n\n=== p1 | Title | with bar\n---\n\n## Where it stands\n\nA\n\n=== p2 | Two\n---\nB\n");
  assert.deepEqual(t.map((x) => [x.pageId, x.title]), [["p1", "Title | with bar"], ["p2", "Two"]]);
  assert.ok(t[0].body.startsWith("---") && t[0].body.includes("Where it stands"));
});

test("writeNotes appends once and skips a page that already has notes", async () => {
  const appended: any[] = [];
  let existing: any[] = [{ type: "paragraph", paragraph: { rich_text: [] } }];
  const n: NotionLike = {
    dataSources: { async query() { return { results: [], has_more: false }; } },
    comments: { async list() { return { results: [], has_more: false }; } },
    blocks: {
      children: {
        async list() { return { results: existing, has_more: false }; },
        async append(args: any) { appended.push(args); existing = [...existing, ...args.children.map((c: any) => ({ ...c, heading_2: c.heading_2 && { rich_text: c.heading_2.rich_text.map((t: any) => ({ plain_text: t.text.content })) } }))]; return {}; },
      },
    },
  };
  const t = { pageId: "p", title: "T", body: "---\n\n## Where it stands\n\nDone." };
  assert.equal(await writeNotes(n, t), "written");
  assert.equal(await writeNotes(n, t), "already there");
  assert.equal(appended.length, 1);
  assert.equal(appended[0].block_id, "p");
});

test("leftovers lists migrated comments still in Notion, not deleted or edited ones", async () => {
  const f = commentsFake([...sample, { id: "e", text: "z".repeat(500) }, { id: "g", text: "w".repeat(450) }]);
  const b = await snapshotTask(f.n, { id: "42c542b5-bc6e-81e4-9c24-e79443998419", properties: {} });
  await f.n.comments.delete!({ comment_id: "e" }); // gone
  f.edit("g", "w".repeat(451)); // edited since the backup
  const lines = await leftovers(f.n, b);
  assert.equal(lines.length, 1);
  assert.ok(lines[0].includes("2026-01-01") && lines[0].includes("400 chars") && lines[0].includes("xxxxxxxx"));
  assert.ok(lines[0].includes("https://app.notion.com/p/42c542b5bc6e81e49c24e79443998419"));
});

test("pickBatch orders by status then project and skips backed-up tasks and tasks without long comments", () => {
  const row = (id: string, status: string, project: string, long = true) => ({ id, name: id, status, project, comments: [long ? 400 : 100] });
  const rows = [
    row("a", "in progress", "X"),
    row("b", "merged", "B"),
    row("c", "todo", "Z"),
    row("d", "merged", "A"),
    row("e", "done", "A"),
    row("f", "merged", "A", false),
    row("g", "merged", "A"),
  ];
  assert.deepEqual(pickBatch(rows, new Set(["g"]), 10).map((r) => r.id), ["c", "d", "b", "e", "a"]);
  assert.equal(pickBatch(rows, new Set(), 2).length, 2);
});
