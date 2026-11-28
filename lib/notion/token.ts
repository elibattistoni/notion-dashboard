import "server-only"
import { execFile } from "node:child_process"
import { userInfo } from "node:os"
import { promisify } from "node:util"

const execFileAsync = promisify(execFile)

export const KEYCHAIN_SERVICE = "notion-dashboard"

/** A problem with the token itself. Its message is safe to show: it never contains the token. */
export class NotionTokenError extends Error {
  name = "NotionTokenError"
}

let cached: Promise<string> | undefined

/**
 * Reads the Notion token from the macOS Keychain (service "notion-dashboard", account = current user).
 * The token stays in server memory; it is never logged, written to disk or sent to the browser.
 */
export function readNotionToken(): Promise<string> {
  if (!cached) {
    cached = loadToken()
    cached.catch(() => {
      cached = undefined // try again on the next request, e.g. after the token was stored
    })
  }
  return cached
}

async function loadToken(): Promise<string> {
  if (process.platform !== "darwin") {
    throw new NotionTokenError("The Notion token is read from the macOS Keychain, so this server must run on macOS.")
  }
  let stdout: string
  try {
    ;({ stdout } = await execFileAsync(
      "security",
      ["find-generic-password", "-s", KEYCHAIN_SERVICE, "-a", userInfo().username, "-w"],
      { timeout: 5000 },
    ))
  } catch {
    throw new NotionTokenError(
      `No Notion token in the Keychain (service "${KEYCHAIN_SERVICE}"). Store it with: security add-generic-password -U -s ${KEYCHAIN_SERVICE} -a "$USER" -w`,
    )
  }
  const token = stdout.trim()
  if (!/^(ntn_|secret_)[A-Za-z0-9]+$/.test(token)) {
    throw new NotionTokenError(
      `The Keychain entry "${KEYCHAIN_SERVICE}" doesn't look like a Notion token (it should start with ntn_). Store it again.`,
    )
  }
  return token
}

/** Forgets the cached token: the next read goes to the Keychain again (used after a 401). */
export function resetTokenCache() {
  cached = undefined
}
