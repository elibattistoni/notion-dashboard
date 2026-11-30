/** @jest-environment node */
import { Client } from "@notionhq/client"
import { CLIENT_OPTIONS, getNotion, notionTokenGeneration, readWithNotion, resetNotion } from "@/lib/notion/client"
import { readNotionToken, resetTokenCache } from "@/lib/notion/token"

jest.mock("@notionhq/client", () => ({ Client: jest.fn().mockImplementation(opts => ({ opts })) }))
jest.mock("@/lib/notion/token", () => ({ readNotionToken: jest.fn(), resetTokenCache: jest.fn() }))
const mockClient = jest.mocked(Client)
const mockRead = jest.mocked(readNotionToken)

const unauthorized = Object.assign(new Error("API token is invalid."), { code: "unauthorized", status: 401 })

describe("Notion client", () => {
  beforeEach(() => {
    resetNotion()
    jest.clearAllMocks()
    mockRead.mockReset() // also drops values queued by an earlier test
    mockRead.mockResolvedValueOnce("ntn_old").mockResolvedValueOnce("ntn_new")
  })

  it("uses dashboard-sized timeout and retry limits", async () => {
    await getNotion()
    expect(mockClient).toHaveBeenCalledWith(expect.objectContaining({ auth: "ntn_old", ...CLIENT_OPTIONS }))
    expect(CLIENT_OPTIONS.timeoutMs).toBeLessThanOrEqual(10_000)
    expect(CLIENT_OPTIONS.retry.maxRetries).toBe(1)
  })

  it("after a 401, reads the Keychain again and retries the read once", async () => {
    const tokens: string[] = []
    const generation = notionTokenGeneration()
    const result = await readWithNotion(async n => {
      const { auth } = (n as unknown as { opts: { auth: string } }).opts
      tokens.push(auth)
      if (auth === "ntn_old") throw unauthorized
      return "ok"
    })
    expect(result).toBe("ok")
    expect(tokens).toEqual(["ntn_old", "ntn_new"])
    expect(resetTokenCache).toHaveBeenCalledTimes(1)
    // The live workspace reads everything after a renewal (live-workspace.ts).
    expect(notionTokenGeneration()).toBe(generation + 1)
  })

  it("retries only once, and not on other errors", async () => {
    let calls = 0
    await expect(
      readWithNotion(async () => {
        calls++
        throw unauthorized
      }),
    ).rejects.toThrow("API token is invalid.")
    expect(calls).toBe(2)

    calls = 0
    await expect(
      readWithNotion(async () => {
        calls++
        throw Object.assign(new Error("rate limited"), { code: "rate_limited" })
      }),
    ).rejects.toThrow("rate limited")
    expect(calls).toBe(1)
  })
})
