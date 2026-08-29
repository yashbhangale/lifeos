import "server-only";
import { z } from "zod";
import { defineTool, revalidate, type Tool } from "@/lib/ai/tools/registry";
import { cacheKey, invalidate } from "@/lib/cache";
import { journalHeadingDate } from "@/lib/date";
import { appendJournalEntry, appendToJournalEntry, JournalWriteError } from "@/lib/google/docs";
import { provisionGoogleResources } from "@/lib/provision";
import type { CurrentUser } from "@/lib/auth";

/**
 * The journal doc id, creating the document on the fly if the account never got
 * one (sign-in provisioning is best-effort). Mirrors createJournalDocument in
 * the journal action so chat isn't dead just because setup half-finished.
 */
async function ensureJournalDoc(user: CurrentUser): Promise<string> {
  if (user.settings.journalDocId) return user.settings.journalDocId;
  const result = await provisionGoogleResources(user.id);
  if (result.journalDocId) return result.journalDocId;
  throw new Error(result.error ?? "Couldn't set up a journal document. Try the Journal page once.");
}

async function refresh(userId: string): Promise<void> {
  await invalidate(cacheKey.journal(userId));
  revalidate("/journal", "/");
}

const add = defineTool({
  spec: {
    name: "add_journal_entry",
    description:
      "Start a new journal entry. The heading defaults to today's date; only pass a heading for a " +
      "different day or a titled entry. To add to an entry that already exists, use append_to_journal_entry.",
    parameters: {
      type: "object",
      properties: {
        body: { type: "string", description: "The entry text." },
        heading: { type: "string", description: "Optional heading; defaults to today's date." },
      },
      required: ["body"],
    },
  },
  schema: z.object({
    body: z.string().trim().min(1, "Write something for the entry.").max(20000),
    heading: z.string().trim().max(200).optional(),
  }),
  async run(user, args) {
    const docId = await ensureJournalDoc(user);
    const heading = args.heading || journalHeadingDate(user.timezone);
    await appendJournalEntry(user.id, docId, heading, args.body);
    await refresh(user.id);
    return `Added a journal entry under “${heading}”.`;
  },
});

const append = defineTool({
  spec: {
    name: "append_to_journal_entry",
    description:
      "Append text to the end of an existing journal entry, matched by its exact heading. " +
      "Use add_journal_entry to start a new one.",
    parameters: {
      type: "object",
      properties: {
        heading: { type: "string", description: "The exact heading of the entry to add to." },
        text: { type: "string", description: "Text to append." },
      },
      required: ["heading", "text"],
    },
  },
  schema: z.object({
    heading: z.string().trim().min(1, "Which entry? Give its heading."),
    text: z.string().trim().min(1, "Write something to append.").max(20000),
  }),
  async run(user, args) {
    const docId = await ensureJournalDoc(user);
    try {
      await appendToJournalEntry(user.id, docId, args.heading, args.text);
    } catch (err) {
      // A missing heading is an expected outcome, not a crash — hand the reason
      // back so the model can offer to start a new entry instead.
      if (err instanceof JournalWriteError) return err.message;
      throw err;
    }
    await refresh(user.id);
    return `Appended to the “${args.heading}” entry.`;
  },
});

export const journalTools: Tool[] = [add, append];
