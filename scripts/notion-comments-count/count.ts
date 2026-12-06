// Read-only count of long page-level comments in Work Hub tasks, per project and status.
// Node >= 22.18 (strips TypeScript types by default).
//
//   node count.ts          prints a table; writes nothing to Notion and nothing to disk
//   node --test count.test.ts
//
// `Status:` comments are skipped. The API lists unresolved comments only. The token is read
// from the macOS Keychain and kept in memory only; nothing about task content is printed
// (only counts and lengths).
import { execFileSync } from "node:child_process";
// The SDK is CommonJS: Node 22/24 can't detect its named exports, so import the default and destructure.
import notionClient from "@notionhq/client";
import { collect, summarize } from "./lib.ts";
const { Client } = notionClient;

const TASKS_DS = "425542b5-bc6e-8186-a312-000b31c26489";
const PROJECTS_DS = "425542b5-bc6e-81a0-8656-000b3f3bb4e5";
const MIN_INTERVAL_MS = 350; // stay under ~3 requests/s

let lastCall = 0;
let callCount = 0;
const throttledFetch: typeof fetch = async (input, init) => {
  const wait = lastCall + MIN_INTERVAL_MS - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastCall = Date.now();
  callCount++;
  return fetch(input, init);
};

function client() {
  const token = execFileSync(
    "security",
    ["find-generic-password", "-s", "scorcio", "-a", process.env.USER ?? "", "-w"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
  ).trim();
  return new Client({ auth: token, notionVersion: "2026-03-11", fetch: throttledFetch });
}

try {
  const rows = await collect(client(), TASKS_DS, PROJECTS_DS);
  console.log(summarize(rows).join("\n"));
  console.log(`\nAPI calls: ${callCount}`);
} catch (e: any) {
  console.error(`Error: ${e.code ?? ""} ${e.status ?? ""} ${e.message} (API calls so far: ${callCount})`);
  process.exitCode = 1;
}
