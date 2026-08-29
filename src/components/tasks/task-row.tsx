"use client";

import { useState, useTransition } from "react";
import { Pencil, Trash2 } from "lucide-react";
import { deleteTaskAction } from "@/actions/tasks";
import { isOverdue, taskDueLabel } from "@/lib/date";
import { Button } from "@/components/ui/button";
import { TaskCheckbox } from "@/components/task-checkbox";
import { TaskForm, type TaskListOption } from "@/components/tasks/task-form";

/**
 * Shape declared locally rather than imported from `lib/google/tasks`, which is
 * `server-only` — same approach as `goal-row`.
 */
export type RowTask = {
  id: string;
  listId: string;
  title: string;
  notes: string | null;
  due: string | null;
  completed: boolean;
};

function DueAndNotes({ task, tz }: { task: RowTask; tz: string }) {
  if (!task.due && !task.notes) return null;

  return (
    <span className="mt-0.5 block space-y-0.5">
      {task.due && (
        <span
          className={
            !task.completed && isOverdue(task.due, tz)
              ? "block text-xs text-destructive"
              : "block text-xs text-muted-foreground"
          }
        >
          {taskDueLabel(task.due, tz)}
        </span>
      )}
      {task.notes && (
        <span className="block text-xs whitespace-pre-line text-muted-foreground">
          {task.notes}
        </span>
      )}
    </span>
  );
}

export function TaskRow({
  task,
  subtasks = [],
  tz,
  lists,
}: {
  task: RowTask;
  subtasks?: RowTask[];
  tz: string;
  lists: TaskListOption[];
}) {
  const [editing, setEditing] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  if (editing) {
    return (
      <li className="rounded-md border border-border bg-background p-3">
        <TaskForm lists={lists} task={task} onDone={() => setEditing(false)} />
      </li>
    );
  }

  return (
    <li className="group">
      <div className="flex items-start gap-2">
        <TaskCheckbox
          listId={task.listId}
          taskId={task.id}
          title={task.title}
          completed={task.completed}
          className="min-w-0 flex-1"
        >
          <DueAndNotes task={task} tz={tz} />
        </TaskCheckbox>

        {/* Always present on touch, where there is no hover to reveal them. */}
        <div className="flex shrink-0 gap-0.5 opacity-60 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
          <Button
            size="sm"
            variant="ghost"
            className="size-8 px-0"
            onClick={() => setEditing(true)}
            disabled={pending}
          >
            <Pencil />
            <span className="sr-only">Edit “{task.title}”</span>
          </Button>

          <Button
            size="sm"
            variant="ghost"
            className="size-8 px-0 text-muted-foreground hover:text-destructive"
            disabled={pending}
            onClick={() => {
              if (!confirm(`Delete “${task.title}”? This removes it from Google Tasks.`)) return;
              setError(null);
              startTransition(async () => {
                const result = await deleteTaskAction(task.listId, task.id);
                if (result.error) setError(result.error);
              });
            }}
          >
            <Trash2 />
            <span className="sr-only">Delete “{task.title}”</span>
          </Button>
        </div>
      </div>

      {error && <p className="pl-6 text-xs text-destructive">{error}</p>}

      {subtasks.length > 0 && (
        <ul className="mt-2 ml-6 space-y-2 border-l border-border pl-3">
          {subtasks.map((child) => (
            <TaskRow key={child.id} task={child} tz={tz} lists={lists} />
          ))}
        </ul>
      )}
    </li>
  );
}
