"use client";

import * as React from "react";
import { useCallback, useState, useTransition } from "react";
import { ExternalLink, Loader2, Pencil, Trash2 } from "lucide-react";
import { deleteNoteAction, updateNoteAction } from "@/actions/notes";
import { NoteForm } from "@/components/notes/note-form";

export type NoteMeta = {
  id: string;
  /** Body text for a text note; `""` for a checklist. */
  text: string;
  title: string;
  /** Checklist lines, pre-formatted server-side by `formatChecklist`. */
  source: string;
  kind: "text" | "list";
  /** Opens the note in Google Docs. */
  url: string;
};

/**
 * The footer of a note card, plus the edit form it swaps itself for.
 *
 * `children` is the note as rendered on the server — keeping the read path in a
 * server component means the checklist and body markup, and the timezone maths
 * behind the timestamp, never ship to the browser.
 */
export function NoteActions({
  note,
  stamp,
  children,
}: {
  note: NoteMeta;
  stamp: string;
  children: React.ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");
  const [deleting, startDelete] = useTransition();
  const stopEditing = useCallback(() => setEditing(false), []);

  if (editing) {
    return (
      <NoteForm
        action={updateNoteAction}
        noteId={note.id}
        initialKind={note.kind}
        initialTitle={note.title}
        initialText={note.text}
        initialSource={note.source}
        submitLabel="Save note"
        onDone={stopEditing}
        onCancel={stopEditing}
      />
    );
  }

  function confirmDelete() {
    // A blocking confirm even though this is recoverable: the note vanishes from
    // this page either way, and Drive's bin isn't somewhere you'd think to look.
    const ok = window.confirm(
      `Move "${note.title || "(untitled)"}" to Drive's bin?\n\n` +
        "It leaves Personal OS immediately. You can restore it from " +
        "drive.google.com within 30 days.",
    );
    if (!ok) return;

    setError("");
    startDelete(async () => {
      const result = await deleteNoteAction(note.id);
      if (result.error) setError(result.error);
    });
  }

  return (
    <>
      {children}

      {error && <p className="text-sm text-destructive">{error}</p>}

      <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
        <span>{stamp}</span>

        <div className="flex items-center gap-3">
          <a
            href={note.url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 underline underline-offset-4"
          >
            Open in Docs
            <ExternalLink className="size-3" />
          </a>

          <button
            type="button"
            onClick={() => setEditing(true)}
            title="Edit this note"
            className="inline-flex items-center gap-1 underline underline-offset-4 hover:text-foreground"
          >
            <Pencil className="size-3" />
            Edit
          </button>

          <button
            type="button"
            onClick={confirmDelete}
            disabled={deleting}
            title="Move to Drive's bin"
            className="inline-flex items-center gap-1 underline underline-offset-4 hover:text-destructive disabled:opacity-50"
          >
            {deleting ? (
              <Loader2 className="size-3 animate-spin" />
            ) : (
              <Trash2 className="size-3" />
            )}
            Delete
          </button>
        </div>
      </div>
    </>
  );
}
