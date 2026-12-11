// scorcio: opens the Scorcio desktop app (src-tauri/) or brings its window to the front, can move
// it to a project, a task or a doc, and can quit it. The app starts and stops the dashboard server itself. Never reads
// the Notion token: the server reads it itself (lib/notion/token.ts). See README.md, "Launcher" and
// "Desktop app".
import { execFile, execFileSync } from "node:child_process";
import { existsSync, lstatSync, realpathSync, statSync } from "node:fs";
import { connect } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import {
  APP_BUNDLE_ID,
  APP_MESSAGE_MAX,
  BASE_URL,
  RECHECK_MS,
  USAGE,
  UserError,
  appPath,
  appSocketPath,
  appStateDir,
  checkHealth,
  formatSeconds,
  isBuildStale,
  loadWorkspace,
  matchProject,
  parseOptions,
  parseReflogTime,
  printable,
  projectUrl,
  resolvePage,
  waitForHealth,
} from "./lib.ts";

const run = promisify(execFile);

/** The checkout this file lives in (the symlink on PATH is resolved): scripts/scorcio/../.. */
const REPO = realpathSync(join(import.meta.dirname, "..", ".."));
/** The app waits up to 15 s for the server it starts; this adds its own start. */
const SERVER_WAIT_MS = 20_000;
/** On quit the app stops its server and waits up to 5 s, then kills it: a quit ends well within this. */
const QUIT_WAIT_MS = 12_000;

async function main(): Promise<void> {
  const started = performance.now();
  const options = parseOptions(process.argv.slice(2));
  if (options.help) {
    console.log(USAGE);
    return;
  }
  if (process.platform !== "darwin") {
    throw new UserError(`scorcio opens the Scorcio desktop app, which runs on macOS only (this is ${process.platform}).`);
  }
  // Before the install check: --quit reaches a running copy by its ID, wherever it was opened from.
  if (options.quit) {
    // Ask only a running app: for one macOS doesn't know, the quit request is an error.
    if (await appRunning()) {
      await quitApp();
      console.log(`Scorcio quit (${formatSeconds(performance.now() - started)}).`);
    } else {
      console.log("Scorcio isn't running.");
    }
    if ((await checkHealth()) === "ours") console.warn(`${serverKeptRunning()} Stop it where you started it.`);
    return;
  }
  const app = appPath(process.env);
  if (!existsSync(join(app, "Contents", "MacOS", "scorcio"))) {
    throw new UserError(
      `The Scorcio app isn't installed at ${app}. In ${REPO}: \`npm run app:build\`, then ` +
        `\`ditto src-tauri/target/release/bundle/macos/Scorcio.app /Applications/Scorcio.app\` (README, "Desktop app").`,
    );
  }
  const socket = appSocketPath(homedir());

  let note = "";
  if (options.restart) {
    await quitApp();
    await checkServerGone();
    note = ", app restarted";
  }

  let url = "";
  let label = "Dashboard";
  if (options.project || options.task || options.doc) {
    // Finding the page needs the server's workspace: if nothing answers, open the app, which starts it.
    let health = await checkHealth();
    if (health === "other") throw somethingElseOnPort();
    if (health === "down") {
      if ((await deliver(app, socket, "")) === "opened" && !options.restart) note = ", app started";
      health = await waitForHealth(SERVER_WAIT_MS);
      if (health !== "ours") {
        throw new UserError(`The dashboard server didn't answer within ${formatSeconds(SERVER_WAIT_MS)}: the Scorcio window says why.`);
      }
    }
    if (options.project) {
      const { projects } = await loadWorkspace();
      const match = matchProject(projects, options.project);
      if (match.kind !== "found") {
        const names = match.kind === "ambiguous" ? match.matches : projects;
        const list = names.map((p) => `  ${printable(p.name)}`).join("\n");
        const query = printable(options.project);
        throw new UserError(
          match.kind === "ambiguous" ? `More than one project matches "${query}":\n${list}` : `No project matches "${query}". Projects:\n${list}`,
        );
      }
      url = projectUrl(match.project.id);
      label = `Project "${printable(match.project.name)}"`;
    } else {
      const kind = options.task ? "task" : "doc";
      const onRecheck = () => console.warn(`Not in the dashboard's workspace yet: checking again in ${formatSeconds(RECHECK_MS)}…`);
      ({ url, label } = await resolvePage(kind, (options.task ?? options.doc)!, undefined, undefined, onRecheck));
    }
  }

  const action = await deliver(app, socket, url);
  if (action === "opened" && !note) note = ", app started";
  console.log(`${label} ${action} in Scorcio (${formatSeconds(performance.now() - started)}${note}).`);
}

/**
 * Gets a page (or "" to only bring the window forward) to the app: a running app takes it through
 * its socket and comes to the front; otherwise macOS opens the app with it. macOS hands arguments
 * only to a new app process, so an app that is quitting (it has stopped taking pages) must be gone
 * first, or `open` would only bring the quitting app forward.
 */
async function deliver(app: string, socket: string, message: string): Promise<"shown" | "opened"> {
  if ((await sendToApp(socket, message)) === "taken") return "shown";
  if (!(await waitUntilQuit())) {
    throw new UserError(
      "Scorcio is running but didn't take the page: it may be stuck quitting, or running without its " +
        "single-instance check (it says why on its stderr). Quit it (⌘Q), then run scorcio again.",
    );
  }
  if ((await checkHealth()) === "down") warnIfStale();
  await openApp(app, message ? ["--url", message] : []);
  return "opened";
}

async function appRunning(): Promise<boolean> {
  try {
    const { stdout } = await run("osascript", ["-e", `application id "${APP_BUNDLE_ID}" is running`], { timeout: 5000 });
    return stdout.trim() === "true";
  } catch {
    return false; // macOS doesn't know the app yet: it never ran
  }
}

/** True once the app isn't running (at once if it wasn't); false if it is still there after QUIT_WAIT_MS. */
async function waitUntilQuit(): Promise<boolean> {
  const end = performance.now() + QUIT_WAIT_MS;
  while (await appRunning()) {
    if (performance.now() >= end) return false;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return true;
}

function somethingElseOnPort(): UserError {
  return new UserError(
    `Something else answers on ${BASE_URL}: another program, or a dashboard server from a branch without ` +
      `/api/health. Stop it and run scorcio again.`,
  );
}

/** Opens the app through macOS (LaunchServices), like a click in the Dock: arguments reach a new app only. */
async function openApp(app: string, args: string[]): Promise<void> {
  try {
    await run("open", ["-a", app, ...(args.length > 0 ? ["--args", ...args] : [])], { timeout: 10_000 });
  } catch (e) {
    throw new UserError(`Couldn't open ${app}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/**
 * Hands a page (or "") to the running app through its socket and waits for its "ok", which it
 * sends once it has the page; a quitting app sends nothing. "none" when no app listens. The folder
 * must be a real folder of this user that others can't write to, so the socket in it can only be
 * the app's; the app checks on its side that the message comes from the same user.
 */
async function sendToApp(socket: string, message: string): Promise<"taken" | "none" | "refused"> {
  const dir = appStateDir(homedir());
  let info;
  try {
    info = lstatSync(dir);
  } catch {
    return "none"; // the app never ran
  }
  if (!info.isDirectory() || info.uid !== process.getuid!() || (info.mode & 0o022) !== 0) {
    throw new UserError(`${dir} must be a folder of yours (not a link) that others can't write to.`);
  }
  if (Buffer.byteLength(message) > APP_MESSAGE_MAX) throw new UserError("The page's URL is too long for the app.");
  return new Promise((resolve) => {
    const conn = connect(socket);
    let connected = false;
    let answer = "";
    const done = (result: "taken" | "none" | "refused") => {
      conn.destroy();
      resolve(result);
    };
    conn.setEncoding("utf8");
    conn.setTimeout(2000);
    // end() closes only this side for writing: the app reads to the end, then answers.
    conn.once("connect", () => {
      connected = true;
      conn.end(message);
    });
    conn.on("data", (chunk: string) => {
      answer += chunk;
      if (answer.length >= 2) done(answer.startsWith("ok") ? "taken" : "refused");
    });
    conn.once("end", () => done(answer === "ok" ? "taken" : "refused"));
    conn.once("error", () => done(connected ? "refused" : "none"));
    conn.once("timeout", () => done(connected ? "refused" : "none"));
  });
}

/** Quits a running app, which stops the server it started, and waits until it has gone. */
async function quitApp(): Promise<void> {
  const quit = `if application id "${APP_BUNDLE_ID}" is running then tell application id "${APP_BUNDLE_ID}" to quit`;
  try {
    await run("osascript", ["-e", quit], { timeout: 10_000 });
  } catch (e) {
    throw new UserError(`Couldn't quit the Scorcio app: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!(await waitUntilQuit())) throw new UserError(`The Scorcio app didn't quit within ${formatSeconds(QUIT_WAIT_MS)}.`);
}

function serverKeptRunning(): string {
  return (
    `The dashboard server on ${BASE_URL} keeps running: the app didn't start it (e.g. \`npm start\`, or the ` +
    `scorcio command from before the desktop app).`
  );
}

/**
 * --restart, after the quit: a server the app didn't start (e.g. `npm start`) keeps running: say so
 * instead of reporting a restart that didn't happen.
 */
async function checkServerGone(): Promise<void> {
  const health = await checkHealth();
  if (health === "ours") throw new UserError(`${serverKeptRunning()} Stop it, then run scorcio again.`);
  if (health === "other") throw somethingElseOnPort();
}

/**
 * Warns, without stopping, when HEAD moved here after the build (a pull, a checkout): the app is
 * about to start the server from this build. Uses the time HEAD moved, from the reflog: a commit
 * made before the build but pulled after it still counts. Falls back to the commit's own time when
 * the reflog is empty.
 */
function warnIfStale(): void {
  try {
    const buildTimeMs = statSync(join(REPO, ".next", "BUILD_ID")).mtimeMs;
    const moved = parseReflogTime(readGit(["reflog", "-1", "--date=unix", "--format=%gd", "HEAD"]));
    const headTime = moved ?? Number(readGit(["log", "-1", "--format=%ct", "HEAD"]));
    if (isBuildStale(buildTimeMs, headTime)) {
      console.warn(`Note: ${REPO} changed after its build. To update: \`npm ci && npm run build\` there, then \`scorcio --restart\`.`);
    }
  } catch {
    // no build (the app says so), not a git checkout, or no git: skip the check
  }
}

function readGit(args: string[]): string {
  // Synchronous on purpose: only before a server start, and git answers in a few ms.
  return execFileSync("git", ["-C", REPO, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 2000 }).trim();
}

main().catch((e: unknown) => {
  if (e instanceof UserError) {
    console.error(e.message);
    process.exitCode = e.exitCode;
    return;
  }
  console.error(e instanceof Error ? `scorcio failed: ${e.message}` : e);
  process.exitCode = 1;
});
