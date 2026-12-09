import type { Metadata } from "next"
import { ProjectPage } from "@/components/dashboard/ProjectViews"

export const metadata: Metadata = { title: "Graph" }

// /project/graph?id=<project id>: the project's Graph tab (order of open tasks and their dependencies).
export default function ProjectGraphPage() {
  return <ProjectPage tab="graph" />
}
