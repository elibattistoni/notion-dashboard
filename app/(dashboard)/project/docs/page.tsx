import type { Metadata } from "next"
import { ProjectPage } from "@/components/dashboard/ProjectViews"

export const metadata: Metadata = { title: "Docs · Notion Dashboard" }

// /project/docs?id=<project id>: the project's Docs tab.
export default function ProjectDocsPage() {
  return <ProjectPage tab="docs" />
}
