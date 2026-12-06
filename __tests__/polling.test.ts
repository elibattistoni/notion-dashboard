import { backoffMs, MAX_BACKOFF_MS, POLL_MS, startPolling, WAKE_GAP_MS } from "@/lib/data/polling"

let visibility: DocumentVisibilityState = "visible"
beforeAll(() => {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility })
})
beforeEach(() => {
  jest.useFakeTimers()
  visibility = "visible"
})
afterEach(() => jest.useRealTimers())

const setVisibility = (v: DocumentVisibilityState) => {
  visibility = v
  document.dispatchEvent(new Event("visibilitychange"))
}

describe("startPolling", () => {
  it("checks at once, then every POLL_MS", async () => {
    const check = jest.fn().mockResolvedValue(undefined)
    const stop = startPolling(check)
    await jest.advanceTimersByTimeAsync(0)
    expect(check).toHaveBeenCalledTimes(1)
    await jest.advanceTimersByTimeAsync(POLL_MS - 1)
    expect(check).toHaveBeenCalledTimes(1)
    await jest.advanceTimersByTimeAsync(1)
    expect(check).toHaveBeenCalledTimes(2)
    stop()
  })

  it("runs one check at a time: the wait starts when the slow one ends", async () => {
    let finish!: () => void
    const check = jest.fn(() => new Promise<void>(r => (finish = r)))
    const stop = startPolling(check)
    await jest.advanceTimersByTimeAsync(POLL_MS * 3)
    expect(check).toHaveBeenCalledTimes(1)
    window.dispatchEvent(new Event("focus")) // a wake during a check doesn't start another
    expect(check).toHaveBeenCalledTimes(1)
    finish()
    await jest.advanceTimersByTimeAsync(POLL_MS)
    expect(check).toHaveBeenCalledTimes(2)
    stop()
  })

  it("doubles the wait after each failure, up to MAX_BACKOFF_MS, and resets after a success", async () => {
    const check = jest.fn().mockRejectedValue(new Error("down"))
    const stop = startPolling(check)
    await jest.advanceTimersByTimeAsync(0)
    const waits: number[] = []
    let last = Date.now()
    for (let i = 0; i < 4; i++) {
      const before = check.mock.calls.length
      while (check.mock.calls.length === before) await jest.advanceTimersByTimeAsync(1_000)
      waits.push(Date.now() - last)
      last = Date.now()
    }
    expect(waits).toEqual([POLL_MS * 2, POLL_MS * 4, MAX_BACKOFF_MS, MAX_BACKOFF_MS])

    check.mockResolvedValue(undefined)
    await jest.advanceTimersByTimeAsync(MAX_BACKOFF_MS) // this one works
    const calls = check.mock.calls.length
    await jest.advanceTimersByTimeAsync(POLL_MS)
    expect(check).toHaveBeenCalledTimes(calls + 1)
    stop()
  })

  it("does nothing while the page is hidden, and checks at once when it comes back", async () => {
    const check = jest.fn().mockResolvedValue(undefined)
    const stop = startPolling(check)
    await jest.advanceTimersByTimeAsync(0)
    setVisibility("hidden")
    await jest.advanceTimersByTimeAsync(POLL_MS * 10)
    expect(check).toHaveBeenCalledTimes(1)
    setVisibility("visible")
    expect(check).toHaveBeenCalledTimes(2)
    stop()
  })

  it("checks on focus, unless the last check started less than WAKE_GAP_MS ago", async () => {
    const check = jest.fn().mockResolvedValue(undefined)
    const stop = startPolling(check)
    await jest.advanceTimersByTimeAsync(WAKE_GAP_MS - 1)
    window.dispatchEvent(new Event("focus"))
    expect(check).toHaveBeenCalledTimes(1)
    await jest.advanceTimersByTimeAsync(1)
    window.dispatchEvent(new Event("focus"))
    expect(check).toHaveBeenCalledTimes(2)
    // The regular wait starts again from that check.
    await jest.advanceTimersByTimeAsync(POLL_MS - 1)
    expect(check).toHaveBeenCalledTimes(2)
    await jest.advanceTimersByTimeAsync(1)
    expect(check).toHaveBeenCalledTimes(3)
    stop()
  })

  it("runs the first check even in a background tab", async () => {
    visibility = "hidden"
    const check = jest.fn().mockResolvedValue(undefined)
    const stop = startPolling(check)
    await jest.advanceTimersByTimeAsync(POLL_MS * 2)
    expect(check).toHaveBeenCalledTimes(1)
    stop()
  })

  it("stops: aborts the check in flight and schedules nothing more", async () => {
    let signal!: AbortSignal
    const check = jest.fn((s: AbortSignal) => {
      signal = s
      return new Promise<void>((_, reject) => s.addEventListener("abort", () => reject(s.reason)))
    })
    const stop = startPolling(check)
    stop()
    expect(signal.aborted).toBe(true)
    window.dispatchEvent(new Event("focus"))
    await jest.advanceTimersByTimeAsync(MAX_BACKOFF_MS * 2)
    expect(check).toHaveBeenCalledTimes(1)
  })
})

describe("startPolling without an immediate first check", () => {
  it("waits for the interval, then checks as usual", async () => {
    const check = jest.fn().mockResolvedValue(undefined)
    const stop = startPolling(check, { immediate: false })
    await jest.advanceTimersByTimeAsync(POLL_MS - 1)
    expect(check).not.toHaveBeenCalled()
    await jest.advanceTimersByTimeAsync(1)
    expect(check).toHaveBeenCalledTimes(1)
    stop()
  })

  it("counts the start as a check: a wake right away doesn't check, a later one does", async () => {
    const check = jest.fn().mockResolvedValue(undefined)
    const stop = startPolling(check, { immediate: false })
    window.dispatchEvent(new Event("focus"))
    await jest.advanceTimersByTimeAsync(0)
    expect(check).not.toHaveBeenCalled()
    await jest.advanceTimersByTimeAsync(WAKE_GAP_MS)
    window.dispatchEvent(new Event("focus"))
    await jest.advanceTimersByTimeAsync(0)
    expect(check).toHaveBeenCalledTimes(1)
    stop()
  })

  it("doesn't start in a hidden tab until it comes back", async () => {
    visibility = "hidden"
    const check = jest.fn().mockResolvedValue(undefined)
    const stop = startPolling(check, { immediate: false })
    await jest.advanceTimersByTimeAsync(POLL_MS * 3)
    expect(check).not.toHaveBeenCalled()
    setVisibility("visible")
    await jest.advanceTimersByTimeAsync(0)
    expect(check).toHaveBeenCalledTimes(1)
    stop()
  })
})

describe("backoffMs", () => {
  it("doubles the wait after each failure, up to MAX_BACKOFF_MS", () => {
    expect([0, 1, 2, 3, 10].map(n => backoffMs(n))).toEqual([POLL_MS, 40_000, 80_000, MAX_BACKOFF_MS, MAX_BACKOFF_MS])
  })
})
