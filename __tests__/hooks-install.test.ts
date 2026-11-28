/** @jest-environment node */
// Runs .githooks/install.sh in throwaway repos with a throwaway global config (never the real ones).
import { execFileSync, spawnSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

const INSTALL = resolve(__dirname, "../.githooks/install.sh")

describe(".githooks/install.sh", () => {
  let dir: string
  let repo: string
  let env: NodeJS.ProcessEnv

  const git = (args: string[], cwd = repo) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim()
  const install = (cwd = repo) => spawnSync("sh", [INSTALL], { cwd, env, encoding: "utf8" })
  const effective = (cwd = repo) =>
    spawnSync("git", ["config", "--get", "core.hooksPath"], { cwd, env, encoding: "utf8" }).stdout.trim()

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "hooks-install-"))
    repo = join(dir, "repo")
    const globalConfig = join(dir, "global.gitconfig")
    writeFileSync(globalConfig, "")
    env = { ...process.env, GIT_CONFIG_GLOBAL: globalConfig, GIT_CONFIG_NOSYSTEM: "1", HOME: dir }
    execFileSync("git", ["init", "-q", repo], { env })
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it("turns the hook on when nothing is set, and is a no-op the second time", () => {
    expect(install().status).toBe(0)
    expect(effective()).toBe(".githooks")
    expect(install().status).toBe(0)
  })

  it("refuses when git's default hooks folder has an active hook, and changes nothing", () => {
    const hook = join(git(["rev-parse", "--absolute-git-dir"]), "hooks", "pre-push")
    writeFileSync(hook, "#!/bin/sh\nexit 0\n", { mode: 0o755 })
    const result = install()
    expect(result.status).toBe(1)
    expect(result.stderr).toContain("pre-push")
    expect(effective()).toBe("")
  })

  it("ignores git's inactive .sample hooks", () => {
    const hook = join(git(["rev-parse", "--absolute-git-dir"]), "hooks", "pre-commit.sample")
    writeFileSync(hook, "#!/bin/sh\nexit 0\n", { mode: 0o755 })
    expect(install().status).toBe(0)
    expect(effective()).toBe(".githooks")
  })

  it("leaves a different repo setting alone", () => {
    git(["config", "--local", "core.hooksPath", "custom-hooks"])
    expect(install().status).toBe(1)
    expect(effective()).toBe("custom-hooks")
  })

  it("leaves a hook path from an included global file alone", () => {
    const included = join(dir, "included.gitconfig")
    writeFileSync(included, "[core]\n\thooksPath = /included/hooks\n")
    git(["config", "--global", "include.path", included])
    const result = install()
    expect(result.status).toBe(1)
    expect(result.stderr).toContain("/included/hooks")
    const local = spawnSync("git", ["config", "--local", "--get", "core.hooksPath"], {
      cwd: repo,
      env,
      encoding: "utf8",
    })
    expect(local.status).toBe(1) // nothing written to the repo config
    expect(effective()).toBe("/included/hooks")
  })

  it("leaves a worktree-only setting alone", () => {
    git(["-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "--allow-empty", "-m", "init"])
    git(["config", "extensions.worktreeConfig", "true"])
    const wt = join(dir, "wt")
    git(["worktree", "add", "-q", wt])
    git(["config", "--worktree", "core.hooksPath", "/worktree/hooks"], wt)
    expect(install(wt).status).toBe(1)
    expect(effective(wt)).toBe("/worktree/hooks")
  })
})
