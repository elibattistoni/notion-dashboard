// Test helpers: render a view on a data source (the demo one by default), with next/navigation
// replaced by a fake whose URL tests can set. Call mockNavigation() at the top of a test file.
import { render } from "@testing-library/react"
import { DataProvider } from "@/components/dashboard/DataProvider"
import { SourceProvider } from "@/components/sources/SourceContext"
import { createDemoSource } from "@/lib/data/demo-source"
import type { DataSource } from "@/lib/data/source"
import type { Workspace } from "@/lib/data/types"

export const navigation = {
  pathname: "/",
  search: "",
  back: jest.fn(),
  replace: jest.fn(),
  push: jest.fn(),
  reset() {
    this.pathname = "/"
    this.search = ""
    this.back.mockClear()
    this.replace.mockClear()
    this.push.mockClear()
  },
}

/** The module factory for jest.mock("next/navigation", ...). */
export function navigationMock() {
  // One router object for every render, like Next.js's: effects that depend on it don't rerun.
  const router = { back: navigation.back, replace: navigation.replace, push: navigation.push }
  return {
    useRouter: () => router,
    usePathname: () => navigation.pathname,
    useSearchParams: () => new URLSearchParams(navigation.search),
  }
}

export function renderWithData(ui: React.ReactNode, source: DataSource = createDemoSource()) {
  return render(
    <SourceProvider source={source}>
      <DataProvider>{ui}</DataProvider>
    </SourceProvider>,
  )
}

/** A source with fixed data (e.g. empty) or one that never answers (`null`). */
export function fixedSource(workspace: Workspace | null): DataSource {
  return {
    kind: "demo",
    loadWorkspace: () => (workspace ? Promise.resolve(workspace) : new Promise(() => {})),
    loadTaskContent: () => new Promise(() => {}),
    loadTaskComments: () => new Promise(() => {}),
    loadTaskTimeLog: () => new Promise(() => {}),
    loadDocContent: () => new Promise(() => {}),
  }
}
