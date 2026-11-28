import { DocsList } from "@/components/prototype/ProjectViews"

export default async function ProjectDocsPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params
  return <DocsList projectId={projectId} />
}
