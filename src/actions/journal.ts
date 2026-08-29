"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { appendJournalEntry, appendToJournalEntry } from "@/lib/google/docs";
import { provisionGoogleResources } from "@/lib/provision";
import { cacheKey, invalidate } from "@/lib/cache";
import { GoogleAuthError } from "@/lib/google/oauth";
import { journalHeadingDate } from "@/lib/date";

export type JournalActionResult = { error?: string; ok?: boolean };

/**
 * Creates the journal document on demand.
 *
 * Sign-in normally does this, but that call is best-effort — if the Docs API was
 * briefly unavailable, or the account signed in before this app created documents
 * automatically, this is the retry. Idempotent: it does nothing when a document
 * id is already stored.
 */
export async function createJournalDocument(): Promise<JournalActionResult> {
  const user = await requireUser();
  if (user.settings.journalDocId) return { ok: true };

  const result = await provisionGoogleResources(user.id);
  if (result.error) return { error: result.error };
  if (!result.journalDocId) return { error: "Google didn't return a document id." };

  revalidatePath("/journal");
  revalidatePath("/settings");
  return { ok: true };
}

const entryInput = z.object({
  heading: z.string().trim().max(200, "That heading is too long.").optional().default(""),
  body: z.string().trim().min(1, "Write something first.").max(20000, "That's too long for one write."),
});

async function refresh(userId: string) {
  await invalidate(cacheKey.journal(userId));
  revalidatePath("/journal");
  revalidatePath("/");
}

async function write(
  run: () => Promise<void>,
  userId: string,
  fallback: string,
): Promise<JournalActionResult> {
  try {
    await run();
  } catch (err) {
    if (err instanceof GoogleAuthError) return { error: err.message };
    return { error: err instanceof Error ? err.message : fallback };
  }

  await refresh(userId);
  return { ok: true };
}

/**
 * Starts a new entry. The heading defaults to today's date in the shape
 * `parseHeadingDate` already reads back, so entries the app writes stay
 * parseable by the app.
 */
export async function addJournalEntry(
  _prev: JournalActionResult,
  formData: FormData,
): Promise<JournalActionResult> {
  const user = await requireUser();
  const docId = user.settings.journalDocId;
  if (!docId) {
    return { error: "Set a journal document ID in Settings first." };
  }

  const parsed = entryInput.safeParse({
    heading: formData.get("heading") ?? "",
    body: formData.get("body") ?? "",
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid entry." };
  }

  const heading = parsed.data.heading || journalHeadingDate(user.timezone);

  return write(
    () => appendJournalEntry(user.id, docId, heading, parsed.data.body),
    user.id,
    "Couldn't add the entry.",
  );
}

/**
 * Adds text to the end of an existing entry, which is how this app does "edit":
 * it only ever inserts, so nothing already in the document can be rewritten or
 * lost. Rewriting and deleting happen in Google Docs itself.
 */
export async function appendToEntry(
  _prev: JournalActionResult,
  formData: FormData,
): Promise<JournalActionResult> {
  const user = await requireUser();
  const docId = user.settings.journalDocId;
  if (!docId) {
    return { error: "Set a journal document ID in Settings first." };
  }

  const heading = String(formData.get("heading") ?? "").trim();
  if (!heading) return { error: "Missing the entry to append to." };

  const parsed = entryInput.safeParse({ heading, body: formData.get("body") ?? "" });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid entry." };
  }

  return write(
    () => appendToJournalEntry(user.id, docId, heading, parsed.data.body),
    user.id,
    "Couldn't append to the entry.",
  );
}
