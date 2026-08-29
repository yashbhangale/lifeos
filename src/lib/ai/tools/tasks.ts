import "server-only";
import { z } from "zod";
import { defineTool, revalidate, type Tool } from "@/lib/ai/tools/registry";
import { cacheKey, invalidate } from "@/lib/cache";
import { isValidISODate } from "@/lib/date";
import {
  completeTask,
  createTask,
  deleteTask,
  incompleteTasks,
  completedTasks,
  taskLists,
  uncompleteTask,
  type Task,
  type TaskInput,
} from "@/lib/google/tasks";
import type { CurrentUser } from "@/lib/auth";

const isoDateField = z.string().trim().refine(isValidISODate, "Use a real date as YYYY-MM-DD.");

async function refresh(userId: string): Promise<void> {
  await invalidate(cacheKey.tasks(userId));
  revalidate("/tasks", "/");
}

/**
 * Which list a new task lands in when the model doesn't name one: the user's
 * configured default, else their first list. Tasks always belongs to a list, so
 * we can't leave this unset.
 */
async function resolveListId(user: CurrentUser, listId?: string): Promise<string> {
  if (listId) return listId;
  if (user.settings.taskListId) return user.settings.taskListId;
  const lists = await taskLists(user.id);
  if (lists.length === 0) {
    throw new Error("You don't have any task lists in Google Tasks yet.");
  }
  return lists[0].id;
}

function line(task: Task): string {
  const due = task.due ? ` (due ${task.due.slice(0, 10)})` : "";
  const box = task.completed ? "[x]" : "[ ]";
  const list = task.listTitle ? ` · list=${task.listTitle}` : "";
  return `- ${box} ${task.title}${due}  ·  id=${task.id} listId=${task.listId}${list}`;
}

const list = defineTool({
  spec: {
    name: "list_tasks",
    description:
      "List the user's tasks across all lists. Returns each task's id and listId, needed to " +
      "complete, reopen, or delete it.",
    parameters: {
      type: "object",
      properties: {
        includeCompleted: {
          type: "boolean",
          description: "Also include recently completed tasks. Default false.",
        },
      },
    },
  },
  schema: z.object({ includeCompleted: z.boolean().optional() }),
  async run(user, args) {
    const open = await incompleteTasks(user.id, null);
    const done = args.includeCompleted ? await completedTasks(user.id, null) : [];
    const all = [...open, ...done];
    if (all.length === 0) return "No tasks found.";
    return all.map(line).join("\n");
  },
});

const create = defineTool({
  spec: {
    name: "create_task",
    description: "Add a task. Due date, if any, is YYYY-MM-DD; compute it from NOW in the DATA section.",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string", description: "What needs doing." },
        notes: { type: "string", description: "Optional detail." },
        due: { type: "string", description: "Optional due date YYYY-MM-DD." },
        listId: { type: "string", description: "Optional list id; defaults to the user's default list." },
      },
      required: ["title"],
    },
  },
  schema: z.object({
    title: z.string().trim().min(1, "The task needs a title.").max(1024),
    notes: z.string().trim().max(8000).optional(),
    due: isoDateField.optional(),
    listId: z.string().trim().min(1).optional(),
  }),
  async run(user, args) {
    const listId = await resolveListId(user, args.listId);
    const input: TaskInput = {
      title: args.title,
      notes: args.notes ?? "",
      due: args.due ?? "",
    };
    await createTask(user.id, listId, input);
    await refresh(user.id);
    return args.due ? `Added task “${args.title}” (due ${args.due}).` : `Added task “${args.title}”.`;
  },
});

const complete = defineTool({
  spec: {
    name: "complete_task",
    description: "Mark a task done. Get its id and listId from list_tasks first.",
    parameters: {
      type: "object",
      properties: {
        taskId: { type: "string" },
        listId: { type: "string" },
      },
      required: ["taskId", "listId"],
    },
  },
  schema: z.object({
    taskId: z.string().trim().min(1),
    listId: z.string().trim().min(1),
  }),
  async run(user, args) {
    await completeTask(user.id, args.listId, args.taskId);
    await refresh(user.id);
    return "Marked the task done.";
  },
});

const reopen = defineTool({
  spec: {
    name: "reopen_task",
    description: "Re-open a completed task. Get its id and listId from list_tasks (with includeCompleted).",
    parameters: {
      type: "object",
      properties: {
        taskId: { type: "string" },
        listId: { type: "string" },
      },
      required: ["taskId", "listId"],
    },
  },
  schema: z.object({
    taskId: z.string().trim().min(1),
    listId: z.string().trim().min(1),
  }),
  async run(user, args) {
    await uncompleteTask(user.id, args.listId, args.taskId);
    await refresh(user.id);
    return "Re-opened the task.";
  },
});

const remove = defineTool({
  destructive: true,
  spec: {
    name: "delete_task",
    description:
      "Delete a task permanently. Only call after the user has explicitly confirmed. " +
      "Get its id and listId from list_tasks first.",
    parameters: {
      type: "object",
      properties: {
        taskId: { type: "string" },
        listId: { type: "string" },
      },
      required: ["taskId", "listId"],
    },
  },
  schema: z.object({
    taskId: z.string().trim().min(1),
    listId: z.string().trim().min(1),
  }),
  async run(user, args) {
    await deleteTask(user.id, args.listId, args.taskId);
    await refresh(user.id);
    return "Deleted the task.";
  },
});

export const taskTools: Tool[] = [list, create, complete, reopen, remove];
