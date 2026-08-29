"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { invalidate } from "@/lib/cache";
import { revokeToken } from "@/lib/google/oauth";
import { destroySession } from "@/lib/session";

export type ActionResult = { error?: string; ok?: boolean; message?: string };

/**
 * Accepts either a bare Google id or a full URL and extracts the id — pasting
 * the address bar is what people actually do.
 */
function extractId(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  const match = trimmed.match(/\/d\/([a-zA-Z0-9-_]+)/);
  return match ? match[1] : trimmed;
}

function isValidTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: tz }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

const generalInput = z.object({
  timezone: z
    .string()
    .trim()
    .min(1, "Pick a timezone.")
    .refine(isValidTimezone, "That timezone isn't recognised."),
  theme: z.enum(["system", "light", "dark"]),
  calendarIds: z.string().trim().max(500).default("primary"),
  taskListId: z.string().trim().max(200).default(""),
});

const sourcesInput = z.object({
  journalDocId: z.string().trim().max(300).default(""),
  healthSheetId: z.string().trim().max(300).default(""),
  healthSheetRange: z.string().trim().max(100).default("Sheet1!A:E"),
});

const aiInput = z.object({
  aiProvider: z.enum(["", "gemini", "openai-compatible"]),
  aiModel: z.string().trim().max(120).default(""),
  aiBaseUrl: z.string().trim().max(300).default(""),
  aiApiKey: z.string().trim().max(300).default(""),
});

function refresh() {
  revalidatePath("/settings");
  revalidatePath("/", "layout");
}

export async function saveGeneral(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await requireUser();

  const parsed = generalInput.safeParse({
    timezone: formData.get("timezone") ?? "",
    theme: formData.get("theme") ?? "system",
    calendarIds: formData.get("calendarIds") ?? "primary",
    taskListId: formData.get("taskListId") ?? "",
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid settings." };
  }

  const { timezone, theme, calendarIds, taskListId } = parsed.data;

  await db.settings.update({
    where: { userId: user.id },
    data: {
      timezone,
      theme,
      calendarIds: calendarIds || "primary",
      taskListId: taskListId || null,
    },
  });

  // Day boundaries and the selected calendars both feed cached reads.
  await Promise.all([
    invalidate(`calendar:${user.id}`),
    invalidate(`calendar-upcoming:${user.id}`),
    invalidate(`tasks:${user.id}`),
  ]);

  refresh();
  return { ok: true, message: "Saved." };
}

export async function saveSources(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await requireUser();

  const parsed = sourcesInput.safeParse({
    journalDocId: formData.get("journalDocId") ?? "",
    healthSheetId: formData.get("healthSheetId") ?? "",
    healthSheetRange: formData.get("healthSheetRange") ?? "Sheet1!A:E",
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid settings." };
  }

  const journalDocId = extractId(parsed.data.journalDocId);
  const healthSheetId = extractId(parsed.data.healthSheetId);

  await db.settings.update({
    where: { userId: user.id },
    data: {
      journalDocId: journalDocId || null,
      healthSheetId: healthSheetId || null,
      healthSheetRange: parsed.data.healthSheetRange || "Sheet1!A:E",
    },
  });

  await invalidate(`journal:${user.id}`);

  refresh();
  return { ok: true, message: "Saved." };
}

export async function saveAI(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await requireUser();

  const parsed = aiInput.safeParse({
    aiProvider: formData.get("aiProvider") ?? "",
    aiModel: formData.get("aiModel") ?? "",
    aiBaseUrl: formData.get("aiBaseUrl") ?? "",
    aiApiKey: formData.get("aiApiKey") ?? "",
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid AI settings." };
  }

  const { aiProvider, aiModel, aiBaseUrl, aiApiKey } = parsed.data;

  if (aiProvider === "openai-compatible" && !aiBaseUrl && !process.env.AI_BASE_URL) {
    return { error: "An OpenAI-compatible provider needs a base URL." };
  }

  await db.settings.update({
    where: { userId: user.id },
    data: {
      aiProvider: aiProvider || null,
      aiModel: aiModel || null,
      aiBaseUrl: aiBaseUrl || null,
      // An empty field means "leave the stored key alone" — the form never
      // renders the existing key back to the browser, so a blank submit must
      // not wipe it. Use clearAIKey() to remove it deliberately.
      ...(aiApiKey ? { aiApiKey } : {}),
    },
  });

  await invalidate(`insight:${user.id}`);

  refresh();
  return { ok: true, message: "Saved." };
}

export async function clearAIKey(): Promise<ActionResult> {
  const user = await requireUser();
  await db.settings.update({ where: { userId: user.id }, data: { aiApiKey: null } });
  refresh();
  return { ok: true, message: "Key removed." };
}

/** Signs out and asks Google to forget the grant. */
export async function disconnectGoogle(): Promise<void> {
  const user = await requireUser();

  const account = await db.account.findUnique({ where: { userId: user.id } });
  if (account) {
    // Best-effort: a failed revoke shouldn't block signing out.
    await revokeToken(account.refreshToken).catch(() => {});
    await db.account.delete({ where: { userId: user.id } });
  }

  await destroySession();
  redirect("/signin");
}
