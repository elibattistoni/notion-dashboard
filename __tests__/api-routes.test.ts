/** @jest-environment node */
import { GET as getHealth } from "@/app/api/health/route.local"
import { GET as getComments } from "@/app/api/tasks/[taskId]/comments/route.local"
import { GET as getContent } from "@/app/api/tasks/[taskId]/content/route.local"
import { GET as getDocContent } from "@/app/api/docs/[docId]/content/route.local"
import { GET as getTimeLog } from "@/app/api/tasks/[taskId]/time-log/route.local"
import { loadDocContent, loadTaskComments, loadTaskContent } from "@/lib/notion/content"
import { loadTaskTimeLog } from "@/lib/notion/time-log"

jest.mock("@/lib/notion/content", () => ({
  loadTaskContent: jest.fn(),
  loadTaskComments: jest.fn(),
  loadDocContent: jest.fn(),
}))
const mockContent = jest.mocked(loadTaskContent)
const mockComments = jest.mocked(loadTaskComments)
const mockDoc = jest.mocked(loadDocContent)
jest.mock("@/lib/notion/time-log", () => ({ loadTaskTimeLog: jest.fn() }))
const mockTimeLog = jest.mocked(loadTaskTimeLog)

const call = (taskId: string) =>
  getContent(new Request("http://127.0.0.1:4310/"), { params: Promise.resolve({ taskId }) })

describe("GET /api/tasks/[taskId]/content", () => {
  beforeEach(() => mockContent.mockReset())

  it("rejects an ID that isn't a Notion ID, without asking Notion", async () => {
    const res = await call("..%2F..%2Fv1%2Fusers")
    expect(res.status).toBe(400)
    expect(mockContent).not.toHaveBeenCalled()
  })

  it("answers 404 for a page that isn't a task", async () => {
    mockContent.mockResolvedValue(null)
    const res = await call("00000000000040008000000000000001")
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: "Task not found in the Tasks database." })
  })

  it("returns a task's content, never cached", async () => {
    const content = {
      body: [{ kind: "divider" as const }],
      checklist: [],
      comments: [],
      bodyTruncated: false,
      bodyReadFailed: false,
      commentsTruncated: false,
    }
    mockContent.mockResolvedValue(content)
    const res = await call("00000000000040008000000000000001")
    expect(res.status).toBe(200)
    expect(res.headers.get("cache-control")).toBe("no-store")
    expect(await res.json()).toEqual(content)
  })

  it("passes the request's abort signal on, so a closed window stops the nested reads", async () => {
    mockContent.mockResolvedValue(null)
    const request = new Request("http://127.0.0.1:4310/")
    await getContent(request, { params: Promise.resolve({ taskId: "00000000000040008000000000000001" }) })
    expect(mockContent).toHaveBeenCalledWith("00000000000040008000000000000001", request.signal)
  })
})

describe("GET /api/tasks/[taskId]/time-log", () => {
  const callLog = (taskId: string, request = new Request("http://127.0.0.1:4310/")) =>
    getTimeLog(request, { params: Promise.resolve({ taskId }) })
  beforeEach(() => mockTimeLog.mockReset())

  it("rejects an ID that isn't a Notion ID, without asking Notion", async () => {
    const res = await callLog("..%2F..%2Fv1%2Fusers")
    expect(res.status).toBe(400)
    expect(mockTimeLog).not.toHaveBeenCalled()
  })

  it("returns the entries, never cached, and passes the request's abort signal on", async () => {
    const log = {
      entries: [{ id: "e1", start: "2026-12-08T10:00:00", minutes: 30, source: "Claude" }],
      truncated: false,
    }
    mockTimeLog.mockResolvedValue(log as never)
    const request = new Request("http://127.0.0.1:4310/")
    const res = await callLog("00000000000040008000000000000001", request)
    expect(res.status).toBe(200)
    expect(res.headers.get("cache-control")).toBe("no-store")
    expect(await res.json()).toEqual(log)
    expect(mockTimeLog).toHaveBeenCalledWith("00000000000040008000000000000001", request.signal)
  })

  it("answers a failed Notion read with a safe message", async () => {
    jest.spyOn(console, "error").mockImplementation(() => {})
    mockTimeLog.mockRejectedValue(new Error("socket hang up"))
    const res = await callLog("00000000000040008000000000000001")
    expect(res.status).toBe(502)
    expect(await res.json()).toEqual({ error: "Couldn't reach Notion." })
  })
})

describe("GET /api/health", () => {
  it("names the app, never cached", async () => {
    const res = getHealth()
    expect(res.status).toBe(200)
    expect(res.headers.get("cache-control")).toBe("no-store")
    expect(await res.json()).toEqual({ app: "scorcio" })
  })
})

describe("GET /api/tasks/[taskId]/comments", () => {
  const TASK = "00000000000040008000000000000001"
  const call = (taskId: string, request = new Request("http://127.0.0.1:4310/")) =>
    getComments(request, { params: Promise.resolve({ taskId }) })

  beforeEach(() => mockComments.mockReset())

  it("rejects an ID that isn't a Notion ID, without asking Notion", async () => {
    const res = await call("..%2F..%2Fv1%2Fusers")
    expect(res.status).toBe(400)
    expect(mockComments).not.toHaveBeenCalled()
  })

  it("answers 404 for a page that isn't a task", async () => {
    mockComments.mockResolvedValue(null)
    const res = await call(TASK)
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: "Task not found in the Tasks database." })
  })

  it("returns a task's comments, never cached, and passes the abort signal on", async () => {
    const comments = { comments: [], commentsTruncated: false }
    mockComments.mockResolvedValue(comments)
    const request = new Request("http://127.0.0.1:4310/")
    const res = await call(TASK, request)
    expect(res.status).toBe(200)
    expect(res.headers.get("cache-control")).toBe("no-store")
    expect(await res.json()).toEqual(comments)
    expect(mockComments).toHaveBeenCalledWith(TASK, request.signal)
  })

  it("answers a Notion error with a safe message", async () => {
    mockComments.mockRejectedValue(new Error("secret detail"))
    const log = jest.spyOn(console, "error").mockImplementation(() => {})
    try {
      const res = await call(TASK)
      expect(res.status).toBe(502)
      expect(await res.json()).toEqual({ error: "Couldn't reach Notion." })
    } finally {
      log.mockRestore()
    }
  })
})

describe("GET /api/docs/[docId]/content", () => {
  const DOC = "00000000000040008000000000000003"
  const call = (docId: string, request = new Request("http://127.0.0.1:4310/")) =>
    getDocContent(request, { params: Promise.resolve({ docId }) })

  beforeEach(() => mockDoc.mockReset())

  it("rejects an ID that isn't a Notion ID, without asking Notion", async () => {
    const res = await call("..%2F..%2Fv1%2Fusers")
    expect(res.status).toBe(400)
    expect(mockDoc).not.toHaveBeenCalled()
  })

  it("answers 404 for a page that isn't a doc", async () => {
    mockDoc.mockResolvedValue(null)
    const res = await call(DOC)
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: "Doc not found in the Documents database." })
  })

  it("returns a doc's body, never cached by the browser, and passes the abort signal on", async () => {
    const content = { body: [{ kind: "divider" as const }], bodyTruncated: false, bodyReadFailed: false }
    mockDoc.mockResolvedValue(content)
    const request = new Request("http://127.0.0.1:4310/")
    const res = await call(DOC, request)
    expect(res.status).toBe(200)
    expect(res.headers.get("cache-control")).toBe("no-store")
    expect(await res.json()).toEqual(content)
    expect(mockDoc).toHaveBeenCalledWith(DOC, request.signal)
  })
})
