/** @jest-environment node */
import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { Client } from "@notionhq/client"
import { fetchWithDeadline, readWithNotion, resetNotion } from "@/lib/notion/client"
import { withReadSignal } from "@/lib/notion/read-signal"
import { statusOf } from "@/lib/notion/workspace"
import { TASK_STATUS_PROPERTY_ID } from "@/lib/notion/ids"
import { readNotionToken, resetTokenCache } from "@/lib/notion/token"

jest.mock("@notionhq/client", () => ({ Client: jest.fn().mockImplementation(opts => ({ opts })) }))
jest.mock("@/lib/notion/token", () => ({ readNotionToken: jest.fn(), resetTokenCache: jest.fn() }))
const mockRead = jest.mocked(readNotionToken)
const unauthorized = Object.assign(new Error("API token is invalid."), { code: "unauthorized", status: 401 })
const authOf = (n: unknown) => (n as { opts: { auth: string } }).opts.auth

describe("parallel reads after a 401", () => {
  beforeEach(() => {
    resetNotion()
    jest.clearAllMocks()
    mockRead.mockReset()
    mockRead.mockResolvedValueOnce("ntn_old").mockResolvedValueOnce("ntn_new").mockResolvedValue("ntn_unexpected")
  })

  it("share one renewal: a late 401 from the old client keeps the renewed one", async () => {
    let releaseSecond!: () => void
    const secondFails = new Promise<void>(r => (releaseSecond = r))
    const seen: string[] = []

    const first = readWithNotion(async n => {
      seen.push(`first:${authOf(n)}`)
      if (authOf(n) === "ntn_old") throw unauthorized
      return "first ok"
    })
    const second = readWithNotion(async n => {
      seen.push(`second:${authOf(n)}`)
      if (authOf(n) === "ntn_old") {
        await secondFails // fails only after the first read has renewed the client
        throw unauthorized
      }
      return "second ok"
    })
    await expect(first).resolves.toBe("first ok")
    releaseSecond()
    await expect(second).resolves.toBe("second ok")

    expect(mockRead).toHaveBeenCalledTimes(2) // old + one renewal, not a third Keychain read
    expect(resetTokenCache).toHaveBeenCalledTimes(1)
    expect(Client).toHaveBeenCalledTimes(2)
    expect(seen).toEqual(["first:ntn_old", "second:ntn_old", "first:ntn_new", "second:ntn_new"])
  })
})

describe("statusOf", () => {
  const status = (name: string, id: string) => ({ id, type: "status", status: { name } })

  it("reads the Status column by its ID, not the first status column", () => {
    expect(
      statusOf({ Review: status("Approved", "rvw"), Status: status("in progress", TASK_STATUS_PROPERTY_ID) }),
    ).toBe("in progress")
  })

  it("still finds it after the column is renamed", () => {
    expect(statusOf({ Review: status("Approved", "rvw"), Stage: status("done", TASK_STATUS_PROPERTY_ID) })).toBe("done")
  })

  it("returns null when there is no Status column", () => {
    expect(statusOf({ Review: status("Approved", "rvw") })).toBeNull()
  })
})

describe("fetchWithDeadline", () => {
  let server: Server
  let url: string
  beforeAll(async () => {
    // Sends the headers and part of the body, then stalls forever.
    server = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" })
      res.write('{"results": [')
    })
    await new Promise<void>(r => server.listen(0, "127.0.0.1", r))
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
  })
  afterAll(async () => {
    server.closeAllConnections()
    await new Promise(r => server.close(r))
  })

  it("aborts a response whose body stalls after the headers", async () => {
    const started = Date.now()
    const response = await fetchWithDeadline(300)(url)
    await expect(response.text()).rejects.toThrow()
    expect(Date.now() - started).toBeLessThan(2_000)
  })

  it("stops a request when the read signal aborts, and sends none once it has", async () => {
    const controller = new AbortController()
    const started = Date.now()
    await withReadSignal(controller.signal, async () => {
      const response = await fetchWithDeadline(10_000)(url)
      setTimeout(() => controller.abort(), 100)
      await expect(response.text()).rejects.toThrow()
      // A later attempt in the same scope (e.g. the SDK's retry) fails before reaching the server.
      await expect(fetchWithDeadline(10_000)(url)).rejects.toThrow()
    })
    expect(Date.now() - started).toBeLessThan(2_000)
  })
})
