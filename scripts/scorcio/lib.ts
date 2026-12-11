// The launcher's logic, kept free of side effects where possible so it can be tested without a
// server or the app. cli.ts wires it to the real processes.
import { join } from "node:path";
import { parseArgs } from "node:util";

export const HOST = "127.0.0.1";
export const PORT = 4310;
export const BASE_URL = `http://${HOST}:${PORT}`;
/** What GET /api/health answers in this app (app/api/health/route.local.ts). */
export const APP_ID = "scorcio";
/** The desktop app's bundle ID (src-tauri/tauri.conf.json "identifier"). */
export const APP_BUNDLE_ID = "com.develysverse.scorcio";
/** Where the desktop app is installed (README, "Desktop app"); SCORCIO_APP overrides it. */
export const DEFAULT_APP_PATH = "/Applications/Scorcio.app";

/** A problem the user can fix: its message is printed without a stack. */
export class UserError extends Error {
  name = "UserError";
  readonly exitCode: number;
  constructor(message: string, exitCode = 1) {
    super(message);
    this.exitCode = exitCode;
  }
}

export const USAGE = `Usage: scorcio [--project <name> | --task <page> | --doc <page>] [--restart]
       scorcio --quit

Opens the Scorcio desktop app, or brings its window to the front. The app starts the local
dashboard server (${BASE_URL}) if it isn't running, and stops it when you quit the app.

  --project <name>  open a project: its exact name, or the unique start of it (any case)
  --task <page>     open a task in its project: its Notion page ID or link
  --doc <page>      open a doc's window over its project's Docs tab: its Notion page ID or link
  --restart         quit the app (which stops the server it started) and open it again, e.g.
                    after a new build
  --quit            quit the app, as ⌘Q does, and don't open it again
  -h, --help        show this help`;

export interface Options {
  project?: string;
  /** A task's page ID, in the app's form (32 hex digits, no dashes). */
  task?: string;
  /** A doc's page ID, in the app's form. */
  doc?: string;
  restart: boolean;
  quit: boolean;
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
        quit: { type: "boolean", default: false },
        // Gone with the desktop app: read only to say what to do instead.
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
  if (values.stop) {
    throw new UserError("--stop is gone: use --quit (or ⌘Q), which quits the app and stops the server it started.", 2);
  }
  if (values.quit && (targets.length > 0 || values.restart)) {
    throw new UserError(`--quit can't be combined with ${[...targets, values.restart && "--restart"].filter(Boolean).join(" and ")}.`, 2);
  }
  return { project, task, doc, restart: values.restart, quit: values.quit, help: values.help };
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

/** The doc window over its project's Docs tab, or over the home page when the doc has no project. */
export function docUrl(doc: PageRef, base = BASE_URL): string {
  const docParam = `doc=${encodeURIComponent(doc.id)}`;
  return doc.projectId === null
    ? `${base}/?${docParam}`
    : `${base}/project/docs?id=${encodeURIComponent(doc.projectId)}&${docParam}`;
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
  // Without a known project, the task or doc window opens over the home page.
  const known = { ...page, projectId: project ? project.id : null };
  return kind === "task"
    ? { url: taskUrl(known, base), label: `Task "${name}"` }
    : { url: docUrl(known, base), label: `Doc "${name}"` };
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

/** True when HEAD moved (or was committed) after the production build. */
export function isBuildStale(buildTimeMs: number, headTimeSec: number): boolean {
  return headTimeSec * 1000 > buildTimeMs;
}

/** The time in `git reflog -1 --date=unix --format=%gd` output ("HEAD@{1764750000}"), in seconds. */
export function parseReflogTime(out: string): number | null {
  const match = /\@\{(\d+)\}$/.exec(out.trim());
  return match ? Number(match[1]) : null;
}

export function formatSeconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`;
}

/** The longest page message the app takes (src-tauri/src/instance.rs, MAX_MESSAGE). */
export const APP_MESSAGE_MAX = 4 * 1024;

/** The app's state folder, where it keeps its single-instance socket (src-tauri/src/instance.rs). */
export function appStateDir(home: string): string {
  return join(home, "Library", "Application Support", "scorcio");
}

/** The socket the running app listens on for a later launch's page (src-tauri/src/instance.rs). */
export function appSocketPath(home: string): string {
  return join(appStateDir(home), "app.sock");
}

/**
 * The app bundle to open: SCORCIO_APP when it is an absolute path to a .app bundle (for a build
 * that isn't installed), else /Applications/Scorcio.app.
 */
export function appPath(env: NodeJS.ProcessEnv): string {
  const custom = env.SCORCIO_APP;
  return custom && custom.startsWith("/") && custom.replace(/\/+$/, "").endsWith(".app") ? custom.replace(/\/+$/, "") : DEFAULT_APP_PATH;
}
