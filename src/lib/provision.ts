import "server-only";
import { db } from "@/lib/db";
import { googleFetch } from "@/lib/google/client";
import { createNotesFolder } from "@/lib/google/notes";

/**
 * First-sign-in setup, so the app has nothing left to configure.
 *
 * Personal OS needs two Google resources it can't discover on its own: a document
 * to keep the journal in, and a Drive folder to keep notes in. Calendar defaults to
 * `primary`, Tasks defaults to every list, and health comes from the Fit and Health
 * APIs, so those two are the whole list.
 *
 * Everything here is best-effort and idempotent. It runs inside the OAuth
 * callback, where a thrown error would look like a failed sign-in, so nothing in
 * this file is allowed to escape.
 */

const JOURNAL_TITLE = "Personal OS — Journal";

/**
 * The Docs API creates a document in the account's Drive root with only the
 * `documents` scope — no Drive scope needed, which is why the journal doc doesn't
 * depend on the one the notes folder uses.
 */
async function createJournalDoc(userId: string): Promise<string> {
  const doc = await googleFetch<{ documentId?: string }>(
    userId,
    "https://docs.googleapis.com/v1/documents",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: JOURNAL_TITLE }),
    },
  );

  if (!doc.documentId) throw new Error("Docs API returned no documentId.");
  return doc.documentId;
}

export type Provisioned = { journalDocId?: string; notesFolderId?: string; error?: string };

/**
 * Fills in anything Settings is still missing. Safe to call on every sign-in: each
 * resource is only created when there's no id stored, so re-consenting or signing
 * in from a second browser doesn't litter your Drive.
 *
 * The two are attempted independently — an existing user who has a journal doc but
 * no notes folder still gets the folder, and a Drive scope that was refused can't
 * cost them the journal.
 */
export async function provisionGoogleResources(userId: string): Promise<Provisioned> {
  const settings = await db.settings.findUnique({
    where: { userId },
    select: { journalDocId: true, notesFolderId: true },
  });

  const done: Provisioned = {};

  // Both failure paths land in the same `error`, so keep the first one — it's the
  // one whose cause is most likely to explain the second.
  const record = (err: unknown, label: string, fallback: string) => {
    // Sign-in still succeeds; the Journal and Notes pages each offer a "create it
    // now" button instead. Failing loudly here would lock someone out of the whole
    // app over one optional resource.
    if (process.env.NODE_ENV === "development") {
      console.error(`[provision ${label}]`, err);
    }
    done.error ??= err instanceof Error ? err.message : fallback;
  };

  if (!settings?.journalDocId) {
    try {
      const journalDocId = await createJournalDoc(userId);
      await db.settings.update({ where: { userId }, data: { journalDocId } });
      done.journalDocId = journalDocId;
    } catch (err) {
      record(err, "journal doc", "Couldn't create the journal doc.");
    }
  }

  if (!settings?.notesFolderId) {
    try {
      const notesFolderId = await createNotesFolder(userId);
      await db.settings.update({ where: { userId }, data: { notesFolderId } });
      done.notesFolderId = notesFolderId;
    } catch (err) {
      record(err, "notes folder", "Couldn't create the notes folder.");
    }
  }

  return done;
}
