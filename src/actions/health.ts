"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { importHealthSheet } from "@/lib/health";
import { healthConnection, markHealthSynced, syncGoogleHealth } from "@/lib/google/fit";
import { canonicalMetric, METRIC_UNITS, labelFor } from "@/lib/metrics";
import { isoDate, noonOnDate } from "@/lib/date";
import { GoogleAuthError } from "@/lib/google/oauth";

export type ImportResult = { imported?: number; error?: string };
export type LogResult = { ok?: boolean; message?: string; error?: string };
export type SyncResult = { message?: string; error?: string };

/**
 * Pull-on-demand import: Apps Script writes to the Sheet on its own schedule,
 * and we read the Sheet when the user asks. No cron, no webhook — that's the
 * whole trigger design for the MVP.
 */
export async function importHealthAction(): Promise<ImportResult> {
  const user = await requireUser();
  const { healthSheetId, healthSheetRange } = user.settings;

  if (!healthSheetId) {
    return { error: "No health sheet configured — add one in Settings." };
  }

  try {
    const imported = await importHealthSheet(
      user.id,
      healthSheetId,
      healthSheetRange || "Sheet1!A:E",
    );
    revalidatePath("/health");
    revalidatePath("/");
    return { imported };
  } catch (err) {
    if (err instanceof GoogleAuthError) {
      return { error: "Google access expired — reconnect from Settings." };
    }
    return { error: err instanceof Error ? err.message : "Couldn't read the sheet." };
  }
}

/** Manual entries are their own source, so a sheet import never overwrites them. */
const MANUAL_SOURCE = "manual";

/**
 * Pull whatever Google itself is holding — Fit and the Health API — into SQLite.
 *
 * Both are reported on, separately and honestly. If an API returns nothing, the
 * result says which one and why, because "no data" and "no permission" and "that
 * API isn't enabled" all look identical from an empty chart.
 */
export async function syncHealthAction(): Promise<SyncResult> {
  const user = await requireUser();

  const granted = await healthConnection(user.id);
  if (!granted.fit && !granted.healthApi) {
    return { error: "Not connected yet — press “Connect health data” first." };
  }

  const reports = await syncGoogleHealth(user.id, user.timezone);

  // Resets the background-sync timer too, so the page's "synced" line updates and
  // the next render doesn't immediately re-fetch what we just pulled.
  await markHealthSynced(
    user.id,
    reports.reduce((n, r) => n + r.written, 0),
  );

  revalidatePath("/health");
  revalidatePath("/");

  const errors = reports.filter((r) => r.error).map((r) => r.error!);
  const wrote = reports.filter((r) => r.written > 0);

  if (wrote.length > 0) {
    const parts = wrote.map(
      (r) => `${r.label}: ${r.written} reading${r.written === 1 ? "" : "s"} (${r.metrics.join(", ")})`,
    );
    // Errors still surface — one API working doesn't mean the other's silence is
    // uninteresting.
    return { message: parts.join(" · "), error: errors[0] };
  }

  if (errors.length > 0) return { error: errors.join(" ") };

  const asked = reports.map((r) => r.label).join(" and ");
  return {
    error: `${asked} answered, but had no readings for the last 30 days. Nothing is recording to your Google account.`,
  };
}

/**
 * A reading is one plain non-negative number. Validating the *string* rather
 * than coercing keeps the error messages honest (and sidesteps the differences
 * in how Zod versions treat `NaN` from `z.coerce.number()`). The ceiling catches
 * a pasted timestamp or a mis-typed extra digit — no metric here reaches a
 * million.
 */
const readingSchema = z
  .string()
  .trim()
  .regex(/^\d+(\.\d+)?$/, "enter a plain number.")
  .transform(Number)
  .refine((n) => n <= 1_000_000, "that number looks wrong.");

/**
 * Log one or more of today's metrics by hand.
 *
 * A fallback, not the main path — Fit and the Health API fill the dashboard on
 * their own. It's kept because those APIs only know what a device told them: a
 * weigh-in on a dumb scale, a swim, or a night your phone was charging in another
 * room has no other way in. `manual` is its own source, so nothing a sync writes
 * can overwrite a number you typed.
 *
 * Every blank field is skipped, so submitting only `steps` logs only steps.
 */
export async function logHealthAction(
  _prev: LogResult,
  formData: FormData,
): Promise<LogResult> {
  const user = await requireUser();
  const tz = user.timezone;
  const today = isoDate(tz);

  const date = String(formData.get("date") ?? "").trim() || today;
  const recordedAt = noonOnDate(tz, date);

  if (!recordedAt) return { error: "That date isn't valid." };
  // A reading for tomorrow is always a typo, and it would sit at the head of
  // every chart until the day caught up.
  if (date > today) return { error: "That date is in the future." };

  const entries: { metric: string; value: number }[] = [];

  for (const [key, raw] of formData.entries()) {
    if (key === "date" || typeof raw !== "string" || !raw.trim()) continue;

    const metric = canonicalMetric(key);
    if (!metric) continue; // an unknown field name is not worth an error

    const parsed = readingSchema.safeParse(raw.trim());
    if (!parsed.success) {
      return { error: `${labelFor(metric)}: ${parsed.error.issues[0]?.message ?? "invalid."}` };
    }
    entries.push({ metric, value: parsed.data });
  }

  if (entries.length === 0) return { error: "Fill in at least one metric." };

  // Upserting on the (day, metric) key means re-logging a day corrects it
  // instead of adding a second reading the charts would average together.
  for (const e of entries) {
    const unit = METRIC_UNITS[e.metric] ?? "";
    await db.healthMetric.upsert({
      where: {
        userId_metric_recordedAt_source: {
          userId: user.id,
          metric: e.metric,
          recordedAt,
          source: MANUAL_SOURCE,
        },
      },
      create: {
        userId: user.id,
        metric: e.metric,
        value: e.value,
        unit,
        recordedAt,
        source: MANUAL_SOURCE,
      },
      update: { value: e.value, unit },
    });
  }

  revalidatePath("/health");
  revalidatePath("/");

  const when = date === today ? "today" : date;
  return {
    ok: true,
    message: `Saved ${entries.length} reading${entries.length === 1 ? "" : "s"} for ${when}.`,
  };
}
