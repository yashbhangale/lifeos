"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import {
  completeTask,
  createTask,
  deleteTask,
  uncompleteTask,
  updateTask,
  type TaskInput,
} from "@/lib/google/tasks";
import { cacheKey, invalidate } from "@/lib/cache";
import { GoogleAuthError } from "@/lib/google/oauth";
import { isValidISODate } from "@/lib/date";

export type TaskActionResult = { error?: string; ok?: boolean };

const taskInput = z.object({
  listId: z.string().trim().min(1, "Pick a list for this task."),
  title: z.string().trim().min(1, "Give the task a title.").max(1024, "Title is too long."),
  notes: z.string().trim().max(8000, "Notes are too long.").optional().default(""),
  // From <input type="date"> — empty means "no due date".
  due: z
    .string()
    .trim()
    .optional()
    .default("")
    .refine((v) => v === "" || isValidISODate(v), "That due date isn't a real date."),
});

function readForm(formData: FormData) {
  return taskInput.safeParse({
    listId: formData.get("listId") ?? "",
    title: formData.get("title") ?? "",
    notes: formData.get("notes") ?? "",
    due: formData.get("due") ?? "",
  });
}

function refresh() {
  revalidatePath("/tasks");
  revalidatePath("/");
}

/**
 * Every write here goes straight to Google and then drops our cache — Google
 * stays the source of truth, so there's nothing local to keep in step.
 */
async function write(
  run: () => Promise<void>,
  userId: string,
  fallback: string,
): Promise<TaskActionResult> {
  try {
    await run();
  } catch (err) {
    if (err instanceof GoogleAuthError) return { error: err.message };
    return { error: err instanceof Error ? err.message : fallback };
  }

  await invalidate(cacheKey.tasks(userId));
  refresh();
  return { ok: true };
}

export async function createTaskAction(
  _prev: TaskActionResult,
  formData: FormData,
): Promise<TaskActionResult> {
  const user = await requireUser();
  const parsed = readForm(formData);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid task." };
  }

  const { listId, ...input } = parsed.data;
  return write(
    () => createTask(user.id, listId, input as TaskInput),
    user.id,
    "Couldn't create the task.",
  );
}

export async function updateTaskAction(
  _prev: TaskActionResult,
  formData: FormData,
): Promise<TaskActionResult> {
  const user = await requireUser();
  const taskId = String(formData.get("taskId") ?? "");
  if (!taskId) return { error: "Missing task id." };

  const parsed = readForm(formData);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid task." };
  }

  const { listId, ...input } = parsed.data;
  return write(
    () => updateTask(user.id, listId, taskId, input as TaskInput),
    user.id,
    "Couldn't save the task.",
  );
}

export async function deleteTaskAction(
  listId: string,
  taskId: string,
): Promise<TaskActionResult> {
  const user = await requireUser();
  return write(
    () => deleteTask(user.id, listId, taskId),
    user.id,
    "Couldn't delete the task.",
  );
}

/**
 * Completes a task in Google Tasks. Google stays the source of truth — we only
 * drop our cache so the next read reflects the change.
 */
export async function markTaskComplete(
  listId: string,
  taskId: string,
): Promise<TaskActionResult> {
  const user = await requireUser();
  return write(
    () => completeTask(user.id, listId, taskId),
    user.id,
    "Couldn't complete the task.",
  );
}

export async function markTaskIncomplete(
  listId: string,
  taskId: string,
): Promise<TaskActionResult> {
  const user = await requireUser();
  return write(
    () => uncompleteTask(user.id, listId, taskId),
    user.id,
    "Couldn't reopen the task.",
  );
}

/** "Refresh" button — clears every cached Google response for this user. */
export async function refreshAll(): Promise<void> {
  const user = await requireUser();
  await Promise.all([
    invalidate(cacheKey.tasks(user.id)),
    invalidate(cacheKey.taskLists(user.id)),
    invalidate(`calendar:${user.id}`),
    invalidate(`calendar-upcoming:${user.id}`),
    invalidate(cacheKey.calendars(user.id)),
    invalidate(cacheKey.journal(user.id)),
    invalidate(cacheKey.notes(user.id)),
    invalidate(`health:${user.id}`),
    invalidate(`insight:${user.id}`),
  ]);
  revalidatePath("/");
}
