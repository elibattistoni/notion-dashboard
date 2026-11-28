import { TaskList } from "@/components/prototype/TaskList"

export default async function ProjectListPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params
  return <TaskList projectId={projectId} />
}
