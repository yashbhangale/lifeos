"use client";

import { useActionState } from "react";
import {
  createTaskAction,
  updateTaskAction,
  type TaskActionResult,
} from "@/actions/tasks";
import { Button } from "@/components/ui/button";
import { FieldRow, Input, Label, Select, Textarea } from "@/components/ui/input";

export type TaskListOption = { id: string; title: string };

export type EditableTask = {
  id: string;
  listId: string;
  title: string;
  notes: string | null;
  due: string | null;
};

/**
 * Google Tasks stores `due` as date-only and always hands it back as
 * `…T00:00:00.000Z`, so slicing the string is both correct and safer than going
 * through `Date` — parsing and reformatting would shift the day west of UTC.
 */
function dueInputValue(due: string | null): string {
  return due ? due.slice(0, 10) : "";
}

export function TaskForm({
  lists,
  task,
  defaultListId,
  onDone,
}: {
  lists: TaskListOption[];
  task?: EditableTask;
  defaultListId?: string;
  onDone?: () => void;
}) {
  const editing = Boolean(task);
  const action = editing ? updateTaskAction : createTaskAction;
  const uid = task?.id ?? "new";

  const [state, formAction, pending] = useActionState<TaskActionResult, FormData>(
    async (prev, formData) => {
      const result = await action(prev, formData);
      if (result.ok) onDone?.();
      return result;
    },
    {},
  );

  // A task can't be moved between lists here: the Tasks API has no move
  // operation, so it would mean copy-then-delete and a duplicate left behind if
  // the second half failed. Editing keeps the task on its own list.
  const listId = task?.listId ?? defaultListId ?? lists[0]?.id ?? "";

  return (
    <form action={formAction} className="space-y-3">
      {editing && <input type="hidden" name="taskId" value={task!.id} />}
      {editing && <input type="hidden" name="listId" value={listId} />}

      <FieldRow>
        <Label htmlFor={`task-title-${uid}`}>Title</Label>
        <Input
          id={`task-title-${uid}`}
          name="title"
          defaultValue={task?.title ?? ""}
          placeholder="Book the dentist"
          maxLength={1024}
          required
          autoComplete="off"
        />
      </FieldRow>

      <FieldRow>
        <Label htmlFor={`task-notes-${uid}`}>Notes</Label>
        <Textarea
          id={`task-notes-${uid}`}
          name="notes"
          defaultValue={task?.notes ?? ""}
          placeholder="Optional detail"
          rows={2}
        />
      </FieldRow>

      <div className="grid grid-cols-2 gap-3">
        <FieldRow>
          <Label htmlFor={`task-due-${uid}`}>Due date</Label>
          <Input
            id={`task-due-${uid}`}
            name="due"
            type="date"
            defaultValue={dueInputValue(task?.due ?? null)}
          />
        </FieldRow>

        {!editing && (
          <FieldRow>
            <Label htmlFor={`task-list-${uid}`}>List</Label>
            <Select id={`task-list-${uid}`} name="listId" defaultValue={listId}>
              {lists.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.title}
                </option>
              ))}
            </Select>
          </FieldRow>
        )}
      </div>

      {state.error && <p className="text-sm text-destructive">{state.error}</p>}

      <div className="flex gap-2 pt-1">
        <Button type="submit" disabled={pending || lists.length === 0}>
          {pending ? "Saving…" : editing ? "Save changes" : "Add task"}
        </Button>
        {onDone && (
          <Button type="button" variant="ghost" onClick={onDone} disabled={pending}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}
