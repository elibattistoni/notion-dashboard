import { isNotionClientError } from "@notionhq/client"
import Link from "next/link"
import { getLatestTask, type TaskSummary } from "@/lib/notion/tasks"
import { NotionTokenError } from "@/lib/notion/token"

// Read from Notion on every request (never at build time).
export const dynamic = "force-dynamic"

export default async function Home() {
  let task: TaskSummary | null = null
  let error: string | null = null
  try {
    task = await getLatestTask()
  } catch (e) {
    error =
      e instanceof NotionTokenError
        ? e.message
        : isNotionClientError(e)
          ? `Notion returned an error (${e.code}).`
          : "Couldn't reach Notion."
  }

  return (
    <main className="mx-auto max-w-2xl px-6 py-16">
      <h1 className="text-2xl font-semibold">Notion Dashboard</h1>
      <p className="mt-2 text-neutral-600 dark:text-neutral-400">R0.0: the server reads Notion. Latest edited task:</p>
      {error ? (
        <p role="alert" className="mt-6 rounded-lg bg-red-50 p-4 text-red-800 dark:bg-red-950 dark:text-red-200">
          {error}
        </p>
      ) : task ? (
        <article className="mt-6 rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
          <h2 className="font-medium">
            <a href={task.url} className="underline-offset-2 hover:underline">
              {task.name}
            </a>
          </h2>
          <p className="mt-2 flex items-center gap-3 text-sm text-neutral-600 dark:text-neutral-400">
            {task.status && (
              <span className="rounded-full bg-blue-100 px-2.5 py-0.5 text-blue-800 dark:bg-blue-900 dark:text-blue-100">
                {task.status}
              </span>
            )}
            <span>Last edited {new Date(task.lastEdited).toLocaleString("en-GB")}</span>
          </p>
        </article>
      ) : (
        <p className="mt-6">No tasks found.</p>
      )}
      <p className="mt-10 text-sm">
        <Link href="/prototype" className="text-blue-700 underline-offset-2 hover:underline dark:text-blue-400">
          Open the UI prototype (made-up data)
        </Link>
      </p>
    </main>
  )
}
