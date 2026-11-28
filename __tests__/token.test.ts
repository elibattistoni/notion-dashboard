/** @jest-environment node */
import { execFile } from "node:child_process"
import { readNotionToken, resetTokenCache, NotionTokenError } from "@/lib/notion/token"

jest.mock("node:child_process", () => ({ execFile: jest.fn() }))
const mockExecFile = execFile as unknown as jest.Mock

// promisify(execFile) calls execFile(cmd, args, options, callback)
function keychainReturns(stdout: string) {
  mockExecFile.mockImplementation((_cmd, _args, _opts, cb) => cb(null, { stdout, stderr: "" }))
}
function keychainFails() {
  mockExecFile.mockImplementation((_cmd, _args, _opts, cb) => cb(new Error("security: item not found"), null))
}

const FAKE = "ntn_" + "a1".repeat(23)

describe("readNotionToken", () => {
  const platform = process.platform
  beforeEach(() => {
    resetTokenCache()
    mockExecFile.mockReset()
    Object.defineProperty(process, "platform", { value: "darwin" })
  })
  afterAll(() => Object.defineProperty(process, "platform", { value: platform }))

  it("reads the token from the Keychain service notion-dashboard", async () => {
    keychainReturns(FAKE + "\n")
    await expect(readNotionToken()).resolves.toBe(FAKE)
    const [cmd, args] = mockExecFile.mock.calls[0]
    expect(cmd).toBe("security")
    expect(args).toEqual(expect.arrayContaining(["find-generic-password", "-s", "notion-dashboard", "-w"]))
  })

  it("reads the Keychain only once", async () => {
    keychainReturns(FAKE)
    await readNotionToken()
    await readNotionToken()
    expect(mockExecFile).toHaveBeenCalledTimes(1)
  })

  it("explains how to store a missing token, and tries again next time", async () => {
    keychainFails()
    await expect(readNotionToken()).rejects.toThrow(NotionTokenError)
    await expect(readNotionToken()).rejects.toThrow(/security add-generic-password/)
    expect(mockExecFile).toHaveBeenCalledTimes(2)
  })

  it("rejects a value that isn't a Notion token, without showing it", async () => {
    keychainReturns("not-a-token value")
    const error = await readNotionToken().catch(e => e)
    expect(error).toBeInstanceOf(NotionTokenError)
    expect(String(error.message)).not.toContain("not-a-token")
  })

  it("refuses to run outside macOS", async () => {
    Object.defineProperty(process, "platform", { value: "linux" })
    await expect(readNotionToken()).rejects.toThrow(/macOS/)
    expect(mockExecFile).not.toHaveBeenCalled()
  })
})
