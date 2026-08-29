import "server-only";
import { z } from "zod";
import { defineTool, revalidate, type Tool } from "@/lib/ai/tools/registry";
import { db } from "@/lib/db";
import { isValidISODate } from "@/lib/date";
import { activeGoals, completedGoals, type GoalRecord } from "@/lib/goals";

const isoDateField = z.string().trim().refine(isValidISODate, "Use a real date as YYYY-MM-DD.");
const progressField = z.coerce.number().int().min(0).max(100);

/**
 * Date-only target stored at noon UTC — mirrors parseTargetDate in the goals
 * action. Midnight would slide to the previous day west of UTC.
 */
function parseTargetDate(value: string): Date | null {
  if (!value) return null;
  const d = new Date(`${value}T12:00:00.000Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

function statusFor(progress: number): string {
  return progress >= 100 ? "completed" : "active";
}

function line(goal: GoalRecord): string {
  const target = goal.targetDate ? ` · by ${goal.targetDate.toISOString().slice(0, 10)}` : "";
  return `- ${goal.title} — ${goal.progress}% · ${goal.status} · ${goal.category}${target}  ·  id=${goal.id}`;
}

const list = defineTool({
  spec: {
    name: "list_goals",
    description: "List the user's goals (active and completed). Returns each goal's id for updates.",
    parameters: { type: "object", properties: {} },
  },
  schema: z.object({}),
  async run(user) {
    const [active, done] = await Promise.all([activeGoals(user.id), completedGoals(user.id)]);
    const all = [...active, ...done];
    if (all.length === 0) return "No goals yet.";
    return all.map(line).join("\n");
  },
});

const create = defineTool({
  spec: {
    name: "create_goal",
    description: "Create a goal. Target date, if any, is YYYY-MM-DD. Progress is 0–100.",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string" },
        description: { type: "string" },
        category: { type: "string", description: "e.g. personal, health, career. Default ‘personal’." },
        targetDate: { type: "string", description: "Optional target date YYYY-MM-DD." },
        progress: { type: "number", description: "Percent complete 0–100. Default 0." },
      },
      required: ["title"],
    },
  },
  schema: z.object({
    title: z.string().trim().min(1, "Give the goal a title.").max(120),
    description: z.string().trim().max(2000).optional(),
    category: z.string().trim().min(1).max(40).optional(),
    targetDate: isoDateField.optional(),
    progress: progressField.optional(),
  }),
  async run(user, args) {
    const progress = args.progress ?? 0;

    const last = await db.goal.findFirst({
      where: { userId: user.id },
      orderBy: { sortOrder: "desc" },
      select: { sortOrder: true },
    });

    await db.goal.create({
      data: {
        userId: user.id,
        title: args.title,
        description: args.description || null,
        category: args.category || "personal",
        targetDate: parseTargetDate(args.targetDate ?? ""),
        progress,
        status: statusFor(progress),
        sortOrder: (last?.sortOrder ?? 0) + 1,
      },
    });

    revalidate("/goals", "/");
    return `Added goal “${args.title}” (${progress}%).`;
  },
});

const update = defineTool({
  spec: {
    name: "update_goal",
    description:
      "Update a goal's fields. Get its id from list_goals first. Only pass what changes. " +
      "Setting progress to 100 completes it.",
    parameters: {
      type: "object",
      properties: {
        goalId: { type: "string" },
        title: { type: "string" },
        description: { type: "string" },
        category: { type: "string" },
        targetDate: { type: "string", description: "New target date YYYY-MM-DD, or empty string to clear." },
        progress: { type: "number", description: "Percent complete 0–100." },
      },
      required: ["goalId"],
    },
  },
  schema: z
    .object({
      goalId: z.string().trim().min(1),
      title: z.string().trim().min(1).max(120).optional(),
      description: z.string().trim().max(2000).optional(),
      category: z.string().trim().min(1).max(40).optional(),
      // Allow "" to clear the target date; any other value must be a real date.
      targetDate: z.union([z.literal(""), isoDateField]).optional(),
      progress: progressField.optional(),
    })
    .refine(
      (v) =>
        v.title !== undefined ||
        v.description !== undefined ||
        v.category !== undefined ||
        v.targetDate !== undefined ||
        v.progress !== undefined,
      "Nothing to update.",
    ),
  async run(user, args) {
    const data: Record<string, unknown> = {};
    if (args.title !== undefined) data.title = args.title;
    if (args.description !== undefined) data.description = args.description || null;
    if (args.category !== undefined) data.category = args.category;
    if (args.targetDate !== undefined) data.targetDate = parseTargetDate(args.targetDate);
    if (args.progress !== undefined) {
      data.progress = args.progress;
      data.status = statusFor(args.progress);
    }

    const { count } = await db.goal.updateMany({ where: { id: args.goalId, userId: user.id }, data });
    if (count === 0) return `Couldn't find a goal with id ${args.goalId}. List goals to check the id.`;

    revalidate("/goals", "/");
    return "Updated the goal.";
  },
});

const setProgress = defineTool({
  spec: {
    name: "set_goal_progress",
    description: "Set a goal's progress (0–100). Get its id from list_goals first. 100 completes it.",
    parameters: {
      type: "object",
      properties: {
        goalId: { type: "string" },
        progress: { type: "number", description: "Percent complete 0–100." },
      },
      required: ["goalId", "progress"],
    },
  },
  schema: z.object({ goalId: z.string().trim().min(1), progress: progressField }),
  async run(user, args) {
    const { count } = await db.goal.updateMany({
      where: { id: args.goalId, userId: user.id },
      data: { progress: args.progress, status: statusFor(args.progress) },
    });
    if (count === 0) return `Couldn't find a goal with id ${args.goalId}. List goals to check the id.`;

    revalidate("/goals", "/");
    return `Set progress to ${args.progress}%.`;
  },
});

const complete = defineTool({
  spec: {
    name: "complete_goal",
    description: "Mark a goal complete (100%). Get its id from list_goals first.",
    parameters: {
      type: "object",
      properties: { goalId: { type: "string" } },
      required: ["goalId"],
    },
  },
  schema: z.object({ goalId: z.string().trim().min(1) }),
  async run(user, args) {
    const { count } = await db.goal.updateMany({
      where: { id: args.goalId, userId: user.id },
      data: { status: "completed", progress: 100 },
    });
    if (count === 0) return `Couldn't find a goal with id ${args.goalId}. List goals to check the id.`;

    revalidate("/goals", "/");
    return "Marked the goal complete.";
  },
});

const remove = defineTool({
  destructive: true,
  spec: {
    name: "delete_goal",
    description: "Delete a goal permanently. Only call after the user has explicitly confirmed. Get its id from list_goals first.",
    parameters: {
      type: "object",
      properties: { goalId: { type: "string" } },
      required: ["goalId"],
    },
  },
  schema: z.object({ goalId: z.string().trim().min(1) }),
  async run(user, args) {
    const { count } = await db.goal.deleteMany({ where: { id: args.goalId, userId: user.id } });
    if (count === 0) return `Couldn't find a goal with id ${args.goalId}.`;

    revalidate("/goals", "/");
    return "Deleted the goal.";
  },
});

export const goalTools: Tool[] = [list, create, update, setProgress, complete, remove];
