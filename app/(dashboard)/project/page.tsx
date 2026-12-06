import type { Metadata } from "next"
import { ProjectPage } from "@/components/dashboard/ProjectViews"

export const metadata: Metadata = { title: "Project · Notion Dashboard" }

// /project?id=<project id>: the project's List tab.
export default function ProjectListPage() {
  return <ProjectPage tab="list" />
}
