// scorcio: starts the dashboard server in the background if it isn't running, then opens
// the dashboard's Chrome app window or brings it to the front. Never reads the Notion token: the
// server reads it itself (lib/notion/token.ts). See README.md, "Launcher".
import { execFile, execFileSync, spawn, type ChildProcess } from "node:child_process";
import {
  accessSync,
  closeSync,
  constants,
  existsSync,
  fstatSync,
  ftruncateSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
  writeSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import {
  BASE_URL,
  FOCUS_SCRIPT,
  HOST,
  LINUX_CHROME,
  PORT,
  RECHECK_MS,
  SERVER_NODE_MIN,
  USAGE,
  UserError,
  checkHealth,
  findAppWindow,
  findOnPath,
  formatPidRecord,
  formatSeconds,
  isBuildStale,
  isExactVersion,
  loadWorkspace,
  matchProject,
  nvmNodePath,
  parseLsofCwd,
  parseOptions,
  parsePidRecord,
  printable,
  resolvePage,
  parseReflogTime,
  projectUrl,
  psEnv,
  satisfiesServerNode,
  serverEnv,
  statePaths,
  waitForHealth,
  type PidRecord,
  type StatePaths,
} from "./lib.ts";

const run = promisify(execFile);

/** The checkout this file lives in (the symlink on PATH is resolved): scripts/scorcio/../.. */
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
    throw new UserError(`scorcio runs on macOS and Linux, not on ${process.platform}.`);
  }
  const paths = statePaths(process.platform, process.env, homedir());

  if (options.stop) {
    console.log((await stopServer(paths)).message);
    return;
  }
  if (options.restart) {
    // Check that a new server can start before stopping the one that works.
    serverSetup();
    const stop = await stopServer(paths);
    // A server this command didn't start keeps running: say so instead of reporting a restart.
    if (stop.kind === "not-ours") throw new UserError(`Can't restart. ${stop.message}`);
    console.log(stop.message);
  }

  let serverNote = "";
  let health = await checkHealth();
  if (health === "other") throw somethingElseOnPort();
  if (health === "down") {
    const setup = serverSetup();
    // Only one run starts the server; another one at the same moment waits for it.
    const starter = takeStartLock(paths.lockFile);
    let child: ChildProcess | null = null;
    try {
      if (starter) {
        // A run that started the server and let go of the lock since our first check.
        health = await checkHealth();
        if (health === "other") throw somethingElseOnPort();
        if (health === "down") child = startServer(paths, setup);
      }
      health = await waitForHealth(START_TIMEOUT_MS);
      // Record the process only if it is the one that answers: still running once the port answers.
      if (child && health === "ours" && child.exitCode === null && child.signalCode === null && !writePidRecord(paths.pidFile, child.pid!)) {
        console.warn(`Note: couldn't record the server's process (ps gave no start time), so --stop and --restart won't manage it. Stop it with: kill -TERM -${child.pid}`);
      }
    } finally {
      if (starter) rmSync(paths.lockFile, { force: true });
    }
    if (health !== "ours") {
      throw new UserError(`The dashboard server didn't start within ${formatSeconds(START_TIMEOUT_MS)}. Its log: ${paths.logFile}`);
    }
    serverNote = child ? ", server started" : ", server started by another run";
  }

  let url = `${BASE_URL}/`;
  let label = "Dashboard";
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
  } else if (options.task || options.doc) {
    const kind = options.task ? "task" : "doc";
    const onRecheck = () => console.warn(`Not in the dashboard's workspace yet: asking Notion again in ${formatSeconds(RECHECK_MS)}…`);
    ({ url, label } = await resolvePage(kind, (options.task ?? options.doc)!, undefined, undefined, onRecheck));
  }
  // Without a target, an open window keeps its page.
  const navigate = Boolean(options.project || options.task || options.doc);

  const action = await openOrFocus(url, navigate);
  console.log(`${label} ${action} (${formatSeconds(performance.now() - started)}${serverNote}).`);
}

function somethingElseOnPort(): UserError {
  return new UserError(
    `Something else answers on ${BASE_URL}: another program, or a dashboard server from a branch without ` +
      `/api/health. Stop it and run scorcio again.`,
  );
}

interface ServerSetup {
  node: string;
  nextBin: string;
  buildId: string;
}

/** Everything a server start needs, checked before anything is started or stopped. */
function serverSetup(): ServerSetup {
  const nextBin = join(REPO, "node_modules", "next", "dist", "bin", "next");
  const buildId = join(REPO, ".next", "BUILD_ID");
  if (!existsSync(nextBin)) throw new UserError(`Dependencies are missing in ${REPO}: run \`npm ci\` there.`);
  if (!existsSync(buildId)) throw new UserError(`No production build in ${REPO}: run \`npm run build\` there.`);
  return { node: serverNode(), nextBin, buildId };
}

/**
 * The Node that runs the server: this one if its version fits (>=26.13.1 <27), else nvm's install of
 * the .nvmrc version. A shell without nvm loaded (a script, an agent's command) often has another
 * Node on PATH, e.g. Homebrew's.
 */
function serverNode(): string {
  if (satisfiesServerNode(process.versions.node)) return process.execPath;
  let wanted = SERVER_NODE_MIN;
  try {
    wanted = readFileSync(join(REPO, ".nvmrc"), "utf8").trim() || wanted;
  } catch {
    // no .nvmrc: the minimum from package.json
  }
  if (!isExactVersion(wanted)) {
    throw new UserError(
      `The dashboard server needs Node >=${SERVER_NODE_MIN} <27; this is Node ${process.versions.node}. The launcher looks for ` +
        `nvm's install of the .nvmrc version, but ${REPO}/.nvmrc holds "${wanted}", not an exact version like ${SERVER_NODE_MIN}.`,
    );
  }
  const candidate = nvmNodePath(wanted, process.env, homedir());
  if (satisfiesServerNode(wanted) && isExecutable(candidate)) return candidate;
  throw new UserError(
    `The dashboard server needs Node >=${SERVER_NODE_MIN} <27; this is Node ${process.versions.node}, ` +
      `and nvm has no Node ${wanted} (${candidate}). Install it with \`nvm install\` in ${REPO}.`,
  );
}

function isExecutable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** Starts `next start` detached from this command, with its output in the log file. */
function startServer(paths: StatePaths, setup: ServerSetup): ChildProcess {
  warnIfStale(statSync(setup.buildId).mtimeMs);
  const log = openPrivate(paths.logFile);
  try {
    const child = spawn(setup.node, [setup.nextBin, "start", "--hostname", HOST, "--port", String(PORT)], {
      cwd: REPO,
      detached: true, // its own process group: keeps running after this command, stopped as a group
      stdio: ["ignore", log, log],
      env: serverEnv(process.env),
    });
    child.unref();
    if (child.pid === undefined) throw new UserError(`Couldn't start the dashboard server. Its log: ${paths.logFile}`);
    return child;
  } finally {
    closeSync(log);
  }
}

/**
 * Opens a state file for writing, emptied: the folder must be a real folder (not a link) that only
 * this user can write to, the file is never followed through a link (O_NOFOLLOW), and it must be a
 * regular file of this user that others can't write to. It is emptied only after those checks.
 */
function openPrivate(file: string): number {
  ensurePrivateDir(dirname(file));
  const fd = openSync(file, constants.O_WRONLY | constants.O_CREAT | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600);
  try {
    checkPrivateFile(fd, file);
    ftruncateSync(fd, 0);
    return fd;
  } catch (e) {
    closeSync(fd);
    throw e;
  }
}

function checkPrivateFile(fd: number, file: string): void {
  const stat = fstatSync(fd);
  if (!stat.isFile() || stat.uid !== process.getuid!() || (stat.mode & 0o022) !== 0) {
    throw new UserError(`${file} must be a regular file of yours that others can't write to: remove it and try again.`);
  }
}

function ensurePrivateDir(dir: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = lstatSync(dir);
  if (!stat.isDirectory() || stat.uid !== process.getuid!() || (stat.mode & 0o022) !== 0) {
    throw new UserError(`${dir} must be a folder of yours that others can't write to (check its owner and permissions).`);
  }
}

/** Records the server's process ID and start time; false if ps gave no start time. */
function writePidRecord(pidFile: string, pid: number): boolean {
  const started = processStart(pid);
  if (started === null) return false;
  const fd = openPrivate(pidFile);
  try {
    writeSync(fd, formatPidRecord({ pid, started }));
  } finally {
    closeSync(fd);
  }
  return true;
}

/** A lock file created only if it doesn't exist; one left by a crashed run counts after 2× the start timeout. */
function takeStartLock(lockFile: string): boolean {
  ensurePrivateDir(dirname(lockFile));
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      // O_EXCL: fails if the name exists, a link included.
      closeSync(openSync(lockFile, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600));
      return true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      const lock = lstatSync(lockFile, { throwIfNoEntry: false });
      if (!lock) continue; // removed meanwhile: try again
      if (Date.now() - lock.mtimeMs <= 2 * START_TIMEOUT_MS) return false;
      rmSync(lockFile, { force: true });
    }
  }
  return false;
}

/**
 * Warns, without stopping, when HEAD moved here after the build (a pull, a checkout). Uses the time
 * HEAD moved, from the reflog: a commit made before the build but pulled after it still counts.
 * Falls back to the commit's own time when the reflog is empty.
 */
function warnIfStale(buildTimeMs: number): void {
  try {
    const moved = parseReflogTime(readGit(["reflog", "-1", "--date=unix", "--format=%gd", "HEAD"]));
    const headTime = moved ?? Number(readGit(["log", "-1", "--format=%ct", "HEAD"]));
    if (isBuildStale(buildTimeMs, headTime)) {
      console.warn(`Note: ${REPO} changed after its build. To update: \`npm ci && npm run build\` there, then \`scorcio --restart\`.`);
    }
  } catch {
    // not a git checkout, or no git: skip the check
  }
}

function readGit(args: string[]): string {
  // Synchronous on purpose: only on a server start, and git answers in a few ms.
  return execFileSync("git", ["-C", REPO, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 2000 }).trim();
}

interface StopResult {
  kind: "stopped" | "not-running" | "not-ours";
  message: string;
}

/**
 * Stops the server this command started (its whole process group) and waits until the process has
 * exited: Next.js closes the port first and finishes its requests after. The PID file stays until
 * then, and also when the process couldn't be checked, so a later --stop can try again.
 */
async function stopServer(paths: StatePaths): Promise<StopResult> {
  const record = readPidRecord(paths.pidFile);
  const owner = record ? ownership(record) : "stale";
  if (owner === "unknown") {
    throw new UserError(`Couldn't check whether process ${record!.pid} is the dashboard server. Try again; the PID file stays: ${paths.pidFile}`);
  }
  if (owner === "stale") {
    if (record) removePidRecord(paths.pidFile, record);
    return (await checkHealth()) === "ours"
      ? {
          kind: "not-ours",
          message: `A dashboard server runs on ${BASE_URL}, but this command didn't start it (npm start or npm run dev, maybe in another worktree?): stop it there.`,
        }
      : { kind: "not-running", message: "The dashboard server isn't running." };
  }

  const pid = record!.pid;
  try {
    process.kill(-pid, "SIGTERM");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ESRCH") {
      throw new UserError(`Couldn't stop the dashboard server (process ${pid}): ${(e as Error).message}`);
    }
  }
  const end = performance.now() + STOP_TIMEOUT_MS;
  while (isAlive(pid)) {
    if (performance.now() >= end) {
      throw new UserError(`The dashboard server (process ${pid}) didn't stop within ${formatSeconds(STOP_TIMEOUT_MS)}. The PID file stays: ${paths.pidFile}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  removePidRecord(paths.pidFile, record!);
  return { kind: "stopped", message: "Dashboard server stopped." };
}

/**
 * Reads the PID file the safe way: never through a link, never blocking on a special file, only a
 * regular file of this user. Null when there is none or it isn't a valid record.
 */
function readPidRecord(pidFile: string): PidRecord | null {
  let fd: number;
  try {
    fd = openSync(pidFile, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new UserError(`Couldn't read ${pidFile} (${(e as NodeJS.ErrnoException).code}): remove it and try again.`);
  }
  try {
    checkPrivateFile(fd, pidFile);
    return parsePidRecord(readFileSync(fd, "utf8"));
  } finally {
    closeSync(fd);
  }
}

/**
 * Removes the PID file only if it still holds this record: a run that started a new server in the
 * meantime (e.g. another --restart) keeps its own record.
 */
function removePidRecord(pidFile: string, record: PidRecord): void {
  const current = readPidRecord(pidFile);
  if (current && current.pid === record.pid && current.started === record.started) rmSync(pidFile, { force: true });
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM"; // exists, but not ours to signal
  }
}

/**
 * ours: the recorded process still runs, with the same start time, leads its own process group (the
 * one --stop signals), and is a Next.js process from this checkout. stale: it's gone, or the number
 * now belongs to another process. unknown: couldn't check.
 */
function ownership(record: PidRecord): "ours" | "stale" | "unknown" {
  if (!isAlive(record.pid)) return "stale";
  const started = processStart(record.pid);
  const command = psField(record.pid, "command=");
  const group = psField(record.pid, "pgid=");
  if (started === null || command === null || group === null) return "unknown";
  if (started !== record.started || group !== String(record.pid) || !/next/.test(command)) return "stale";
  const cwd = processCwd(record.pid);
  if (cwd === null) return "unknown";
  try {
    return realpathSync(cwd) === REPO ? "ours" : "stale";
  } catch {
    return "stale";
  }
}

/** The process's start time as `ps` prints it in UTC and the C locale (psEnv), or null if it can't be read. */
function processStart(pid: number): string | null {
  return psField(pid, "lstart=");
}

function psField(pid: number, field: string): string | null {
  try {
    const out = execFileSync("ps", ["-p", String(pid), "-o", field], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 2000,
      env: psEnv(process.env),
    });
    return out.trim() || null;
  } catch {
    return null;
  }
}

/** A process's working folder: /proc on Linux, lsof on macOS. Null if it can't be read. */
function processCwd(pid: number): string | null {
  try {
    if (process.platform === "linux") return readlinkSync(`/proc/${pid}/cwd`);
    const out = execFileSync("lsof", ["-a", "-p", String(pid), "-d", "cwd", "-Fn"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 2000 });
    return parseLsofCwd(out);
  } catch {
    return null;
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
  // wmctrl can't move an open window to another page, so --project, --task and --doc always open a window.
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
  // A start that fails (e.g. not executable) is reported; a Chrome that exits right after starting
  // isn't detected yet (task 24, tested on Linux).
  await new Promise<void>((resolve, reject) => {
    child.once("spawn", resolve);
    child.once("error", (e) => reject(new UserError(`Couldn't start ${chrome}: ${e.message}`)));
  });
  child.unref();
  return "opened";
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
