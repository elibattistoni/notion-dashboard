// The launcher's logic, kept free of side effects where possible so it can be tested without a
// server, a browser or a window manager. cli.ts wires it to the real processes.
import { accessSync, constants } from "node:fs";
import { delimiter, join } from "node:path";
import { parseArgs } from "node:util";

export const HOST = "127.0.0.1";
export const PORT = 4310;
export const BASE_URL = `http://${HOST}:${PORT}`;
/** What GET /api/health answers in this app (app/api/health/route.local.ts). */
export const APP_ID = "notion-dashboard";
/** Every page title of the app ends with this (the window title on Linux). */
export const TITLE_SUFFIX = "Notion Dashboard";

/** A problem the user can fix: its message is printed without a stack. */
export class UserError extends Error {
  name = "UserError";
  readonly exitCode: number;
  constructor(message: string, exitCode = 1) {
    super(message);
    this.exitCode = exitCode;
  }
}

export const USAGE = `Usage: project-dashboard [--project <name>] [--restart] [--stop]

Starts the local dashboard server (${BASE_URL}) if it isn't running, then opens the
dashboard's Chrome app window, or brings it to the front if it's already open.

  --project <name>  open a project: its exact name, or the unique start of it (any case)
  --restart         stop the server and start it again (after a new build), then open
  --stop            stop the server started by this command, and open nothing
  -h, --help        show this help`;

export interface Options {
  project?: string;
  restart: boolean;
  stop: boolean;
  help: boolean;
}

export function parseOptions(argv: string[]): Options {
  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      strict: true,
      allowPositionals: false,
      options: {
        project: { type: "string" },
        restart: { type: "boolean", default: false },
        stop: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    }));
  } catch (e) {
    throw new UserError(`${e instanceof Error ? e.message : String(e)}\n\n${USAGE}`, 2);
  }
  const project = values.project?.trim();
  if (values.project !== undefined && !project) throw new UserError("--project needs a project name.", 2);
  if (values.stop && (values.restart || project)) {
    throw new UserError("--stop can't be combined with --restart or --project.", 2);
  }
  return { project, restart: values.restart, stop: values.stop, help: values.help };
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

/** Reads the projects from the running server's workspace (its cached snapshot of Notion). */
export async function loadProjects(base = BASE_URL, fetchImpl: typeof fetch = fetch, timeoutMs = 10_000): Promise<ProjectRef[]> {
  let res: Response;
  try {
    res = await fetchImpl(`${base}/api/workspace`, { signal: AbortSignal.timeout(timeoutMs) });
  } catch {
    throw new UserError("Couldn't read the projects from the dashboard server.");
  }
  const body = (await res.json().catch(() => null)) as { projects?: unknown; error?: unknown } | null;
  if (!res.ok || !body || !Array.isArray(body.projects)) {
    const reason = typeof body?.error === "string" ? body.error : `HTTP ${res.status}`;
    throw new UserError(`Couldn't read the projects: ${reason}`);
  }
  return body.projects
    .filter((p): p is ProjectRef => typeof p?.id === "string" && typeof p?.name === "string")
    .map(({ id, name }) => ({ id, name }));
}

export function projectUrl(id: string, base = BASE_URL): string {
  return `${base}/project?id=${encodeURIComponent(id)}`;
}

/**
 * The first Chrome app window of the dashboard in `wmctrl -l` output (Linux, X11). Each line is
 * "<window id> <desktop> <host> <title>"; the app's titles end with "Notion Dashboard", which a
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
      logFile: join(home, "Library", "Logs", "notion-dashboard", "server.log"),
      pidFile: join(home, "Library", "Application Support", "notion-dashboard", "server.pid"),
      lockFile: join(home, "Library", "Application Support", "notion-dashboard", "server.starting"),
    };
  }
  const state = env.XDG_STATE_HOME?.startsWith("/") ? env.XDG_STATE_HOME : join(home, ".local", "state");
  const dir = join(state, "notion-dashboard");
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
