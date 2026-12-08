// Tests for the launcher's logic: no browser, no window manager, no Notion. Local HTTP servers on a
// free port stand in for the dashboard. Run: node --test lib.test.ts
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import {
  UserError,
  checkHealth,
  findAppWindow,
  findOnPath,
  formatPidRecord,
  isBuildStale,
  isExactVersion,
  parseLsofCwd,
  parseReflogTime,
  loadWorkspace,
  matchProject,
  nvmNodePath,
  docUrl,
  pageTarget,
  parseNotionId,
  parseOptions,
  parsePidRecord,
  projectUrl,
  taskUrl,
  psEnv,
  satisfiesServerNode,
  serverEnv,
  statePaths,
  waitForHealth,
  type Health,
  type WorkspaceRefs,
} from "./lib.ts";

/** A local server answering every request with the given status and body; resolves to its base URL. */
async function serve(status: number, body: string): Promise<{ base: string; server: Server }> {
  const server = createServer((_req, res) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  return { base: `http://127.0.0.1:${address.port}`, server };
}

const servers: Server[] = [];
after(() => servers.forEach((s) => s.close()));
async function base(status: number, body: string): Promise<string> {
  const { base, server } = await serve(status, body);
  servers.push(server);
  return base;
}

/** A made-up page ID, in the app's form and in the dashed form the API uses. */
const ID = "1a2b3c4d5e6f40718293a4b5c6d7e8f9";
const ID_DASHED = "1A2B3C4D-5E6F-4071-8293-A4B5C6D7E8F9";

describe("parseOptions", () => {
  it("defaults to opening the dashboard", () => {
    assert.deepEqual(parseOptions([]), { project: undefined, task: undefined, doc: undefined, restart: false, stop: false, help: false });
  });

  it("reads --project in both forms, trimmed", () => {
    assert.equal(parseOptions(["--project", "Garden"]).project, "Garden");
    assert.equal(parseOptions(["--project= Garden "]).project, "Garden");
  });

  it("rejects unknown options, stray words, an empty project and --stop with others (exit code 2)", () => {
    for (const argv of [["--nope"], ["garden"], ["--project", " "], ["--stop", "--restart"], ["--stop", "--project", "x"]]) {
      assert.throws(() => parseOptions(argv), (e: unknown) => e instanceof UserError && e.exitCode === 2, argv.join(" "));
    }
  });

  it("reads --task and --doc as page IDs in the app's form", () => {
    assert.equal(parseOptions(["--task", ID_DASHED]).task, ID);
    assert.equal(parseOptions([`--doc=https://app.notion.com/p/${ID}`]).doc, ID);
  });

  it("rejects a page that isn't an ID or a Notion link, two targets, and --stop with a page (exit code 2)", () => {
    for (const argv of [
      ["--task", "Water the tomatoes"],
      ["--doc", ""],
      ["--task", ID, "--doc", ID],
      ["--project", "Garden", "--task", ID],
      ["--stop", "--doc", ID],
    ]) {
      assert.throws(() => parseOptions(argv), (e: unknown) => e instanceof UserError && e.exitCode === 2, argv.join(" "));
    }
  });
});

describe("checkHealth", () => {
  it("is ours when the app names itself", async () => {
    assert.equal(await checkHealth(await base(200, '{"app":"scorcio"}')), "ours");
  });

  it("is other for another app, an error status or a body that isn't JSON", async () => {
    assert.equal(await checkHealth(await base(200, '{"app":"something-else"}')), "other");
    assert.equal(await checkHealth(await base(404, '{"app":"scorcio"}')), "other");
    assert.equal(await checkHealth(await base(200, "<html>")), "other");
  });

  it("is down when nothing listens", async () => {
    const { base: url, server } = await serve(200, "");
    await new Promise((resolve) => server.close(resolve));
    assert.equal(await checkHealth(url), "down");
  });

  it("is other when the server doesn't answer in time", async () => {
    const server = createServer(() => {}); // never answers
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    servers.push(server);
    const address = server.address();
    assert.ok(address && typeof address === "object");
    assert.equal(await checkHealth(`http://127.0.0.1:${address.port}`, fetch, 100), "other");
    server.closeAllConnections();
  });
});

describe("waitForHealth", () => {
  it("returns as soon as the server is ours", async () => {
    const answers: Health[] = ["down", "down", "ours", "down"];
    let calls = 0;
    assert.equal(await waitForHealth(1000, async () => answers[calls++], 1), "ours");
    assert.equal(calls, 3);
  });

  it("gives up after the time and returns the last answer", async () => {
    let clock = 0;
    const result = await waitForHealth(
      300,
      async () => {
        clock += 100;
        return "down";
      },
      1,
      () => clock,
    );
    assert.equal(result, "down");
    assert.equal(clock, 300);
  });
});

describe("matchProject", () => {
  const projects = [
    { id: "a", name: "Garden Planner" },
    { id: "b", name: "Garden" },
    { id: "c", name: "Recipe Box" },
    { id: "d", name: "Reading List" },
  ];

  it("prefers an exact name, in any case", () => {
    assert.deepEqual(matchProject(projects, "garden"), { kind: "found", project: projects[1] });
  });

  it("takes a unique start of a name", () => {
    assert.deepEqual(matchProject(projects, "rec"), { kind: "found", project: projects[2] });
  });

  it("lists the matches when the start isn't unique", () => {
    assert.deepEqual(matchProject(projects, "re"), { kind: "ambiguous", matches: [projects[2], projects[3]] });
  });

  it("finds nothing for an unknown name", () => {
    assert.deepEqual(matchProject(projects, "zzz"), { kind: "none" });
  });

  it("ignores a leading emoji in names and in the query", () => {
    const withEmoji = [{ id: "e", name: "🌱 Seed Bank" }, ...projects];
    assert.deepEqual(matchProject(withEmoji, "seed"), { kind: "found", project: withEmoji[0] });
    assert.deepEqual(matchProject(withEmoji, "🌱 seed bank"), { kind: "found", project: withEmoji[0] });
  });

  it("matches nothing for a query without letters or digits", () => {
    assert.deepEqual(matchProject(projects, "🌱 "), { kind: "none" });
  });
});

describe("loadWorkspace", () => {
  it("reads projects, tasks and docs, keeping only the fields it needs and well-formed rows", async () => {
    const url = await base(
      200,
      JSON.stringify({
        projects: [{ id: "a", name: "Garden", area: null }, { id: 3 }],
        tasks: [{ id: "t", name: "Water the tomatoes", projectId: "a", status: "todo" }, { id: "u", name: "No project field" }],
        docs: [{ id: "d", name: "Planting plan", projectId: null }],
      }),
    );
    assert.deepEqual(await loadWorkspace(url), {
      projects: [{ id: "a", name: "Garden" }],
      tasks: [{ id: "t", name: "Water the tomatoes", projectId: "a" }],
      docs: [{ id: "d", name: "Planting plan", projectId: null }],
    });
  });

  it("passes on the server's error message", async () => {
    const url = await base(503, JSON.stringify({ error: "No Notion token in the Keychain." }));
    await assert.rejects(loadWorkspace(url), /No Notion token in the Keychain/);
  });

  it("fails clearly when tasks or docs are missing", async () => {
    const url = await base(200, JSON.stringify({ projects: [] }));
    await assert.rejects(loadWorkspace(url), (e: unknown) => e instanceof UserError && /Couldn't read the workspace/.test(e.message));
  });
});

describe("parseNotionId", () => {
  it("takes the ID with or without dashes, in any case", () => {
    assert.equal(parseNotionId(ID), ID);
    assert.equal(parseNotionId(` ${ID.toUpperCase()} `), ID);
    assert.equal(parseNotionId(ID_DASHED), ID);
  });

  it("takes the ID out of Notion page links", () => {
    for (const link of [
      `https://app.notion.com/p/${ID}`,
      `https://app.notion.com/p/${ID}?pvs=204`,
      `https://www.notion.so/garden-club/Water-the-tomatoes-${ID}`,
      `https://www.notion.so/${ID}#0f1e2d3c4b5a69788796a5b4c3d2e1f0`,
      `https://garden-club.notion.site/Planting-plan-${ID}`,
    ]) {
      assert.equal(parseNotionId(link), ID, link);
    }
  });

  it("takes the page, not the database, from a view with the page open on the side (?p=)", () => {
    assert.equal(parseNotionId(`https://www.notion.so/garden-club/ffffffffffffffffffffffffffffffff?v=eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee&p=${ID}&pm=s`), ID);
  });

  it("is null for names, other hosts, other schemes and links without a page ID", () => {
    for (const input of [
      "",
      "Water the tomatoes",
      `${ID}0`,
      `https://example.com/p/${ID}`,
      `https://notion.so.example.com/${ID}`,
      `ftp://www.notion.so/${ID}`,
      "https://www.notion.so/garden-club",
      `https://www.notion.so/garden-club/x?p=not-an-id`,
    ]) {
      assert.equal(parseNotionId(input), null, input);
    }
  });
});

describe("pageTarget", () => {
  const BASE = "http://127.0.0.1:4310";
  const workspace: WorkspaceRefs = {
    projects: [{ id: "p1", name: "Garden" }],
    tasks: [
      { id: "t1", name: "Water the tomatoes", projectId: "p1" },
      { id: "t2", name: "Buy seeds", projectId: null },
    ],
    docs: [
      { id: "d1", name: "Planting plan", projectId: "p1" },
      { id: "d2", name: "Loose notes", projectId: null },
    ],
  };

  it("opens a task over its project's list", () => {
    assert.deepEqual(pageTarget(workspace, "task", "t1", BASE), {
      url: `${BASE}/project?id=p1&task=t1`,
      label: 'Task "Water the tomatoes"',
    });
  });

  it("opens a task without a project over the home page", () => {
    assert.equal(pageTarget(workspace, "task", "t2", BASE).url, `${BASE}/?task=t2`);
  });

  it("shows a doc's row in its project's Docs tab", () => {
    assert.deepEqual(pageTarget(workspace, "doc", "d1", BASE), {
      url: `${BASE}/project/docs?id=p1#doc-d1`,
      label: 'Doc "Planting plan"',
    });
  });

  it("says when the ID belongs to the other kind of page", () => {
    assert.throws(() => pageTarget(workspace, "task", "d1", BASE), /is a doc, not a task: use --doc/);
    assert.throws(() => pageTarget(workspace, "doc", "t1", BASE), /is a task, not a doc: use --task/);
  });

  it("says when the ID isn't in the workspace, or the doc has no project", () => {
    assert.throws(() => pageTarget(workspace, "task", "zz", BASE), (e: unknown) => e instanceof UserError && /No task with ID zz/.test(e.message));
    assert.throws(() => pageTarget(workspace, "doc", "d2", BASE), /"Loose notes" has no project/);
  });
});

describe("findAppWindow", () => {
  it("finds the app window by its title, not a normal Chrome window", () => {
    const list = [
      "0x02a00007  0 host Scorcio - Google Chrome",
      "0x03c00004  0 host Docs · Scorcio",
      "0x03c00009 -1 host Scorcio",
    ].join("\n");
    assert.equal(findAppWindow(list), "0x03c00004");
  });

  it("finds nothing in an empty list or the demo", () => {
    assert.equal(findAppWindow(""), null);
    assert.equal(findAppWindow("0x01 0 host Scorcio (demo)"), null);
  });

  it("skips demo pages and the product page listed before the local app", () => {
    const list = [
      "0x01 0 host Project · Scorcio (demo)", // every demo title ends in "(demo)" (title template)
      "0x02 0 host Docs · Scorcio (demo)",
      "0x03 0 host Not found · Scorcio - Google Chrome", // the product page's 404 in a normal window
      "0x04 0 host Project · Scorcio",
    ].join("\n");
    assert.equal(findAppWindow(list), "0x04");
  });
});

describe("statePaths", () => {
  it("uses ~/Library on macOS", () => {
    assert.deepEqual(statePaths("darwin", {}, "/Users/u"), {
      logFile: "/Users/u/Library/Logs/scorcio/server.log",
      pidFile: "/Users/u/Library/Application Support/scorcio/server.pid",
      lockFile: "/Users/u/Library/Application Support/scorcio/server.starting",
    });
  });

  it("uses XDG_STATE_HOME on Linux, or ~/.local/state when it's unset or relative", () => {
    assert.equal(statePaths("linux", { XDG_STATE_HOME: "/s" }, "/home/u").logFile, "/s/scorcio/server.log");
    assert.equal(statePaths("linux", { XDG_STATE_HOME: "rel" }, "/home/u").pidFile, "/home/u/.local/state/scorcio/server.pid");
    assert.equal(statePaths("linux", {}, "/home/u").logFile, "/home/u/.local/state/scorcio/server.log");
  });
});

describe("isBuildStale", () => {
  it("is stale only when the last commit is newer than the build", () => {
    assert.equal(isBuildStale(2_000_000, 2_001), true);
    assert.equal(isBuildStale(2_000_000, 2_000), false);
  });
});

describe("parseReflogTime", () => {
  it("reads the unix time of the last HEAD move", () => {
    assert.equal(parseReflogTime("HEAD@{1796271431}\n"), 1796271431);
  });

  it("is null for an empty reflog or another format", () => {
    assert.equal(parseReflogTime(""), null);
    assert.equal(parseReflogTime("HEAD@{0}x"), null);
    assert.equal(parseReflogTime("HEAD@{2 hours ago}"), null);
  });
});

describe("parseLsofCwd", () => {
  it("reads the folder line", () => {
    assert.equal(parseLsofCwd("p123\nfcwd\nn/Users/u/dev/scorcio\n"), "/Users/u/dev/scorcio");
  });

  it("is null without a folder line", () => {
    assert.equal(parseLsofCwd("p123\n"), null);
  });
});

describe("findOnPath", () => {
  const dir = mkdtempSync(join(tmpdir(), "scorcio-"));
  after(() => rmSync(dir, { recursive: true, force: true }));

  it("returns the first executable of the names, and skips files that aren't executable", () => {
    writeFileSync(join(dir, "plain"), "");
    writeFileSync(join(dir, "chromium"), "");
    chmodSync(join(dir, "chromium"), 0o755);
    assert.equal(findOnPath(["google-chrome", "plain", "chromium"], `/nonexistent:${dir}`), join(dir, "chromium"));
    assert.equal(findOnPath(["google-chrome"], dir), null);
  });
});

describe("matchProject, Unicode", () => {
  it("matches an accented name typed as letter + accent", () => {
    const projects = [{ id: "a", name: "Café Menu" }];
    assert.deepEqual(matchProject(projects, "café"), { kind: "found", project: projects[0] });
  });
});

describe("satisfiesServerNode", () => {
  it("accepts >=26.13.1 <27 only", () => {
    for (const ok of ["26.13.1", "v26.13.1", "26.13.2", "26.14.0"]) assert.ok(satisfiesServerNode(ok), ok);
    for (const no of ["26.13.0", "26.2.9", "24.2.0", "27.0.0", "nonsense"]) assert.ok(!satisfiesServerNode(no), no);
  });
});

describe("nvmNodePath", () => {
  it("uses NVM_DIR when absolute, else ~/.nvm, and accepts a leading v", () => {
    assert.equal(nvmNodePath("26.13.1", { NVM_DIR: "/opt/nvm" }, "/Users/u"), "/opt/nvm/versions/node/v26.13.1/bin/node");
    assert.equal(nvmNodePath("v26.13.1\n", { NVM_DIR: "rel" }, "/Users/u"), "/Users/u/.nvm/versions/node/v26.13.1/bin/node");
  });
});

describe("serverEnv", () => {
  it("passes only what the server needs, without secrets or NODE_OPTIONS, and fixes the build's settings", () => {
    const env = serverEnv({
      PATH: "/usr/bin",
      HOME: "/Users/u",
      NOTION_TOKEN: "fake-secret",
      NODE_OPTIONS: "--inspect=0.0.0.0:9229",
      DATA_SOURCE: "demo",
      NODE_ENV: "development",
    });
    assert.deepEqual(env, { PATH: "/usr/bin", HOME: "/Users/u", NODE_ENV: "production", DATA_SOURCE: "notion" });
  });
});

describe("PID record", () => {
  it("round-trips the process ID and start time", () => {
    const record = { pid: 4242, started: "Thu Dec  3 05:12:01 2026" };
    assert.deepEqual(parsePidRecord(formatPidRecord(record)), record);
  });

  it("rejects the old format without a start time, and bad numbers", () => {
    assert.equal(parsePidRecord("4242\n"), null);
    assert.equal(parsePidRecord("1\nThu Dec  3 05:12:01 2026\n"), null);
    assert.equal(parsePidRecord("abc\nx\n"), null);
  });
});

describe("isExactVersion", () => {
  it("accepts only an exact release version, with or without v", () => {
    for (const ok of ["26.13.1", "v26.13.1", " 26.13.1\n"]) assert.ok(isExactVersion(ok), ok);
    for (const no of ["26.13.1-rc.1", "lts/*", "26", "26.13", "node", "26.13.1 # pinned"]) assert.ok(!isExactVersion(no), no);
  });

  it("is what satisfiesServerNode requires too", () => {
    assert.ok(!satisfiesServerNode("26.13.1-rc.1"));
  });
});

describe("psEnv", () => {
  it("fixes time zone and language, keeps only PATH", () => {
    assert.deepEqual(psEnv({ PATH: "/usr/bin", TZ: "EST5", LANG: "it_IT.UTF-8", LC_ALL: "it_IT.UTF-8", HOME: "/Users/u" }), {
      PATH: "/usr/bin",
      TZ: "UTC0",
      LC_ALL: "C",
    });
  });
});
