// Links to a page in Notion, built from the page ID the data layer already has (no request).
// Used by the Copy link buttons; pure, so both builds can import it.

const NOTION_PAGE = "https://app.notion.com/p/"

/** The Notion URL of a page (project, task or doc). IDs are accepted with or without dashes. */
export function notionPageUrl(id: string): string {
  return NOTION_PAGE + id.replaceAll("-", "").toLowerCase()
}
