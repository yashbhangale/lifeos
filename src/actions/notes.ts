"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import {
  createNote,
  ensureNotesFolder,
  parseChecklist,
  refreshNotes,
  trashNote,
  updateNote,
  type NoteInput,
} from "@/lib/google/notes";
import { GoogleAuthError } from "@/lib/google/oauth";

export type NoteActionResult = { error?: string; ok?: boolean };

/**
 * Writes go straight to Google and then drop our cache — Drive stays the source of
 * truth, so there's nothing local to keep in step.
 *
 * The functions in `lib/google/notes.ts` invalidate the cache themselves, so a
 * write that succeeds at Google can't leave a stale list behind here even if
 * something later in this action fails.
 */
async function write(run: () => Promise<void>, fallback: string): Promise<NoteActionResult> {
  try {
    await run();
  } catch (err) {
    if (err instanceof GoogleAuthError) return { error: err.message };
    return { error: err instanceof Error ? err.message : fallback };
  }

  revalidatePath("/notes");
  revalidatePath("/");
  return { ok: true };
}

const noteInput = z.object({
  kind: z.enum(["text", "list"]),
  title: z.string().trim().max(1000, "Title is too long."),
  // A text note's body, or the checklist textarea — one is empty per `kind`.
  text: z.string().max(20_000, "Note is too long.").optional().default(""),
  items: z.string().max(200_000).optional().default(""),
});

function readForm(formData: FormData) {
  return noteInput.safeParse({
    kind: formData.get("kind") ?? "text",
    title: formData.get("title") ?? "",
    text: formData.get("text") ?? "",
    items: formData.get("items") ?? "",
  });
}

function toInput(data: z.infer<typeof noteInput>): NoteInput {
  return data.kind === "list"
    ? { kind: "list", title: data.title, items: parseChecklist(data.items) }
    : { kind: "text", title: data.title, text: data.text };
}

export async function createNoteAction(
  _prev: NoteActionResult,
  formData: FormData,
): Promise<NoteActionResult> {
  const user = await requireUser();
  const parsed = readForm(formData);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid note." };
  }

  return write(
    () => createNote(user.id, toInput(parsed.data)).then(() => undefined),
    "Couldn't create the note.",
  );
}

/**
 * "Save" on an existing note.
 *
 * A true in-place update: same Drive file, same id, same Docs link. Nothing about
 * the note is lost by editing it here.
 */
export async function updateNoteAction(
  _prev: NoteActionResult,
  formData: FormData,
): Promise<NoteActionResult> {
  const user = await requireUser();
  const noteId = String(formData.get("noteId") ?? "");
  if (!noteId) return { error: "Missing note id." };

  const parsed = readForm(formData);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid note." };
  }

  return write(
    () => updateNote(user.id, noteId, toInput(parsed.data)).then(() => undefined),
    "Couldn't save the note.",
  );
}

/**
 * Moves a note to Drive's trash, where it can be recovered for 30 days. The UI
 * confirms first anyway, since it disappears from here either way.
 */
export async function deleteNoteAction(noteId: string): Promise<NoteActionResult> {
  const user = await requireUser();
  if (!noteId) return { error: "Missing note id." };

  return write(() => trashNote(user.id, noteId), "Couldn't delete the note.");
}

/**
 * Creates the Drive folder notes live in.
 *
 * Provisioning at sign-in normally does this, but it's allowed to fail quietly —
 * a refused Drive scope, say — so the Notes page offers it as a button.
 */
export async function createNotesFolderAction(): Promise<NoteActionResult> {
  const user = await requireUser();
  return write(
    () => ensureNotesFolder(user.id).then(() => undefined),
    "Couldn't create the notes folder in Drive.",
  );
}

/**
 * "Pull from Drive now."
 *
 * Notes are cached for five minutes, which is right for page loads and wrong for
 * the moment you've just edited a note in the Docs app on your phone and want to
 * see it here.
 */
export async function refreshNotesAction(): Promise<void> {
  const user = await requireUser();
  await refreshNotes(user.id);
  revalidatePath("/notes");
  revalidatePath("/");
}
