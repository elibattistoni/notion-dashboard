// Tests against an in-memory fake Notion: no network, no token. Run: node --test run.test.ts
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { apply, checkPlanPath, planTask, splitText, writePrivate, type NotionLike } from "./lib.ts";

const ann = (bold = false) => ({ bold, italic: false, strikethrough: false, underline: false, code: false, color: "default" });
const rich = (text: string) => [{ type: "text", text: { content: text, link: null }, annotations: ann(), plain_text: text, href: null }];
const dateMention = (date: string) => [
  { type: "mention", mention: { type: "date", date: { start: date } }, annotations: ann(true), plain_text: date, href: null },
];

type Hooks = {
  beforeDelete?: (id: string) => void; // throw = request failed, nothing deleted
  afterDelete?: (id: string) => void; // throw = deleted, but the response was lost
  afterCreate?: (id: string) => void; // throw = created, but the response was lost
  beforeRetrieve?: (id: string) => void;
};

class FakeNotion {
  store = new Map<string, any>();
  children = new Map<string, string[]>();
  comments: any[] = [];
  deleteOrder: string[] = [];
  hooks: Hooks = {};
  seq = 0;

  block(type: string, data: object) {
    const id = `b${++this.seq}`;
    this.store.set(id, { object: "block", id, type, [type]: data, has_children: false, in_trash: false });
    return id;
  }
  setPage(pageId: string, ids: string[]) {
    this.children.set(pageId, ids);
  }
  editText(id: string, text: string) {
    const b = this.store.get(id);
    b[b.type].rich_text = rich(text);
  }
  alive(parent: string) {
    return (this.children.get(parent) ?? []).filter((id) => !this.store.get(id).in_trash);
  }

  blocks = {
    children: {
      list: async ({ block_id }: { block_id: string }) => ({
        results: this.alive(block_id).map((id) => structuredClone(this.store.get(id))),
        has_more: false,
        next_cursor: null,
      }),
    },
    retrieve: async ({ block_id }: { block_id: string }) => {
      this.hooks.beforeRetrieve?.(block_id);
      const b = this.store.get(block_id);
      if (!b) throw Object.assign(new Error("not found"), { code: "object_not_found" });
      return structuredClone(b);
    },
    delete: async ({ block_id }: { block_id: string }) => {
      this.hooks.beforeDelete?.(block_id);
      const b = this.store.get(block_id);
      if (b.in_trash) throw Object.assign(new Error("archived"), { code: "validation_error" });
      b.in_trash = true;
      this.deleteOrder.push(block_id);
      this.hooks.afterDelete?.(block_id);
      return structuredClone(b);
    },
  };
  commentApi = {
    create: async ({ parent, rich_text }: any) => {
      const c = {
        id: `c${++this.seq}`,
        parent: parent.page_id,
        created_by: { id: "bot" },
        created_time: new Date().toISOString(),
        rich_text: rich_text.map((t: any) => ({
          ...t,
          plain_text: t.type === "text" ? t.text.content : t.type === "mention" ? (t.mention.date?.start ?? "@") : "",
        })),
      };
      this.comments.push(c);
      this.hooks.afterCreate?.(c.id);
      return c;
    },
    list: async ({ block_id }: { block_id: string }) => ({
      results: this.comments.filter((c: any) => c.parent === block_id),
      has_more: false,
      next_cursor: null,
    }),
  };
  users = { me: async () => ({ id: "bot" }) };
}

// NotionLike exposes comments.create/list; keep the stored comments array separate from the API object.
function client(f: FakeNotion): NotionLike {
  return { blocks: f.blocks, comments: f.commentApi, users: f.users };
}

const once = (fn: () => never) => {
  let done = false;
  return () => {
    if (!done) {
      done = true;
      fn();
    }
  };
};

describe("history-to-comments", () => {
  let dir: string;
  let f: FakeNotion;
  let ids: Record<string, string>;
  const page = { id: "page1", url: "https://example.test/page1", properties: { Name: { type: "title", title: [{ plain_text: "Task 1" }] } } };
  const quiet = () => {};

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "h2c-test-"));
    f = new FakeNotion();
    ids = {
      intro: f.block("paragraph", { rich_text: rich("Intro") }),
      heading: f.block("heading_2", { rich_text: rich("History") }),
      d1: f.block("paragraph", { rich_text: dateMention("2026-11-22") }),
      p1: f.block("paragraph", { rich_text: rich("First note") }),
      a: f.block("bulleted_list_item", { rich_text: rich("a") }),
      b: f.block("bulleted_list_item", { rich_text: rich("b") }),
      d2: f.block("paragraph", { rich_text: dateMention("2026-11-25") }),
      p2: f.block("paragraph", { rich_text: rich("Second note") }),
    };
    f.setPage("page1", Object.values(ids));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  async function makePlan(name = "plan.json") {
    const t = await planTask(client(f), page);
    assert.ok(t);
    const path = join(dir, name);
    writePrivate(path, JSON.stringify([t], null, 2));
    return path;
  }
  const section = () => [ids.heading, ids.d1, ids.p1, ids.a, ids.b, ids.d2, ids.p2];

  it("converts each dated entry into one comment and deletes the heading last", async () => {
    const r = await apply(client(f), await makePlan(), undefined, quiet);
    assert.equal(r.created, 2);
    assert.equal(r.deletedBlocks, 7);
    assert.equal(f.comments.length, 2);
    const text = f.comments[0].rich_text.map((t: any) => t.plain_text).join("");
    assert.match(text, /^2026-11-22\nFirst note\n\n– a\n– b$/);
    assert.equal(f.deleteOrder.at(-1), ids.heading);
    assert.deepEqual(f.alive("page1"), [ids.intro]);
  });

  it("stops before creating anything if the History changed after the preview", async () => {
    const plan = await makePlan();
    f.editText(ids.p2, "Second note, edited");
    const r = await apply(client(f), plan, undefined, quiet);
    assert.deepEqual(r.stopped, ["page1"]);
    assert.equal(f.comments.length, 0);
    assert.equal(f.deleteOrder.length, 0);
  });

  it("P1: a resumed cleanup re-checks the remaining blocks and stops on an edit", async () => {
    const plan = await makePlan();
    let calls = 0;
    f.hooks.beforeDelete = () => {
      if (++calls === 2) throw new Error("network down"); // second delete fails: the run stops
    };
    await assert.rejects(apply(client(f), plan, undefined, quiet), /network down/);
    assert.equal(f.deleteOrder.length, 1);
    f.hooks = {};
    f.editText(ids.b, "b, edited after the first run");
    const r = await apply(client(f), plan, undefined, quiet);
    assert.deepEqual(r.stopped, ["page1"]);
    assert.equal(f.store.get(ids.b).in_trash, false, "the edited block must survive");
    assert.equal(f.comments.length, 2);
  });

  it("P1: progress from another plan is rejected before any write", async () => {
    const plan = await makePlan();
    f.hooks.afterCreate = once(() => {
      throw new Error("response lost");
    });
    await assert.rejects(apply(client(f), plan, undefined, quiet), /response lost/);
    f.hooks = {};
    f.editText(ids.p2, "Second note, edited");
    await makePlan(); // new preview at the same path
    const before = { comments: f.comments.length, deletes: f.deleteOrder.length };
    await assert.rejects(apply(client(f), plan, undefined, quiet), /belongs to a different plan/);
    assert.deepEqual({ comments: f.comments.length, deletes: f.deleteOrder.length }, before);
  });

  it("P2: a comment that was created but not acknowledged is adopted, not posted twice", async () => {
    const plan = await makePlan();
    f.hooks.afterCreate = once(() => {
      throw new Error("response lost");
    });
    await assert.rejects(apply(client(f), plan, undefined, quiet), /response lost/);
    assert.equal(f.comments.length, 1);
    f.hooks = {};
    const r = await apply(client(f), plan, undefined, quiet);
    assert.equal(r.created, 1);
    assert.equal(f.comments.length, 2, "no duplicate comment");
    assert.deepEqual(f.alive("page1"), [ids.intro]);
  });

  it("P2: a first delete that succeeded but was not recorded is reconciled on restart", async () => {
    const plan = await makePlan();
    f.hooks.afterDelete = once(() => {
      throw new Error("response lost");
    });
    f.hooks.beforeRetrieve = once(() => {
      throw new Error("network down"); // the fallback check fails too: the run stops
    });
    await assert.rejects(apply(client(f), plan, undefined, quiet), /response lost/);
    assert.equal(f.deleteOrder.length, 1);
    f.hooks = {};
    const r = await apply(client(f), plan, undefined, quiet);
    assert.deepEqual(r.stopped, []);
    assert.equal(f.comments.length, 2);
    for (const id of section()) assert.equal(f.store.get(id).in_trash, true, `${id} deleted`);
    assert.deepEqual(f.alive("page1"), [ids.intro]);
  });

  it("P3: splitting long text never cuts an emoji in half", () => {
    const s = "a".repeat(1999) + "😀" + "b".repeat(2500);
    const pieces = splitText(s);
    assert.equal(pieces.join(""), s);
    for (const p of pieces) {
      assert.ok(p.length <= 2000);
      assert.ok(p.isWellFormed(), "no unpaired surrogate");
    }
  });

  it("P3: a plan path must end in .json, so the preview can't overwrite it", () => {
    assert.throws(() => checkPlanPath(join(dir, "plan")), /must end in \.json/);
    const p = checkPlanPath(join(dir, "plan.json"));
    assert.notEqual(p.md, join(dir, "plan.json"));
    assert.notEqual(p.progress, join(dir, "plan.json"));
  });

  it("P3: plan, preview and progress files are readable only by their owner", () => {
    const path = join(dir, "plan.json");
    writeFileSync(path, "old");
    chmodSync(path, 0o644);
    writePrivate(path, "new");
    assert.equal(statSync(path).mode & 0o777, 0o600);
  });
});
