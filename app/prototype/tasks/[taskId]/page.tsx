import { TaskWindow } from "@/components/prototype/TaskWindow"

// Full-page task window: shown on a reload or a direct link. Soft navigation shows the modal instead.
export default async function TaskPage({ params }: { params: Promise<{ taskId: string }> }) {
  const { taskId } = await params
  return (
    <div className="flex h-[calc(100vh-7rem)] min-h-[32rem] overflow-hidden rounded-xl border border-neutral-200 dark:border-neutral-800">
      <TaskWindow taskId={taskId} variant="page" />
    </div>
  )
}
