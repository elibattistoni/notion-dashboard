import { act, render, screen } from "@testing-library/react"
import { DataProvider, HydrationMark, useData } from "@/components/dashboard/DataProvider"
import { SourceProvider } from "@/components/sources/SourceContext"
import { createDemoSource } from "@/lib/data/demo-source"

function Status() {
  return <p>status: {useData().status}</p>
}

const settle = () => act(async () => await new Promise(r => setTimeout(r, 0)))

describe("DataProvider waitForHydration", () => {
  it("starts the first load only once the HydrationMark has mounted", async () => {
    const source = createDemoSource()
    const load = jest.spyOn(source, "loadWorkspace")
    const ui = (mark: boolean) => (
      <SourceProvider source={source}>
        <DataProvider waitForHydration>
          {mark ? <HydrationMark /> : null}
          <Status />
        </DataProvider>
      </SourceProvider>
    )
    const { rerender } = render(ui(false))
    await settle()
    expect(load).not.toHaveBeenCalled()
    expect(screen.getByText("status: loading")).toBeInTheDocument()

    rerender(ui(true))
    await settle()
    expect(load).toHaveBeenCalledTimes(1)
    expect(screen.getByText("status: ready")).toBeInTheDocument()
  })

  it("loads at once without the prop", async () => {
    const source = createDemoSource()
    render(
      <SourceProvider source={source}>
        <DataProvider>
          <Status />
        </DataProvider>
      </SourceProvider>,
    )
    await settle()
    expect(screen.getByText("status: ready")).toBeInTheDocument()
  })
})
