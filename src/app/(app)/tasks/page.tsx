import { requireUser } from "@/lib/auth";
import { cached, cacheKey, TTL } from "@/lib/cache";
import { safeSource } from "@/lib/google/client";
import {
  completedTasks,
  incompleteTasks,
  nestTasks,
  taskLists,
  type Task,
} from "@/lib/google/tasks";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { CardError, EmptyState } from "@/components/ui/badge";
import { TaskForm } from "@/components/tasks/task-form";
import { TaskRow } from "@/components/tasks/task-row";
import { RefreshButton } from "@/components/refresh-button";
import { ReconnectNotice } from "@/components/reconnect-notice";

export const metadata = { title: "Tasks · Personal OS" };
export const dynamic = "force-dynamic";

export default async function TasksPage() {
  const user = await requireUser();
  const listId = user.settings.taskListId;

  const [open, done, lists] = await Promise.all([
    safeSource("tasks", () =>
      cached(cacheKey.tasks(user.id), TTL.tasks, () => incompleteTasks(user.id, listId)),
    ),
    // Completed tasks are their own read: ticking a task also marks it hidden, so
    // they need `showHidden` and can't come back in the same request.
    safeSource("completed tasks", () => completedTasks(user.id, listId)),
    safeSource("task lists", () =>
      cached(cacheKey.taskLists(user.id), TTL.containers, () => taskLists(user.id)),
    ),
  ]);

  const listOptions = lists.ok ? lists.data : [];
  const defaultListId = listId ?? listOptions[0]?.id;

  return (
    <div className="space-y-5">
      <header className="space-y-1">
        <div className="flex items-baseline justify-between gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">Tasks</h1>
          <RefreshButton />
        </div>
        <p className="text-sm text-muted-foreground">
          {open.ok
            ? `${open.data.length} incomplete · synced with Google Tasks`
            : "Google Tasks"}
        </p>
      </header>

      <ReconnectNotice />

      {listOptions.length > 0 && (
        <details className="rounded-lg border border-border bg-card">
          <summary className="cursor-pointer list-none px-4 py-3 text-sm font-medium select-none">
            + New task
          </summary>
          <div className="border-t border-border p-4">
            <TaskForm lists={listOptions} defaultListId={defaultListId} />
          </div>
        </details>
      )}

      {!open.ok ? (
        <CardError message={open.error} needsReconnect={open.needsReconnect} />
      ) : open.data.length === 0 ? (
        <EmptyState>Nothing outstanding.</EmptyState>
      ) : (
        <div className="space-y-4">
          {groupByList(open.data).map(([listTitle, tasks]) => (
            <Card key={listTitle}>
              <CardHeader>
                <CardTitle>{listTitle}</CardTitle>
                <span className="tnum text-xs text-muted-foreground">{tasks.length}</span>
              </CardHeader>
              <CardContent>
                <ul className="space-y-2.5">
                  {nestTasks(tasks).map(({ task, children }) => (
                    <TaskRow
                      key={task.id}
                      task={task}
                      subtasks={children}
                      tz={user.timezone}
                      lists={listOptions}
                    />
                  ))}
                </ul>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {done.ok && done.data.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm font-medium text-muted-foreground select-none">
            Completed ({done.data.length})
          </summary>
          <ul className="mt-3 space-y-2.5 rounded-lg border border-border bg-card p-4">
            {done.data.map((task) => (
              <TaskRow key={task.id} task={task} tz={user.timezone} lists={listOptions} />
            ))}
          </ul>
        </details>
      )}

      <p className="text-xs text-muted-foreground">
        Google Tasks stays the source of truth — everything here writes straight through to it.
        Subtasks show nested but can&apos;t be re-parented, and tasks can&apos;t be moved between
        lists.
      </p>
    </div>
  );
}

function groupByList(tasks: Task[]): [string, Task[]][] {
  const groups = new Map<string, Task[]>();
  for (const t of tasks) {
    if (!groups.has(t.listTitle)) groups.set(t.listTitle, []);
    groups.get(t.listTitle)!.push(t);
  }
  return [...groups.entries()];
}
