import "server-only";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { readSession } from "@/lib/session";
import { env } from "@/lib/env";
import { safeTimezone } from "@/lib/date";

export type CurrentUser = {
  id: string;
  email: string;
  name: string | null;
  firstName: string;
  image: string | null;
  timezone: string;
  settings: {
    theme: string;
    journalDocId: string | null;
    healthSheetId: string | null;
    healthSheetRange: string;
    calendarIds: string;
    taskListId: string | null;
    aiProvider: string | null;
    aiModel: string | null;
    aiBaseUrl: string | null;
    aiApiKey: string | null;
  };
};

/** The signed-in user, or null. Never throws. */
export async function currentUser(): Promise<CurrentUser | null> {
  const session = await readSession();
  if (!session) return null;

  const user = await db.user.findUnique({
    where: { id: session.userId },
    include: { settings: true },
  });
  if (!user) return null;

  const settings = user.settings ?? (await ensureSettings(user.id));

  return {
    id: user.id,
    email: user.email,
    name: user.name,
    firstName: user.name?.trim().split(/\s+/)[0] ?? user.email.split("@")[0],
    image: user.image,
    timezone: safeTimezone(settings.timezone),
    settings: {
      theme: settings.theme,
      journalDocId: settings.journalDocId,
      healthSheetId: settings.healthSheetId,
      healthSheetRange: settings.healthSheetRange,
      calendarIds: settings.calendarIds,
      taskListId: settings.taskListId,
      aiProvider: settings.aiProvider,
      aiModel: settings.aiModel,
      aiBaseUrl: settings.aiBaseUrl,
      aiApiKey: settings.aiApiKey,
    },
  };
}

/** Same, but redirects to /signin instead of returning null. */
export async function requireUser(): Promise<CurrentUser> {
  const user = await currentUser();
  if (!user) redirect("/signin");
  return user;
}

/** Creates the Settings row, seeding it from environment defaults. */
export async function ensureSettings(userId: string) {
  const e = env();
  return db.settings.upsert({
    where: { userId },
    create: {
      userId,
      timezone: e.DEFAULT_TIMEZONE,
      journalDocId: e.GOOGLE_JOURNAL_DOCUMENT_ID || null,
      healthSheetId: e.GOOGLE_HEALTH_SHEET_ID || null,
      healthSheetRange: e.GOOGLE_HEALTH_SHEET_RANGE,
    },
    update: {},
  });
}

/** True when the address is allowed to sign in (single-user guard). */
export function isAllowedEmail(email: string): boolean {
  const allowed = env().ALLOWED_EMAIL.trim().toLowerCase();
  if (!allowed) return true;
  return email.trim().toLowerCase() === allowed;
}
