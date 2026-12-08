// The launcher's logic, kept free of side effects where possible so it can be tested without a
// server, a browser or a window manager. cli.ts wires it to the real processes.
import { accessSync, constants } from "node:fs";
import { delimiter, join } from "node:path";
import { parseArgs } from "node:util";

export const HOST = "127.0.0.1";
export const PORT = 4310;
export const BASE_URL = `http://${HOST}:${PORT}`;
/** What GET /api/health answers in this app (app/api/health/route.local.ts). */
export const APP_ID = "scorcio";
/** Every page title of the app ends with this (the window title on Linux). */
export const TITLE_SUFFIX = "Scorcio";

/** A problem the user can fix: its message is printed without a stack. */
export class UserError extends Error {
  name = "UserError";
  readonly exitCode: number;
  constructor(message: string, exitCode = 1) {
    super(message);
    this.exitCode = exitCode;
  }
}

export const USAGE = `Usage: scorcio [--project <name> | --task <page> | --doc <page>] [--restart] [--stop]

Starts the local dashboard server (${BASE_URL}) if it isn't running, then opens the
dashboard's Chrome app window, or brings it to the front if it's already open.

  --project <name>  open a project: its exact name, or the unique start of it (any case)
  --task <page>     open a task in its project: its Notion page ID or link
  --doc <page>      show a doc's row in its project's Docs tab: its Notion page ID or link
  --restart         stop the server and start it again (after a new build), then open
  --stop            stop the server started by this command, and open nothing
  -h, --help        show this help`;

export interface Options {
  project?: string;
  /** A task's page ID, in the app's form (32 hex digits, no dashes). */
  task?: string;
  /** A doc's page ID, in the app's form. */
  doc?: string;
  restart: boolean;
  stop: boolean;
  help: boolean;
}

export function parseOptions(argv: string[]): Options {
  let values;
  let tokens;
  try {
    ({ values, tokens } = parseArgs({
      args: argv,
      strict: true,
      allowPositionals: false,
      tokens: true,
      options: {
        project: { type: "string" },
        task: { type: "string" },
        doc: { type: "string" },
        restart: { type: "boolean", default: false },
        stop: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    }));
  } catch (e) {
    // Node's message quotes the token it rejects: escape it, keep the usage below it as it is.
    throw new UserError(`${printable(e instanceof Error ? e.message : String(e))}\n\n${USAGE}`, 2);
  }
  // parseArgs keeps only the last of repeated values: a repeated target would drop the others unseen.
  for (const name of ["project", "task", "doc"]) {
    if (tokens.filter((t) => t.kind === "option" && t.name === name).length > 1) {
      throw new UserError(`--${name} is given more than once: give it once.`, 2);
    }
  }
  const project = values.project?.trim();
  if (values.project !== undefined && !project) throw new UserError("--project needs a project name.", 2);
  const task = pageOption("task", values.task);
  const doc = pageOption("doc", values.doc);
  const targets = [project && "--project", task && "--task", doc && "--doc"].filter(Boolean);
  if (targets.length > 1) throw new UserError(`${targets.join(" and ")} can't be combined: give one.`, 2);
  if (values.stop && (values.restart || targets.length > 0)) {
    throw new UserError("--stop can't be combined with --restart, --project, --task or --doc.", 2);
  }
  return { project, task, doc, restart: values.restart, stop: values.stop, help: values.help };
}

function pageOption(name: "task" | "doc", value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const id = parseNotionId(value);
  if (!id) throw new UserError(`--${name} needs a Notion page ID or a Notion link to the page, not "${printable(value.trim())}".`, 2);
  return id;
}

/**
 * Text from Notion or the command line, safe to print on one terminal line: control characters (a
 * newline, an escape sequence) and bidirectional overrides are shown as \u{…} instead of acting.
 */
export function printable(text: string): string {
  return text.replace(/[\p{Cc}\p{Bidi_Control}]/gu, (c) => `\\u{${c.codePointAt(0)!.toString(16)}}`);
}

const COMPACT_ID = /^[0-9a-f]{32}$/i;
const DASHED_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A page URL's last path segment: "<id>" or "<Title-words>-<id>". */
const SEGMENT_ID = /(?:^|-)([0-9a-f]{32})$/i;

function isNotionHost(host: string): boolean {
  return ["notion.so", "notion.com", "notion.site"].some((domain) => host === domain || host.endsWith(`.${domain}`));
}

/**
 * A page ID in the app's form (32 lowercase hex digits, no dashes) from what a person or an agent
 * copies: the ID with or without dashes, or a Notion link to the page. Links: app.notion.com/p/<id>,
 * notion.so/<workspace>/<Title>-<id>, and a database view with the page open on the side
 * (…?v=<view>&p=<id>), where the page is in the query string. Null for anything else.
 */
export function parseNotionId(input: string): string | null {
  const text = input.trim();
  if (COMPACT_ID.test(text) || DASHED_ID.test(text)) return text.replaceAll("-", "").toLowerCase();
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if ((url.protocol !== "https:" && url.protocol !== "http:") || !isNotionHost(url.hostname)) return null;
  const peek = url.searchParams.get("p");
  if (peek !== null) return COMPACT_ID.test(peek) ? peek.toLowerCase() : null;
  const segment = url.pathname.split("/").filter(Boolean).at(-1) ?? "";
  const match = SEGMENT_ID.exec(segment);
  return match ? match[1].toLowerCase() : null;
}

/**
 * ours: the dashboard answers. down: nothing listens on the port. other: something else answers
 * (another program, or a server without /api/health), or it doesn't answer in time.
 */
export type Health = "ours" | "down" | "other";

export async function checkHealth(base = BASE_URL, fetchImpl: typeof fetch = fetch, timeoutMs = 500): Promise<Health> {
  let res: Response;
  try {
    res = await fetchImpl(`${base}/api/health`, { signal: AbortSignal.timeout(timeoutMs), redirect: "manual" });
  } catch (e) {
    return connectionRefused(e) ? "down" : "other";
  }
  if (!res.ok) return "other";
  try {
    const body = (await res.json()) as { app?: unknown };
    return body?.app === APP_ID ? "ours" : "other";
  } catch {
    return "other";
  }
}

function connectionRefused(e: unknown): boolean {
  const cause = e instanceof Error ? (e.cause as { code?: string } | undefined) : undefined;
  return cause?.code === "ECONNREFUSED";
}

/** Checks every intervalMs until the server is ours or the time is up; returns the last answer. */
export async function waitForHealth(
  totalMs: number,
  check: () => Promise<Health> = () => checkHealth(),
  intervalMs = 100,
  now: () => number = () => performance.now(),
): Promise<Health> {
  const end = now() + totalMs;
  for (;;) {
    const health = await check();
    if (health === "ours" || now() >= end) return health;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

export interface ProjectRef {
  id: string;
  name: string;
}

export type ProjectMatch =
  | { kind: "found"; project: ProjectRef }
  | { kind: "none" }
  | { kind: "ambiguous"; matches: ProjectRef[] };

/**
 * Exact name first, then a name that starts with the query, if only one does. Ignores case and
 * leading emoji, symbols and spaces (project names often start with an emoji).
 */
export function matchProject(projects: ProjectRef[], query: string): ProjectMatch {
  // NFC: an accented letter typed as one character or as letter + accent compares the same.
  const key = (text: string) => text.normalize("NFC").replace(/^[^\p{L}\p{N}]+/u, "").trim().toLocaleLowerCase();
  const q = key(query);
  if (!q) return { kind: "none" };
  const name = (p: ProjectRef) => key(p.name);
  const exact = projects.filter((p) => name(p) === q);
  if (exact.length === 1) return { kind: "found", project: exact[0] };
  if (exact.length > 1) return { kind: "ambiguous", matches: exact };
  const start = projects.filter((p) => name(p).startsWith(q));
  if (start.length === 1) return { kind: "found", project: start[0] };
  if (start.length > 1) return { kind: "ambiguous", matches: start };
  return { kind: "none" };
}

/** A task or a doc as the launcher needs it. */
export interface PageRef {
  id: string;
  name: string;
  projectId: string | null;
}

export interface WorkspaceRefs {
  projects: ProjectRef[];
  tasks: PageRef[];
  docs: PageRef[];
}

/**
 * Reads projects, tasks and docs from the running server's workspace (its snapshot of Notion, brought
 * up to date with a "changed since" query when the last check is older than a few seconds).
 */
export async function loadWorkspace(base = BASE_URL, fetchImpl: typeof fetch = fetch, timeoutMs = 10_000): Promise<WorkspaceRefs> {
  let res: Response;
  try {
    res = await fetchImpl(`${base}/api/workspace`, { signal: AbortSignal.timeout(timeoutMs) });
  } catch {
    throw new UserError("Couldn't read the workspace from the dashboard server.");
  }
  const body = (await res.json().catch(() => null)) as { projects?: unknown; tasks?: unknown; docs?: unknown; error?: unknown } | null;
  if (!res.ok) {
    const reason = typeof body?.error === "string" ? printable(body.error) : `HTTP ${res.status}`;
    throw new UserError(`Couldn't read the workspace: ${reason}`);
  }
  if (!body || !Array.isArray(body.projects) || !Array.isArray(body.tasks) || !Array.isArray(body.docs)) {
    throw new UserError("Couldn't read the workspace: the dashboard server's answer was incomplete (no list of projects, tasks or docs).");
  }
  return {
    projects: body.projects
      .filter((p): p is ProjectRef => typeof p?.id === "string" && typeof p?.name === "string")
      .map(({ id, name }) => ({ id, name })),
    tasks: pageRefs(body.tasks),
    docs: pageRefs(body.docs),
  };
}

function pageRefs(rows: unknown[]): PageRef[] {
  return rows
    .filter(
      (r): r is PageRef =>
        typeof (r as PageRef)?.id === "string" &&
        typeof (r as PageRef)?.name === "string" &&
        ((r as PageRef).projectId === null || typeof (r as PageRef).projectId === "string"),
    )
    .map(({ id, name, projectId }) => ({ id, name, projectId }));
}

export function projectUrl(id: string, base = BASE_URL): string {
  return `${base}/project?id=${encodeURIComponent(id)}`;
}

/** The task window over its project's list, or over the home page when the task has no project. */
export function taskUrl(task: PageRef, base = BASE_URL): string {
  const taskParam = `task=${encodeURIComponent(task.id)}`;
  return task.projectId === null ? `${base}/?${taskParam}` : `${projectUrl(task.projectId, base)}&${taskParam}`;
}

/** The project's Docs tab, scrolled to the doc's row (the #doc-<id> anchor highlights it). */
export function docUrl(doc: PageRef & { projectId: string }, base = BASE_URL): string {
  return `${base}/project/docs?id=${encodeURIComponent(doc.projectId)}#doc-${encodeURIComponent(doc.id)}`;
}

export interface Target {
  url: string;
  /** What the command reports, e.g. Task "Water the tomatoes". */
  label: string;
}

/** True when the ID is a task or a doc in the workspace, whichever was asked for. */
function knowsPage(workspace: WorkspaceRefs, id: string): boolean {
  return workspace.tasks.some((p) => p.id === id) || workspace.docs.some((p) => p.id === id);
}

/** Where --task or --doc opens, or a UserError that says why it can't. */
export function pageTarget(workspace: WorkspaceRefs, kind: "task" | "doc", id: string, base = BASE_URL): Target {
  const list = kind === "task" ? workspace.tasks : workspace.docs;
  const page = list.find((p) => p.id === id);
  if (!page) {
    const other = kind === "task" ? "doc" : "task";
    const isOther = (kind === "task" ? workspace.docs : workspace.tasks).some((p) => p.id === id);
    throw new UserError(
      isOther
        ? `${id} is a ${other}, not a ${kind}: use --${other}.`
        : `No ${kind} with ID ${id} in the dashboard's workspace (the Work Hub ${kind === "task" ? "Tasks" : "Documents"} database).`,
    );
  }
  const name = printable(page.name);
  // A project the workspace doesn't have (e.g. moved to the trash) shows "Project not found".
  const project = page.projectId === null ? undefined : workspace.projects.find((p) => p.id === page.projectId);
  if (kind === "task") {
    // Without a known project, the task window opens over the home page.
    return { url: taskUrl({ ...page, projectId: project ? project.id : null }, base), label: `Task "${name}"` };
  }
  if (page.projectId === null) {
    throw new UserError(`The doc "${name}" has no project, so the dashboard has no Docs tab to show it in.`);
  }
  if (!project) {
    throw new UserError(`The doc "${name}" belongs to a project the dashboard doesn't have (in the trash, or outside the Projects database).`);
  }
  return { url: docUrl({ ...page, projectId: project.id }, base), label: `Doc "${name}"` };
}

/** Just over the server's MIN_CHECK_GAP_MS (5 s): a request after it makes the server ask Notion again. */
export const RECHECK_MS = 5_500;

/**
 * pageTarget, with one more look when the ID is in neither list: the server may have answered from a
 * snapshot a few seconds old (another tab's check), before the page was created.
 */
export async function resolvePage(
  kind: "task" | "doc",
  id: string,
  load: () => Promise<WorkspaceRefs> = () => loadWorkspace(),
  wait: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  onRecheck: () => void = () => {},
  base = BASE_URL,
): Promise<Target> {
  let workspace = await load();
  if (!knowsPage(workspace, id)) {
    onRecheck();
    await wait(RECHECK_MS);
    workspace = await load();
  }
  return pageTarget(workspace, kind, id, base);
}

/**
 * The first Chrome app window of the dashboard in `wmctrl -l` output (Linux, X11). Each line is
 * "<window id> <desktop> <host> <title>"; the app's titles end with "Scorcio", which a
 * normal Chrome window's title doesn't ("… - Google Chrome").
 */
export function findAppWindow(wmctrlList: string): string | null {
  for (const line of wmctrlList.split("\n")) {
    const match = /^(0x[0-9a-f]+)\s+\S+\s+\S+\s+(.*)$/i.exec(line.trim());
    if (match && match[2].trimEnd().endsWith(TITLE_SUFFIX)) return match[1];
  }
  return null;
}

export interface StatePaths {
  logFile: string;
  pidFile: string;
  /** Exists while one run starts the server. */
  lockFile: string;
}

/** macOS: log in ~/Library/Logs (Console.app shows it). Linux: $XDG_STATE_HOME or ~/.local/state. */
export function statePaths(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, home: string): StatePaths {
  if (platform === "darwin") {
    return {
      logFile: join(home, "Library", "Logs", "scorcio", "server.log"),
      pidFile: join(home, "Library", "Application Support", "scorcio", "server.pid"),
      lockFile: join(home, "Library", "Application Support", "scorcio", "server.starting"),
    };
  }
  const state = env.XDG_STATE_HOME?.startsWith("/") ? env.XDG_STATE_HOME : join(home, ".local", "state");
  const dir = join(state, "scorcio");
  return { logFile: join(dir, "server.log"), pidFile: join(dir, "server.pid"), lockFile: join(dir, "server.starting") };
}

/** True when HEAD moved (or was committed) after the production build. */
export function isBuildStale(buildTimeMs: number, headTimeSec: number): boolean {
  return headTimeSec * 1000 > buildTimeMs;
}

/** The time in `git reflog -1 --date=unix --format=%gd` output ("HEAD@{1764750000}"), in seconds. */
export function parseReflogTime(out: string): number | null {
  const match = /\@\{(\d+)\}$/.exec(out.trim());
  return match ? Number(match[1]) : null;
}

/** The folder in `lsof -a -p <pid> -d cwd -Fn` output: the line that starts with "n". */
export function parseLsofCwd(out: string): string | null {
  const line = out.split("\n").find((l) => l.startsWith("n/"));
  return line ? line.slice(1) : null;
}

/** The first of the names that is an executable file on PATH, or null. */
export function findOnPath(names: string[], pathVar = process.env.PATH ?? ""): string | null {
  for (const name of names) {
    for (const dir of pathVar.split(delimiter)) {
      if (!dir) continue;
      const candidate = join(dir, name);
      try {
        accessSync(candidate, constants.X_OK);
        return candidate;
      } catch {
        // not here
      }
    }
  }
  return null;
}

export const LINUX_CHROME = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"];

/**
 * macOS: finds a Chrome window whose active tab shows the dashboard, optionally moves it to the
 * target URL, and brings it to the front. Answers "focused" or "none". Never starts Chrome.
 * Arguments: the two dashboard origins, then the target URL ("" keeps the page).
 */
export const FOCUS_SCRIPT = `on run argv
  set originA to item 1 of argv
  set originB to item 2 of argv
  set target to item 3 of argv
  if application "Google Chrome" is not running then return "none"
  tell application "Google Chrome"
    repeat with w in windows
      set u to URL of active tab of w
      if u starts with originA or u starts with originB then
        if target is not "" then set URL of active tab of w to target
        set index of w to 1
        activate
        return "focused"
      end if
    end repeat
  end tell
  return "none"
end run`;

export function formatSeconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`;
}

/** The Node versions the dashboard server runs on: package.json "engines", >=26.13.1 <27. */
export const SERVER_NODE_MIN = "26.13.1";
const SERVER_NODE_BELOW_MAJOR = 27;

/** An exact release version, "26.13.1" or "v26.13.1": no pre-release suffix, alias or comment. */
function parseVersion(version: string): [number, number, number] | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(version.trim());
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

export function isExactVersion(version: string): boolean {
  return parseVersion(version) !== null;
}

export function satisfiesServerNode(version: string): boolean {
  const v = parseVersion(version);
  const min = parseVersion(SERVER_NODE_MIN)!;
  if (!v || v[0] >= SERVER_NODE_BELOW_MAJOR) return false;
  for (let i = 0; i < 3; i++) if (v[i] !== min[i]) return v[i] > min[i];
  return true;
}

/** Where nvm installs a Node version: $NVM_DIR (absolute) or ~/.nvm. */
export function nvmNodePath(version: string, env: NodeJS.ProcessEnv, home: string): string {
  const dir = env.NVM_DIR?.startsWith("/") ? env.NVM_DIR : join(home, ".nvm");
  return join(dir, "versions", "node", `v${version.trim().replace(/^v/, "")}`, "bin", "node");
}

/**
 * The environment of the detached server: only what it needs, never the whole shell. A secret
 * exported for another tool doesn't reach it, NODE_OPTIONS (e.g. --inspect, a debugger port) is
 * dropped, and DATA_SOURCE is always the local build's.
 */
const SERVER_ENV_KEYS = [
  "PATH", // the server runs `security` (macOS Keychain)
  "HOME",
  "USER",
  "LOGNAME",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "TMPDIR",
  "TZ",
  // Linux session bus and runtime folder, for a keyring read (task 24)
  "XDG_RUNTIME_DIR",
  "DBUS_SESSION_BUS_ADDRESS",
];

export function serverEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of SERVER_ENV_KEYS) {
    const value = env[key];
    if (value !== undefined) out[key] = value;
  }
  return { ...out, NODE_ENV: "production", DATA_SOURCE: "notion" };
}

/**
 * The PID file holds the process ID and its start time (`ps -o lstart=`), so a reused process
 * number after a reboot can't pass for the server.
 */
export interface PidRecord {
  pid: number;
  started: string;
}

/**
 * The environment for every `ps` call that reads a start time: `ps -o lstart=` prints it in the
 * caller's time zone and language, so a shell with another TZ or LC_* would see another text for
 * the same process.
 */
export function psEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  return { PATH: env.PATH ?? "/usr/bin:/bin", TZ: "UTC0", LC_ALL: "C" };
}

export function formatPidRecord(record: PidRecord): string {
  return `${record.pid}\n${record.started}\n`;
}

export function parsePidRecord(text: string): PidRecord | null {
  const [pidLine, started] = text.split("\n").map((l) => l.trim());
  const pid = Number(pidLine);
  if (!Number.isInteger(pid) || pid <= 1 || !started) return null;
  return { pid, started };
}
