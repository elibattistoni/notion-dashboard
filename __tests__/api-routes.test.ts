/** @jest-environment node */
import { GET as getHealth } from "@/app/api/health/route.local"
import { GET as getContent } from "@/app/api/tasks/[taskId]/content/route.local"
import { loadTaskContent } from "@/lib/notion/content"

jest.mock("@/lib/notion/content", () => ({ loadTaskContent: jest.fn() }))
const mockContent = jest.mocked(loadTaskContent)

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

describe("GET /api/health", () => {
  it("names the app, never cached", async () => {
    const res = getHealth()
    expect(res.status).toBe(200)
    expect(res.headers.get("cache-control")).toBe("no-store")
    expect(await res.json()).toEqual({ app: "notion-dashboard" })
  })
})
