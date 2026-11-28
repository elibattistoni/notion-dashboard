import { ProjectHeader } from "@/components/prototype/ProjectViews"

export default async function ProjectLayout({
  children,
  params,
}: {
  children: React.ReactNode
  params: Promise<{ projectId: string }>
}) {
  const { projectId } = await params
  return (
    // Capped and centred: the row details stay close to the task names on wide windows.
    <div className="mx-auto max-w-5xl">
      <ProjectHeader projectId={projectId} />
      {children}
    </div>
  )
}
