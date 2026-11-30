/** @jest-environment node */
import { GET as getComments } from "@/app/api/tasks/[taskId]/comments/route.local"
import { GET as getContent } from "@/app/api/tasks/[taskId]/content/route.local"
import { loadTaskComments, loadTaskContent } from "@/lib/notion/content"
import { isKnownTask } from "@/lib/notion/live-workspace"

jest.mock("@/lib/notion/content", () => ({ loadTaskContent: jest.fn(), loadTaskComments: jest.fn() }))
jest.mock("@/lib/notion/live-workspace", () => ({ isKnownTask: jest.fn() }))
const mockContent = jest.mocked(loadTaskContent)
const mockComments = jest.mocked(loadTaskComments)
const mockKnown = jest.mocked(isKnownTask)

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

describe("GET /api/tasks/[taskId]/comments", () => {
  const TASK = "00000000000040008000000000000001"
  const call = (taskId: string, request = new Request("http://127.0.0.1:4310/")) =>
    getComments(request, { params: Promise.resolve({ taskId }) })

  beforeEach(() => {
    mockComments.mockReset()
    mockKnown.mockReset()
  })

  it("rejects an ID that isn't a Notion ID, without asking Notion", async () => {
    const res = await call("..%2F..%2Fv1%2Fusers")
    expect(res.status).toBe(400)
    expect(mockKnown).not.toHaveBeenCalled()
    expect(mockComments).not.toHaveBeenCalled()
  })

  it("answers 404 for an ID that isn't a task in the live snapshot, without reading its comments", async () => {
    mockKnown.mockResolvedValue(false)
    const res = await call(TASK)
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: "Task not found in the Tasks database." })
    expect(mockKnown).toHaveBeenCalledWith(TASK)
    expect(mockComments).not.toHaveBeenCalled()
  })

  it("returns a task's comments, never cached, and passes the abort signal on", async () => {
    mockKnown.mockResolvedValue(true)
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
    mockKnown.mockResolvedValue(true)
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
