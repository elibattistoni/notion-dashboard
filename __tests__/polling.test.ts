import { CHECK_GAP_MS, checkOnWake } from "@/lib/data/polling"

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
const focus = () => window.dispatchEvent(new Event("focus"))
const HOUR = 60 * 60_000

describe("checkOnWake", () => {
  it("checks at once, then never by itself: no timer", async () => {
    const check = jest.fn().mockResolvedValue(undefined)
    const stop = checkOnWake(check)
    await jest.advanceTimersByTimeAsync(0)
    expect(check).toHaveBeenCalledTimes(1)
    await jest.advanceTimersByTimeAsync(HOUR)
    expect(check).toHaveBeenCalledTimes(1)
    expect(jest.getTimerCount()).toBe(0)
    stop()
  })

  it("checks on focus, unless the last check started less than CHECK_GAP_MS ago", async () => {
    const check = jest.fn().mockResolvedValue(undefined)
    const stop = checkOnWake(check)
    await jest.advanceTimersByTimeAsync(CHECK_GAP_MS - 1)
    focus()
    expect(check).toHaveBeenCalledTimes(1)
    await jest.advanceTimersByTimeAsync(1)
    focus()
    expect(check).toHaveBeenCalledTimes(2)
    stop()
  })

  it("drops a wake within the gap instead of delaying it", async () => {
    const check = jest.fn().mockResolvedValue(undefined)
    const stop = checkOnWake(check)
    await jest.advanceTimersByTimeAsync(1_000)
    focus()
    await jest.advanceTimersByTimeAsync(HOUR)
    expect(check).toHaveBeenCalledTimes(1)
    stop()
  })

  it("checks when the tab comes back, and not while it is hidden", async () => {
    const check = jest.fn().mockResolvedValue(undefined)
    const stop = checkOnWake(check)
    await jest.advanceTimersByTimeAsync(0)
    setVisibility("hidden")
    await jest.advanceTimersByTimeAsync(CHECK_GAP_MS)
    focus() // a focus event while the page is hidden does nothing
    expect(check).toHaveBeenCalledTimes(1)
    setVisibility("visible")
    expect(check).toHaveBeenCalledTimes(2)
    focus() // the focus that comes with it costs nothing more
    expect(check).toHaveBeenCalledTimes(2)
    stop()
  })

  it("runs one check at a time: a wake during a slow check doesn't start another", async () => {
    let finish!: () => void
    const check = jest.fn(() => new Promise<void>(r => (finish = r)))
    const stop = checkOnWake(check)
    await jest.advanceTimersByTimeAsync(CHECK_GAP_MS * 2)
    focus()
    expect(check).toHaveBeenCalledTimes(1)
    finish()
    await jest.advanceTimersByTimeAsync(0)
    focus() // the gap counts from when the check started
    expect(check).toHaveBeenCalledTimes(2)
    stop()
  })

  it("tries a failed check again only at a later wake", async () => {
    const check = jest.fn().mockRejectedValue(new Error("down"))
    const stop = checkOnWake(check)
    await jest.advanceTimersByTimeAsync(HOUR)
    expect(check).toHaveBeenCalledTimes(1)
    focus()
    await jest.advanceTimersByTimeAsync(0)
    expect(check).toHaveBeenCalledTimes(2)
    stop()
  })

  it("checks on focus after the clock was set back, instead of waiting for it to catch up", async () => {
    const check = jest.fn().mockResolvedValue(undefined)
    const stop = checkOnWake(check)
    await jest.advanceTimersByTimeAsync(0)
    jest.setSystemTime(Date.now() - HOUR)
    focus()
    expect(check).toHaveBeenCalledTimes(2)
    stop()
  })

  it("runs the first check even in a background tab", async () => {
    visibility = "hidden"
    const check = jest.fn().mockResolvedValue(undefined)
    const stop = checkOnWake(check)
    await jest.advanceTimersByTimeAsync(0)
    expect(check).toHaveBeenCalledTimes(1)
    stop()
  })

  it("stops: aborts the check in flight and reacts to nothing more", async () => {
    let signal!: AbortSignal
    const check = jest.fn((s: AbortSignal) => {
      signal = s
      return new Promise<void>((_, reject) => s.addEventListener("abort", () => reject(s.reason)))
    })
    const stop = checkOnWake(check)
    stop()
    expect(signal.aborted).toBe(true)
    await jest.advanceTimersByTimeAsync(CHECK_GAP_MS)
    focus()
    setVisibility("visible")
    expect(check).toHaveBeenCalledTimes(1)
  })
})

describe("checkOnWake without an immediate first check", () => {
  it("doesn't check at the start, and counts the start for the gap", async () => {
    const check = jest.fn().mockResolvedValue(undefined)
    const stop = checkOnWake(check, { immediate: false })
    focus()
    await jest.advanceTimersByTimeAsync(CHECK_GAP_MS - 1)
    focus()
    expect(check).not.toHaveBeenCalled()
    await jest.advanceTimersByTimeAsync(1)
    focus()
    expect(check).toHaveBeenCalledTimes(1)
    stop()
  })

  it("waits for a wake, however long", async () => {
    const check = jest.fn().mockResolvedValue(undefined)
    const stop = checkOnWake(check, { immediate: false })
    await jest.advanceTimersByTimeAsync(HOUR)
    expect(check).not.toHaveBeenCalled()
    setVisibility("visible")
    expect(check).toHaveBeenCalledTimes(1)
    stop()
  })
})
