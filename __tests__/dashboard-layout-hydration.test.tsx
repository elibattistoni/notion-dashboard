/** @jest-environment jsdom */
import { act } from "@testing-library/react"
import { use } from "react"
import { hydrateRoot } from "react-dom/client"
import { renderToString } from "react-dom/server"
import DashboardLayout from "@/app/(dashboard)/layout"
import { useData } from "@/components/dashboard/DataProvider"
import { SourceProvider } from "@/components/sources/SourceContext"
import { createDemoSource } from "@/lib/data/demo-source"

// The shell stands in for the real one: it shows what the sidebar shows (loading or ready) and can be
// held back in the browser, like a chunk that has not arrived yet.
let release: () => void
let held: Promise<void> | null = null
jest.mock("@/components/dashboard/Shell", () => ({
  ShellPlaceholder: () => <p>placeholder</p>,
  AppShell: () => {
    if (held) use(held)
    return <p>sidebar: {useData().status}</p>
  },
}))

const settle = () => act(async () => await new Promise(r => setTimeout(r, 0)))

it("loads the data only after the shell has hydrated, so the first browser render matches the server's", async () => {
  const source = createDemoSource()
  const tree = (
    <SourceProvider source={source}>
      <DashboardLayout>{null}</DashboardLayout>
    </SourceProvider>
  )
  const container = document.createElement("div")
  document.body.append(container)
  container.innerHTML = renderToString(tree)
  expect(container.textContent).toBe("sidebar: loading")

  held = new Promise<void>(resolve => (release = resolve))
  const load = jest.spyOn(source, "loadWorkspace")
  const errors: unknown[] = []
  const consoleError = jest.spyOn(console, "error").mockImplementation(() => {})
  let root!: ReturnType<typeof hydrateRoot>
  await act(async () => {
    root = hydrateRoot(container, tree, { onRecoverableError: e => errors.push(e) })
  })
  await settle()
  expect(load).not.toHaveBeenCalled()

  held = null
  await act(async () => release())
  await settle()
  expect(load).toHaveBeenCalledTimes(1)
  expect(errors).toEqual([])
  expect(container.textContent).toBe("sidebar: ready")

  act(() => root.unmount())
  consoleError.mockRestore()
  container.remove()
})
