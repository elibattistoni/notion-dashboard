/** @jest-environment node */
import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { Client } from "@notionhq/client"
import { createRateLimitPause, fetchWithDeadline } from "@/lib/notion/client"
import { rateLimitWaitMs } from "@/lib/notion/errors"
import { withReadSignal } from "@/lib/notion/read-signal"

// A stand-in for Notion on localhost: answers every request with 429 and Retry-After: 30, and counts
// the requests that reach it. Made-up data only.
let server: Server
let url: string
let requests = 0
beforeAll(async () => {
  server = createServer((_req, res) => {
    requests++
    res.writeHead(429, { "content-type": "application/json", "retry-after": "30" })
    res.end(JSON.stringify({ object: "error", status: 429, code: "rate_limited", message: "Slow down." }))
  })
  await new Promise<void>(r => server.listen(0, "127.0.0.1", r))
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterAll(async () => {
  server.closeAllConnections()
  await new Promise(r => server.close(r))
})
beforeEach(() => (requests = 0))

function fakeClock() {
  let now = 0
  return { clock: () => now, advance: (ms: number) => (now += ms) }
}

describe("rate-limit pause", () => {
  it("sends nothing to Notion until Retry-After is over, then asks again", async () => {
    const { clock, advance } = fakeClock()
    const pause = createRateLimitPause(clock)
    const notionFetch = fetchWithDeadline(2_000, pause)

    expect((await notionFetch(`${url}/v1/a`)).status).toBe(429)
    expect(requests).toBe(1)
    expect(pause.remainingMs()).toBe(30_000)

    // Any other request in the meantime: a task's page, a queued query, another tab.
    advance(10_000)
    const paused = await notionFetch(`${url}/v1/b`)
    expect(paused.status).toBe(429)
    expect(paused.headers.get("retry-after")).toBe("20")
    expect(await paused.json()).toMatchObject({ code: "rate_limited" })
    expect(requests).toBe(1)

    advance(20_000)
    await notionFetch(`${url}/v1/c`)
    expect(requests).toBe(2)
  })

  it("fails a cancelled read as cancelled during the pause, not with a local 429", async () => {
    const { clock } = fakeClock()
    const pause = createRateLimitPause(clock)
    const notionFetch = fetchWithDeadline(2_000, pause)
    await notionFetch(`${url}/v1/a`) // starts the pause
    const controller = new AbortController()
    controller.abort()
    await withReadSignal(controller.signal, async () => {
      await expect(notionFetch(`${url}/v1/b`)).rejects.toMatchObject({ name: "AbortError" })
    })
    await expect(notionFetch(`${url}/v1/c`, { signal: controller.signal })).rejects.toMatchObject({
      name: "AbortError",
    })
    expect(requests).toBe(1)
  })

  it("keeps the SDK's own retry from reaching Notion, and gives the workspace the wait that is left", async () => {
    const { clock } = fakeClock()
    const pause = createRateLimitPause(clock)
    const notionFetch = fetchWithDeadline(2_000, pause)
    // Every attempt the SDK makes, and the message of the answer it got.
    const attempts: string[] = []
    const notion = new Client({
      auth: "made-up-token",
      baseUrl: url,
      // The app's retry count, with a short delay so the test doesn't wait 5 s.
      retry: { maxRetries: 1, maxRetryDelayMs: 10 },
      fetch: async (input, init) => {
        const response = await notionFetch(input, init)
        attempts.push(((await response.clone().json()) as { message: string }).message)
        return response
      },
    })
    const error: unknown = await notion.dataSources.query({ data_source_id: "made-up" }).catch(e => e)
    // Two attempts: Notion's 429, then the SDK's retry, answered here without reaching the server.
    expect(attempts).toEqual(["Slow down.", expect.stringMatching(/^Paused/)])
    expect(requests).toBe(1)
    expect((error as { code?: string }).code).toBe("rate_limited")
    expect(rateLimitWaitMs(error)).toBe(30_000)
  })

  it("never shortens a running pause: a later, shorter Retry-After keeps the longer wait", () => {
    const { clock, advance } = fakeClock()
    const pause = createRateLimitPause(clock)
    pause.record(new Headers({ "retry-after": "30" }))
    advance(10_000)
    // A request sent before the pause began gets its own 429 with a shorter wait.
    pause.record(new Headers({ "retry-after": "5" }))
    expect(pause.remainingMs()).toBe(20_000)
    pause.record(new Headers({ "retry-after": "60" }))
    expect(pause.remainingMs()).toBe(60_000)
  })
})
