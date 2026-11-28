import { Modal } from "@/components/prototype/Modal"
import { TaskWindow } from "@/components/prototype/TaskWindow"

// Intercepts /prototype/tasks/[taskId] on client-side navigation and shows it as a modal.
export default async function TaskModal({ params }: { params: Promise<{ taskId: string }> }) {
  const { taskId } = await params
  return (
    <Modal labelledBy={`task-title-${taskId}`}>
      <TaskWindow taskId={taskId} variant="modal" />
    </Modal>
  )
}
