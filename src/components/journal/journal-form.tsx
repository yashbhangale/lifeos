"use client";

import { useActionState, useRef } from "react";
import {
  addJournalEntry,
  appendToEntry,
  type JournalActionResult,
} from "@/actions/journal";
import { Button } from "@/components/ui/button";
import { FieldRow, Input, Label, Textarea } from "@/components/ui/input";

/**
 * The one form the journal needs, in two modes.
 *
 * `new` starts an entry under its own heading; `append` adds to an entry that
 * already exists. There is no third mode: this app only ever *inserts* into the
 * Doc, so it can't rewrite or delete anything you've already written. Editing
 * and deleting happen in Google Docs itself.
 */
export function JournalForm({
  mode,
  heading,
  onDone,
}: {
  mode: "new" | "append";
  /** For `new`, the pre-filled default. For `append`, the entry to add to. */
  heading: string;
  onDone?: () => void;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const action = mode === "append" ? appendToEntry : addJournalEntry;

  const [state, formAction, pending] = useActionState<JournalActionResult, FormData>(
    async (prev, formData) => {
      const result = await action(prev, formData);
      if (result.ok) {
        // Clearing by hand: these are uncontrolled inputs, and the entry is now
        // rendered from the Doc below, so leaving the draft in place would read
        // as if the save hadn't happened.
        formRef.current?.reset();
        onDone?.();
      }
      return result;
    },
    {},
  );

  const uid = mode === "append" ? `append-${heading}` : "new";

  return (
    <form ref={formRef} action={formAction} className="space-y-3">
      {mode === "append" ? (
        <input type="hidden" name="heading" value={heading} />
      ) : (
        <FieldRow>
          <Label htmlFor={`jr-heading-${uid}`}>Heading</Label>
          <Input
            id={`jr-heading-${uid}`}
            name="heading"
            defaultValue={heading}
            maxLength={200}
            autoComplete="off"
          />
          <p className="text-xs text-muted-foreground">
            Keep the date in the heading so the app can still date the entry.
          </p>
        </FieldRow>
      )}

      <FieldRow>
        <Label htmlFor={`jr-body-${uid}`}>
          {mode === "append" ? "Add to this entry" : "Entry"}
        </Label>
        <Textarea
          id={`jr-body-${uid}`}
          name="body"
          rows={mode === "append" ? 4 : 8}
          placeholder={mode === "append" ? "Anything else about today…" : "How did today go?"}
          required
        />
      </FieldRow>

      {state.error && <p className="text-sm text-destructive">{state.error}</p>}

      <div className="flex gap-2">
        <Button type="submit" disabled={pending}>
          {pending ? "Writing…" : mode === "append" ? "Append" : "Add entry"}
        </Button>
        {onDone && (
          <Button type="button" variant="ghost" onClick={onDone} disabled={pending}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}
