import { readFileSync } from "node:fs"
import { join } from "node:path"
import { render, screen } from "@testing-library/react"
import { PageBody } from "@/components/dashboard/PageBody"
import { NOTION_HUES, type BodyBlock } from "@/lib/data/types"
import { mapBlocks, mapRichText } from "@/lib/notion/content"

const rich = (text: string, color?: string) => [{ plain_text: text, annotations: { color } }]

describe("reading Notion colours", () => {
  it("keeps text colours and highlights, and drops default and unknown ones", () => {
    const colors = ["red", "yellow_background", "default", "default_background", "teal", undefined]
    expect(colors.map(c => mapRichText(rich("a", c))[0].color)).toEqual([
      "red",
      "yellow_background",
      undefined,
      undefined,
      undefined,
      undefined,
    ])
  })

  it("keeps the colour of every kind of block that holds text", () => {
    const types = [
      "paragraph",
      "heading_2",
      "bulleted_list_item",
      "numbered_list_item",
      "to_do",
      "quote",
      "callout",
      "toggle",
    ]
    const blocks = types.map(type => ({ id: type, type, [type]: { rich_text: rich("a"), color: "blue" } }))
    expect(mapBlocks(blocks).map(b => "color" in b && b.color)).toEqual(types.map(() => "blue"))
    const plain = mapBlocks([{ id: "p", type: "paragraph", paragraph: { rich_text: rich("a"), color: "default" } }])
    expect(plain[0]).not.toHaveProperty("color")
  })
})

describe("drawing Notion colours", () => {
  it("gives a piece of text its colour or highlight class", () => {
    const blocks: BodyBlock[] = [
      {
        kind: "paragraph",
        text: [
          { text: "warm", color: "red" },
          { text: "marked", color: "yellow_background" },
        ],
        children: [],
      },
    ]
    render(<PageBody blocks={blocks} />)
    expect(screen.getByText("warm")).toHaveClass("nc-red")
    expect(screen.getByText("marked")).toHaveClass("nc-highlight", "nc-yellow-bg")
    // nc-text lets nested quotes and small headings inherit a text colour (not a highlight).
    expect(screen.getByText("warm")).toHaveClass("nc-text")
    expect(screen.getByText("marked")).not.toHaveClass("nc-text")
  })

  it("puts a block's colour around its text and nested blocks", () => {
    const child: BodyBlock = { kind: "paragraph", text: [{ text: "inside" }], children: [] }
    const text = (t: string) => [{ text: t }]
    const color = "green_background" as const
    const { container } = render(
      <PageBody
        blocks={[
          { kind: "paragraph", text: text("para"), children: [child], color },
          { kind: "heading", level: 4, text: text("head"), children: [], color },
          { kind: "heading", level: 2, text: text("folded"), children: [], color, toggleable: true },
          { kind: "bulleted", text: text("item"), children: [], color },
          { kind: "todo", text: text("step"), checked: false, children: [], color },
          { kind: "quote", text: text("said"), children: [], color },
          { kind: "callout", text: text("note"), children: [], color },
          { kind: "toggle", text: text("more"), children: [], color },
        ]}
      />,
    )
    for (const word of ["para", "inside", "head", "folded", "item", "step", "said", "note", "more"]) {
      expect(screen.getByText(word).closest(".nc-block.nc-green-bg")).not.toBeNull()
    }
    expect(container.querySelector("[style]")).toBeNull()
  })
})

// WCAG contrast, from the colour variables in app/globals.css.
const css = readFileSync(join(process.cwd(), "app/globals.css"), "utf8")

function variables(selector: ":root" | ":root.dark"): Record<string, string> {
  const blocks = css.matchAll(new RegExp(`^${selector.replace(".", "\\.")} \\{([^}]*)\\}`, "gm"))
  const body = [...blocks].map(m => m[1]).join("")
  return Object.fromEntries([...body.matchAll(/--([\w-]+): (#[0-9a-f]{6});/g)].map(m => [m[1], m[2]]))
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map(i => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

describe.each([":root", ":root.dark"] as const)("contrast in %s", selector => {
  const v = variables(selector)
  const textColors = NOTION_HUES.map(hue => `nc-${hue}`)
  const highlights = NOTION_HUES.map(hue => `nc-${hue}-bg`)

  it("defines a class and a value for every colour", () => {
    for (const name of [...textColors, ...highlights]) {
      expect(v[name]).toBeDefined()
      expect(css).toContain(`.${name} {`)
    }
  })

  // Tailwind's neutral greys for body text and quotes (RootDocument, PageBody), not in globals.css.
  const greys: Record<string, string> =
    selector === ":root"
      ? { "neutral-900": "#171717", "neutral-700": "#404040" }
      : { "neutral-100": "#f5f5f5", "neutral-300": "#d4d4d4" }
  Object.assign(v, greys)

  it("reaches 4.5:1 for every text colour on every highlight and surface", () => {
    const low = [...textColors, ...Object.keys(greys), "link", "muted"].flatMap(fg =>
      [...highlights, "card", "page", "tag-bg"]
        .filter(bg => contrast(v[fg], v[bg]) < 4.5)
        .map(bg => `${fg} on ${bg}: ${contrast(v[fg], v[bg]).toFixed(2)}`),
    )
    expect(low).toEqual([])
  })
})

// The Graph tab's cards (components/dashboard/ProjectGraph.tsx) sit on the card surface in the same
// colour, so in dark mode their edge is all that shows them.
describe("Graph tab contrast in :root.dark", () => {
  const v = variables(":root.dark")

  it("reaches 3:1 for card edges and arrows on the graph's background", () => {
    for (const name of ["graph-edge", "graph-edge-closed", "arrow", "arrow-cross"]) {
      expect(contrast(v[name], v.card)).toBeGreaterThanOrEqual(3)
    }
  })
})
