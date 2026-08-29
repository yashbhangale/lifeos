import "server-only";
import { z } from "zod";
import { defineTool, revalidate, type Tool } from "@/lib/ai/tools/registry";
import {
  createNote,
  driveNotes,
  searchNotes,
  trashNote,
  updateNote,
  type Note,
  type NoteInput,
} from "@/lib/google/notes";

/**
 * Loads the user's notes, turning the "not connected"/"no folder" states
 * driveNotes returns into an error the model can relay instead of an empty list
 * that looks like "you have no notes".
 */
async function loadNotes(userId: string): Promise<Note[]> {
  const result = await driveNotes(userId);
  if (result.needsConsent) {
    throw new Error("Notes needs Google Drive access. Ask the user to reconnect Google in Settings.");
  }
  if (result.needsFolder) {
    throw new Error("The notes folder isn't set up yet. Ask the user to open the Notes page once.");
  }
  if (result.error) throw new Error(result.error);
  return result.notes;
}

function line(note: Note): string {
  const body = note.items.length
    ? note.items.map((i) => `${i.checked ? "[x]" : "[ ]"} ${i.text}`).join("; ")
    : note.text.replace(/\s+/g, " ");
  const snippet = body.length > 160 ? `${body.slice(0, 160)}…` : body;
  return `- ${note.title || "(untitled)"}${snippet ? `: ${snippet}` : ""}  ·  id=${note.id}`;
}

const list = defineTool({
  spec: {
    name: "list_notes",
    description: "List the user's notes. Returns each note's id, needed to update or delete it.",
    parameters: { type: "object", properties: {} },
  },
  schema: z.object({}),
  async run(user) {
    const notes = await loadNotes(user.id);
    if (notes.length === 0) return "No notes yet.";
    return notes.slice(0, 40).map(line).join("\n");
  },
});

const search = defineTool({
  spec: {
    name: "search_notes",
    description: "Search notes by text across title, body, and checklist items. Returns matching notes with ids.",
    parameters: {
      type: "object",
      properties: { query: { type: "string", description: "Text to search for." } },
      required: ["query"],
    },
  },
  schema: z.object({ query: z.string().trim().min(1, "Give something to search for.") }),
  async run(user, args) {
    const notes = await loadNotes(user.id);
    const hits = searchNotes(notes, args.query);
    if (hits.length === 0) return `No notes match “${args.query}”.`;
    return hits.slice(0, 40).map(line).join("\n");
  },
});

const create = defineTool({
  spec: {
    name: "create_note",
    description:
      "Create a note. Use kind ‘text’ for prose (fill ‘text’) or ‘list’ for a checklist (fill ‘items’).",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string", description: "Note title." },
        kind: { type: "string", enum: ["text", "list"], description: "‘text’ or ‘list’. Default ‘text’." },
        text: { type: "string", description: "Body text, for a ‘text’ note." },
        items: {
          type: "array",
          items: { type: "string" },
          description: "Checklist lines, for a ‘list’ note.",
        },
      },
      required: ["title"],
    },
  },
  schema: z.object({
    title: z.string().trim().max(1000),
    kind: z.enum(["text", "list"]).optional(),
    text: z.string().max(20000).optional(),
    items: z.array(z.string().trim().min(1)).max(999).optional(),
  }),
  async run(user, args) {
    const kind = args.kind ?? (args.items?.length ? "list" : "text");
    const input: NoteInput =
      kind === "list"
        ? {
            kind: "list",
            title: args.title,
            items: (args.items ?? []).map((text) => ({ text, checked: false, nested: false })),
          }
        : { kind: "text", title: args.title, text: args.text ?? "" };

    const note = await createNote(user.id, input);
    revalidate("/notes", "/");
    return `Created note “${note.title || "(untitled)"}”.`;
  },
});

const update = defineTool({
  spec: {
    name: "update_note",
    description:
      "Update a note's title and/or content. Get its id from list_notes/search_notes first. " +
      "Pass ‘text’ to replace prose, or ‘items’ to replace a checklist.",
    parameters: {
      type: "object",
      properties: {
        noteId: { type: "string" },
        title: { type: "string", description: "New title." },
        text: { type: "string", description: "New body text (makes it a prose note)." },
        items: {
          type: "array",
          items: { type: "string" },
          description: "New checklist lines (makes it a checklist).",
        },
      },
      required: ["noteId"],
    },
  },
  schema: z
    .object({
      noteId: z.string().trim().min(1),
      title: z.string().trim().max(1000).optional(),
      text: z.string().max(20000).optional(),
      items: z.array(z.string().trim().min(1)).max(999).optional(),
    })
    .refine(
      (v) => v.title !== undefined || v.text !== undefined || v.items !== undefined,
      "Nothing to update — pass a title, text, or items.",
    ),
  async run(user, args) {
    const notes = await loadNotes(user.id);
    const current = notes.find((n) => n.id === args.noteId);
    if (!current) {
      return `Couldn't find a note with id ${args.noteId}. Ask the user which note, or list notes again.`;
    }

    const title = args.title ?? current.title;
    let input: NoteInput;

    if (args.items !== undefined) {
      input = {
        kind: "list",
        title,
        items: args.items.map((text) => ({ text, checked: false, nested: false })),
      };
    } else if (args.text !== undefined) {
      input = { kind: "text", title, text: args.text };
    } else if (current.items.length > 0) {
      // Title-only change on an existing checklist — keep its lines.
      input = { kind: "list", title, items: current.items };
    } else {
      input = { kind: "text", title, text: current.text };
    }

    const note = await updateNote(user.id, args.noteId, input);
    revalidate("/notes", "/");
    return `Updated note “${note.title || "(untitled)"}”.`;
  },
});

const remove = defineTool({
  destructive: true,
  spec: {
    name: "delete_note",
    description:
      "Move a note to Drive trash (recoverable ~30 days). Only call after the user has explicitly " +
      "confirmed. Get its id from list_notes/search_notes first.",
    parameters: {
      type: "object",
      properties: { noteId: { type: "string" } },
      required: ["noteId"],
    },
  },
  schema: z.object({ noteId: z.string().trim().min(1) }),
  async run(user, args) {
    const notes = await loadNotes(user.id);
    const current = notes.find((n) => n.id === args.noteId);
    await trashNote(user.id, args.noteId);
    revalidate("/notes", "/");
    return current ? `Moved note “${current.title || "(untitled)"}” to trash.` : "Note moved to trash.";
  },
});

export const noteTools: Tool[] = [list, search, create, update, remove];
