// project-dashboard: starts the dashboard server in the background if it isn't running, then opens
// the dashboard's Chrome app window or brings it to the front. Never reads the Notion token: the
// server reads it itself (lib/notion/token.ts). See README.md, "Launcher".
import { execFile, execFileSync, spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import {
  BASE_URL,
  FOCUS_SCRIPT,
  HOST,
  LINUX_CHROME,
  PORT,
  USAGE,
  UserError,
  checkHealth,
  findAppWindow,
  findOnPath,
  formatSeconds,
  isBuildStale,
  loadProjects,
  matchProject,
  parseOptions,
  projectUrl,
  statePaths,
  waitForHealth,
  type StatePaths,
} from "./lib.ts";

const run = promisify(execFile);

/** The checkout this file lives in (the symlink on PATH is resolved): scripts/project-dashboard/../.. */
const REPO = realpathSync(join(import.meta.dirname, "..", ".."));
const START_TIMEOUT_MS = 15_000;
const STOP_TIMEOUT_MS = 5_000;

async function main(): Promise<void> {
  const started = performance.now();
  const options = parseOptions(process.argv.slice(2));
  if (options.help) {
    console.log(USAGE);
    return;
  }
  if (process.platform !== "darwin" && process.platform !== "linux") {
    throw new UserError(`project-dashboard runs on macOS and Linux, not on ${process.platform}.`);
  }
  const paths = statePaths(process.platform, process.env, homedir());

  if (options.stop) {
    console.log(await stopServer(paths));
    return;
  }
  if (options.restart) console.log(await stopServer(paths));

  let serverNote = "";
  let health = await checkHealth();
  if (health === "other") {
    throw new UserError(
      `Something else answers on ${BASE_URL}: another program, or a dashboard server from a branch without ` +
        `/api/health. Stop it and run project-dashboard again.`,
    );
  }
  if (health === "down") {
    startServer(paths);
    health = await waitForHealth(START_TIMEOUT_MS);
    if (health !== "ours") {
      throw new UserError(`The dashboard server didn't start within ${formatSeconds(START_TIMEOUT_MS)}. Its log: ${paths.logFile}`);
    }
    serverNote = ", server started";
  }

  let url = `${BASE_URL}/`;
  let label = "Dashboard";
  if (options.project) {
    const projects = await loadProjects();
    const match = matchProject(projects, options.project);
    if (match.kind !== "found") {
      const names = match.kind === "ambiguous" ? match.matches : projects;
      const list = names.map((p) => `  ${p.name}`).join("\n");
      throw new UserError(
        match.kind === "ambiguous"
          ? `More than one project matches "${options.project}":\n${list}`
          : `No project matches "${options.project}". Projects:\n${list}`,
      );
    }
    url = projectUrl(match.project.id);
    label = `Project "${match.project.name}"`;
  }

  const action = await openOrFocus(url, Boolean(options.project));
  console.log(`${label} ${action} (${formatSeconds(performance.now() - started)}${serverNote}).`);
}

/** Starts `next start` detached from this command, with its output in the log file. */
function startServer(paths: StatePaths): void {
  const nextBin = join(REPO, "node_modules", "next", "dist", "bin", "next");
  const buildId = join(REPO, ".next", "BUILD_ID");
  if (!existsSync(nextBin)) throw new UserError(`Dependencies are missing in ${REPO}: run \`npm ci\` there.`);
  if (!existsSync(buildId)) throw new UserError(`No production build in ${REPO}: run \`npm run build\` there.`);
  const major = Number(process.versions.node.split(".")[0]);
  if (major < 26) throw new UserError(`The dashboard needs Node 26 (see .nvmrc); this is Node ${process.versions.node}.`);
  warnIfStale(statSync(buildId).mtimeMs);

  mkdirSync(dirname(paths.logFile), { recursive: true, mode: 0o700 });
  mkdirSync(dirname(paths.pidFile), { recursive: true, mode: 0o700 });
  const log = openSync(paths.logFile, "w", 0o600);
  try {
    const child = spawn(process.execPath, [nextBin, "start", "--hostname", HOST, "--port", String(PORT)], {
      cwd: REPO,
      detached: true, // its own process group: keeps running after this command, stopped as a group
      stdio: ["ignore", log, log],
      env: { ...process.env, NODE_ENV: "production" },
    });
    child.unref();
    if (child.pid === undefined) throw new UserError(`Couldn't start the dashboard server. Its log: ${paths.logFile}`);
    writeFileSync(paths.pidFile, `${child.pid}\n`, { mode: 0o600 });
  } finally {
    closeSync(log);
  }
}

/** Warns, without stopping, when the checkout has commits newer than its build. */
function warnIfStale(buildTimeMs: number): void {
  try {
    const out = readGit(["log", "-1", "--format=%ct", "HEAD"]);
    if (isBuildStale(buildTimeMs, Number(out))) {
      console.warn(`Note: ${REPO} has commits newer than its build. To update: \`npm ci && npm run build\` there, then \`project-dashboard --restart\`.`);
    }
  } catch {
    // not a git checkout, or no git: skip the check
  }
}

function readGit(args: string[]): string {
  // Synchronous on purpose: only on a server start, and git answers in a few ms.
  return execFileSync("git", ["-C", REPO, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 2000 }).trim();
}

/** Stops the server this command started (its whole process group), and waits until the port is free. */
async function stopServer(paths: StatePaths): Promise<string> {
  const pid = readPid(paths.pidFile);
  if (pid === null || !isOurServer(pid)) {
    rmSync(paths.pidFile, { force: true });
    return (await checkHealth()) === "ours"
      ? `A dashboard server runs on ${BASE_URL}, but this command didn't start it (npm start or npm run dev?): stop it there.`
      : "The dashboard server isn't running.";
  }
  try {
    process.kill(-pid, "SIGTERM");
  } catch {
    // already gone
  }
  const health = await waitForHealth(STOP_TIMEOUT_MS, async () => ((await checkHealth()) === "down" ? "ours" : "other"));
  rmSync(paths.pidFile, { force: true });
  if (health !== "ours") throw new UserError(`The dashboard server (process ${pid}) didn't stop within ${formatSeconds(STOP_TIMEOUT_MS)}.`);
  return "Dashboard server stopped.";
}

function readPid(pidFile: string): number | null {
  try {
    const pid = Number(readFileSync(pidFile, "utf8").trim());
    return Number.isInteger(pid) && pid > 1 ? pid : null;
  } catch {
    return null;
  }
}

/** The PID file can be stale after a reboot: only a live Next.js process counts. */
function isOurServer(pid: number): boolean {
  try {
    const command = execFileSync("ps", ["-p", String(pid), "-o", "command="], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    return /next/.test(command);
  } catch {
    return false;
  }
}

/** Brings the open dashboard window to the front, or opens one. Answers "focused" or "opened". */
async function openOrFocus(url: string, navigate: boolean): Promise<"focused" | "opened"> {
  return process.platform === "darwin" ? openOrFocusMac(url, navigate) : openOrFocusLinux(url, navigate);
}

async function openOrFocusMac(url: string, navigate: boolean): Promise<"focused" | "opened"> {
  try {
    const { stdout } = await run(
      "osascript",
      ["-e", FOCUS_SCRIPT, `http://${HOST}:${PORT}/`, `http://localhost:${PORT}/`, navigate ? url : ""],
      { timeout: 5000 },
    );
    if (stdout.trim() === "focused") return "focused";
  } catch {
    // Most likely the Automation permission is missing (System Settings > Privacy & Security >
    // Automation): open a new window instead of failing.
    console.warn("Note: couldn't look for an open dashboard window. Allow this terminal to control Google Chrome in System Settings > Privacy & Security > Automation.");
  }
  // -n: a new Chrome process that hands the --app window to the running Chrome (or starts Chrome).
  await run("open", ["-n", "-a", "Google Chrome", "--args", `--app=${url}`], { timeout: 5000 });
  return "opened";
}

async function openOrFocusLinux(url: string, navigate: boolean): Promise<"focused" | "opened"> {
  // wmctrl can't move an open window to another page, so --project always opens a window.
  const wmctrl = navigate ? null : findOnPath(["wmctrl"]);
  if (wmctrl) {
    try {
      const { stdout } = await run(wmctrl, ["-l"], { timeout: 2000 });
      const id = findAppWindow(stdout);
      if (id) {
        await run(wmctrl, ["-i", "-a", id], { timeout: 2000 });
        return "focused";
      }
    } catch {
      // no X11 display (e.g. a Wayland-only window): open a new window instead
    }
  }
  const chrome = findOnPath(LINUX_CHROME);
  if (!chrome) throw new UserError(`Chrome isn't on PATH (looked for ${LINUX_CHROME.join(", ")}).`);
  const child = spawn(chrome, [`--app=${url}`], { detached: true, stdio: "ignore" });
  child.unref();
  return "opened";
}

main().catch((e: unknown) => {
  if (e instanceof UserError) {
    console.error(e.message);
    process.exitCode = e.exitCode;
    return;
  }
  console.error(e instanceof Error ? `project-dashboard failed: ${e.message}` : e);
  process.exitCode = 1;
});
