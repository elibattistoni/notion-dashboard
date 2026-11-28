import { Modal } from "@/components/prototype/Modal"
import { PrototypeControls } from "@/components/prototype/Shell"
import { TaskWindow } from "@/components/prototype/TaskWindow"

// Intercepts /prototype/tasks/[taskId] on client-side navigation and shows it as a modal.
export default async function TaskModal({ params }: { params: Promise<{ taskId: string }> }) {
  const { taskId } = await params
  return (
    // The Prototype controls go inside the dialog, so they stay in its focus scope.
    <Modal labelledBy={`task-title-${taskId}`} aside={<PrototypeControls inDialog />}>
      <TaskWindow taskId={taskId} variant="modal" />
    </Modal>
  )
}
