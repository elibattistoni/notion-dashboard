import "server-only"
import { Client } from "@notionhq/client"
import { readNotionToken } from "./token"

// Pinned API version: the R0.0 API test ran against it.
export const NOTION_VERSION = "2026-03-11"

let client: Client | undefined

export async function getNotion(): Promise<Client> {
  client ??= new Client({ auth: await readNotionToken(), notionVersion: NOTION_VERSION })
  return client
}
