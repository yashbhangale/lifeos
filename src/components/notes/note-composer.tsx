"use client";

import { useCallback, useState } from "react";
import { Plus } from "lucide-react";
import { createNoteAction } from "@/actions/notes";
import { Button } from "@/components/ui/button";
import { NoteForm } from "@/components/notes/note-form";

/**
 * "New note", collapsed until you want it.
 *
 * A permanently expanded form would push the notes themselves below the fold on
 * a phone, and reading is what this page is mostly for.
 */
export function NoteComposer() {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);

  if (!open) {
    return (
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <Plus />
        New note
      </Button>
    );
  }

  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <NoteForm
        action={createNoteAction}
        submitLabel="Save to Drive"
        onDone={close}
        onCancel={close}
      />
    </div>
  );
}
