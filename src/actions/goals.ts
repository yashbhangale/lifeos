"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";

export type ActionResult = { error?: string; ok?: boolean };

const goalInput = z.object({
  title: z.string().trim().min(1, "Give the goal a title.").max(120, "Title is too long."),
  description: z.string().trim().max(2000).optional().default(""),
  // Free-form rather than an enum over GOAL_CATEGORIES (which lives in
  // `lib/goal-categories`): the picker already constrains what's submitted, and
  // a stricter schema here would reject editing a goal whose category predates
  // the current list.
  category: z.string().trim().min(1).max(40).default("personal"),
  // From <input type="date"> — empty string means "no target".
  targetDate: z.string().trim().optional().default(""),
  progress: z.coerce.number().int().min(0).max(100).default(0),
});

/**
 * Stores a date-only target at noon UTC. Midnight would slide to the previous
 * day when formatted in a timezone behind UTC.
 */
function parseTargetDate(value: string): Date | null {
  if (!value) return null;
  const d = new Date(`${value}T12:00:00.000Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

function readForm(formData: FormData) {
  return goalInput.safeParse({
    title: formData.get("title") ?? "",
    description: formData.get("description") ?? "",
    category: formData.get("category") ?? "personal",
    targetDate: formData.get("targetDate") ?? "",
    progress: formData.get("progress") ?? 0,
  });
}

function refresh() {
  revalidatePath("/goals");
  revalidatePath("/");
}

export async function createGoal(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const parsed = readForm(formData);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid goal." };
  }

  const { title, description, category, targetDate, progress } = parsed.data;

  const last = await db.goal.findFirst({
    where: { userId: user.id },
    orderBy: { sortOrder: "desc" },
    select: { sortOrder: true },
  });

  await db.goal.create({
    data: {
      userId: user.id,
      title,
      description: description || null,
      category,
      targetDate: parseTargetDate(targetDate),
      progress,
      status: progress >= 100 ? "completed" : "active",
      sortOrder: (last?.sortOrder ?? 0) + 1,
    },
  });

  refresh();
  return { ok: true };
}

export async function updateGoal(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const id = String(formData.get("id") ?? "");
  if (!id) return { error: "Missing goal id." };

  const parsed = readForm(formData);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid goal." };
  }

  const { title, description, category, targetDate, progress } = parsed.data;

  // Scoped by userId so an id from elsewhere can't touch another user's row.
  const { count } = await db.goal.updateMany({
    where: { id, userId: user.id },
    data: {
      title,
      description: description || null,
      category,
      targetDate: parseTargetDate(targetDate),
      progress,
      status: progress >= 100 ? "completed" : "active",
    },
  });

  if (count === 0) return { error: "Goal not found." };

  refresh();
  return { ok: true };
}

/** Progress slider — the one high-frequency write, so it's kept separate. */
export async function setGoalProgress(id: string, progress: number): Promise<ActionResult> {
  const user = await requireUser();
  const value = Math.min(100, Math.max(0, Math.round(progress)));

  const { count } = await db.goal.updateMany({
    where: { id, userId: user.id },
    data: { progress: value, status: value >= 100 ? "completed" : "active" },
  });

  if (count === 0) return { error: "Goal not found." };

  refresh();
  return { ok: true };
}

export async function completeGoal(id: string): Promise<ActionResult> {
  const user = await requireUser();
  await db.goal.updateMany({
    where: { id, userId: user.id },
    data: { status: "completed", progress: 100 },
  });
  refresh();
  return { ok: true };
}

export async function reopenGoal(id: string): Promise<ActionResult> {
  const user = await requireUser();
  await db.goal.updateMany({
    where: { id, userId: user.id },
    data: { status: "active", progress: 99 },
  });
  refresh();
  return { ok: true };
}

export async function deleteGoal(id: string): Promise<ActionResult> {
  const user = await requireUser();
  await db.goal.deleteMany({ where: { id, userId: user.id } });
  refresh();
  return { ok: true };
}
