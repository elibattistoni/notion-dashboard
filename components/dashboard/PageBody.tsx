// A Notion page body (BodyBlock[]) drawn as HTML: headings, paragraphs, lists, to-dos, toggles,
// quotes, callouts, code, tables and dividers, with bold/italic/code/links/colours inside the text.
// Plain React elements only: no HTML strings from Notion reach the DOM, and links are already limited
// to http(s) and mailto by the source (see safeHref).

import type { BodyBlock, NotionColor, RichSpan } from "@/lib/data/types"

/**
 * The classes (app/globals.css) for a Notion text colour or highlight: no style attributes, which the
 * CSP blocks. A block's colour goes on its outer element, so it covers its nested blocks too.
 */
function colorClass(color: NotionColor | undefined): string | undefined {
  if (!color) return undefined
  return color.endsWith("_background")
    ? `nc-highlight nc-${color.replace("_background", "-bg")}`
    : `nc-text nc-${color}`
}

function blockColorClass(color: NotionColor | undefined): string | undefined {
  return color && `nc-block ${colorClass(color)}`
}

export function PageBody({ blocks }: { blocks: BodyBlock[] }) {
  return (
    // Long URLs break anywhere instead of running out of the window.
    <div className="space-y-3 wrap-break-word">
      {groupLists(blocks).map((g, i) => (
        <Group key={i} group={g} />
      ))}
    </div>
  )
}

type ListKind = "bulleted" | "numbered" | "todo"
type ListBlock = Extract<BodyBlock, { kind: ListKind }>
type Group = { list: ListKind; items: ListBlock[] } | { block: Exclude<BodyBlock, ListBlock> }

const isListBlock = (b: BodyBlock): b is ListBlock =>
  b.kind === "bulleted" || b.kind === "numbered" || b.kind === "todo"

/** Consecutive list items of one kind form one list, as in Notion. */
function groupLists(blocks: BodyBlock[]): Group[] {
  const groups: Group[] = []
  for (const block of blocks) {
    const last = groups.at(-1)
    if (!isListBlock(block)) groups.push({ block })
    else if (last && "list" in last && last.list === block.kind) last.items.push(block)
    else groups.push({ list: block.kind, items: [block] })
  }
  return groups
}

function Group({ group }: { group: Group }) {
  if ("block" in group) return <Block block={group.block} />
  if (group.list === "todo") {
    return (
      <ul className="space-y-1.5">
        {group.items.map((item, i) => (
          <li key={i} className={blockColorClass(item.color)}>
            {item.kind === "todo" && (
              <>
                {/* The label names the checkbox, so assistive technology reads text and state together. */}
                <label className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    checked={item.checked}
                    readOnly
                    disabled
                    className="mt-1 size-4 shrink-0 accent-blue-600"
                  />
                  <span className={item.checked ? "text-muted line-through" : ""}>
                    <Rich spans={item.text} />
                  </span>
                </label>
                <Nested blocks={item.children} />
              </>
            )}
          </li>
        ))}
      </ul>
    )
  }
  const List = group.list === "numbered" ? "ol" : "ul"
  return (
    <List className={`space-y-1 pl-5 ${group.list === "numbered" ? "list-decimal" : "list-disc"}`}>
      {group.items.map((item, i) => (
        <li key={i} className={blockColorClass(item.color)}>
          <Rich spans={item.text} />
          <Nested blocks={item.children} />
        </li>
      ))}
    </List>
  )
}

function Nested({ blocks }: { blocks: BodyBlock[] }) {
  if (blocks.length === 0) return null
  return (
    <div className="mt-1.5 pl-6">
      <PageBody blocks={blocks} />
    </div>
  )
}

const HEADING_CLASS = {
  1: "text-lg font-semibold",
  2: "text-base font-semibold",
  3: "text-sm font-semibold",
  4: "text-sm font-medium text-muted",
}

/** The words before ": open in Notion" on a line for an image, embed or sub-page. */
const IN_NOTION_LABEL = { image: "Image", embed: "Embed", "sub-page": "Sub-page" }

/** Same look as a hint, so the links don't compete with the text around them. */
const HINT_CLASS = "text-xs text-muted italic"

function Block({ block }: { block: Exclude<BodyBlock, ListBlock> }) {
  switch (block.kind) {
    case "heading": {
      // The window's title is the h2, so the page's own headings start at h3.
      const H = (["h3", "h4", "h5", "h6"] as const)[block.level - 1]
      if (block.toggleable) {
        // Folded like in Notion: the heading is the summary, its children open under it.
        return (
          <details className={blockColorClass(block.color)}>
            <summary className="cursor-pointer rounded pt-2 outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
              <H className={`inline ${HEADING_CLASS[block.level]} ${colorClass(block.color) ?? ""}`}>
                <Rich spans={block.text} />
              </H>
            </summary>
            <Nested blocks={block.children} />
          </details>
        )
      }
      const heading = (
        <>
          {/* The class is on the heading too: a level 4's own grey would win over an inherited colour. */}
          <H className={`pt-2 ${HEADING_CLASS[block.level]} ${colorClass(block.color) ?? ""}`}>
            <Rich spans={block.text} />
          </H>
          <Nested blocks={block.children} />
        </>
      )
      return block.color ? <div className={blockColorClass(block.color)}>{heading}</div> : heading
    }
    case "paragraph":
      return (
        <div className={blockColorClass(block.color)}>
          <p>
            <Rich spans={block.text} />
          </p>
          <Nested blocks={block.children} />
        </div>
      )
    case "quote":
      return (
        <blockquote
          className={`border-l-2 border-(--outline-line) pl-3 text-neutral-700 dark:text-neutral-300 ${blockColorClass(block.color) ?? ""}`}
        >
          <Rich spans={block.text} />
          <Nested blocks={block.children} />
        </blockquote>
      )
    case "callout":
      return (
        <div className={`rounded-md bg-(--tag-bg) px-3 py-2 ${blockColorClass(block.color) ?? ""}`}>
          <Rich spans={block.text} />
          <Nested blocks={block.children} />
        </div>
      )
    case "toggle":
      return (
        <details className={blockColorClass(block.color)}>
          <summary className="cursor-pointer rounded outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
            <Rich spans={block.text} />
          </summary>
          <Nested blocks={block.children} />
        </details>
      )
    case "code":
      return (
        <figure>
          {block.language && block.language !== "plain text" && (
            <figcaption className="mb-1 text-xs text-muted">{block.language}</figcaption>
          )}
          <pre className="overflow-x-auto rounded-md bg-(--tag-bg) p-3 text-xs leading-5">
            <code>{block.code}</code>
          </pre>
        </figure>
      )
    case "table":
      return <Table block={block} />
    case "divider":
      return <hr className="border-line" />
    case "inNotion": {
      const label = `${IN_NOTION_LABEL[block.what]}${block.title ? ` “${block.title}”` : ""}`
      return (
        <p className={HINT_CLASS}>
          {block.href ? (
            // The whole line is the link, so each one has its own name ("Image: open in Notion"…).
            <a
              href={block.href}
              target="_blank"
              rel="noreferrer"
              className="rounded text-link underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              {label}: open in Notion
            </a>
          ) : (
            // The demo has no Notion pages to link to.
            <>{label}: shown in Notion only</>
          )}
        </p>
      )
    }
    case "unsupported":
      return (
        <p className={HINT_CLASS}>
          {unsupportedLabel(block.type)} isn&apos;t shown here: open the page in Notion to see it.
        </p>
      )
  }
}

function Table({ block }: { block: Extract<BodyBlock, { kind: "table" }> }) {
  const [head, ...rest] = block.rows
  const body = block.columnHeader ? rest : block.rows
  // The outer border and its rounded corners are on the wrapper; cells draw only the inner lines.
  const cell = "border-r border-b border-line px-2 py-1 text-left align-top"
  return (
    <div className="w-fit max-w-full overflow-x-auto rounded-md border border-line">
      <table className="border-collapse text-sm [&_tbody_tr:last-child>*]:border-b-0 [&_tr>*:last-child]:border-r-0">
        {block.columnHeader && head && (
          <thead className="bg-page">
            <tr>
              {head.map((c, i) => (
                <th key={i} scope="col" className={`${cell} font-medium`}>
                  <Rich spans={c} />
                </th>
              ))}
            </tr>
          </thead>
        )}
        <tbody>
          {body.map((row, r) => (
            <tr key={r}>
              {row.map((c, i) =>
                block.rowHeader && i === 0 ? (
                  <th key={i} scope="row" className={`${cell} font-medium`}>
                    <Rich spans={c} />
                  </th>
                ) : (
                  <td key={i} className={cell}>
                    <Rich spans={c} />
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Rich text as nested inline elements, one span at a time. */
export function Rich({ spans }: { spans: RichSpan[] }) {
  return spans.map((s, i) => {
    let node: React.ReactNode = s.text
    if (s.code) node = <code className="rounded bg-(--tag-bg) px-1.5 py-0.5 text-[0.85em]">{node}</code>
    if (s.bold) node = <strong className="font-semibold">{node}</strong>
    if (s.italic) node = <em>{node}</em>
    if (s.strikethrough) node = <s>{node}</s>
    if (s.underline) node = <u>{node}</u>
    if (s.href) {
      node = (
        <a
          href={s.href}
          target="_blank"
          rel="noreferrer"
          className="rounded text-link underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        >
          {node}
        </a>
      )
    }
    return (
      <span key={i} className={colorClass(s.color)}>
        {node}
      </span>
    )
  })
}

const UNSUPPORTED: Record<string, string> = {
  video: "A video",
  audio: "An audio file",
  file: "A file",
  pdf: "A PDF",
  bookmark: "A bookmark",
  link_preview: "A link preview",
  child_database: "A database",
  equation: "An equation",
  column_list: "A block in columns",
  synced_block: "A synced block",
}

/** What the hint calls a block the dashboard doesn't draw. */
export function unsupportedLabel(type: string): string {
  return UNSUPPORTED[type] ?? "A block"
}
