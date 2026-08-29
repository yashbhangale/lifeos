"use client";

import { useActionState, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import type { NoteActionResult } from "@/actions/notes";
import { Button } from "@/components/ui/button";
import { FieldRow, Input, Label, Textarea } from "@/components/ui/input";

type Kind = "text" | "list";

type NoteFormProps = {
  action: (prev: NoteActionResult, formData: FormData) => Promise<NoteActionResult>;
  /** Present when editing; omitted by the composer. */
  noteId?: string;
  initialKind?: Kind;
  initialTitle?: string;
  /** Body text for a text note. */
  initialText?: string;
  /** Checklist lines, pre-formatted by `formatChecklist` on the server. */
  initialSource?: string;
  submitLabel: string;
  /** Called once the write succeeded, so the parent can collapse the form. */
  onDone: () => void;
  onCancel: () => void;
};

/**
 * One form for both composing and editing — a note is the same few fields either
 * way, so there's nothing for a second component to do differently.
 *
 * Text and checklist bodies are held in separate state, so toggling between them
 * to check what the other looks like doesn't throw away what you typed. Only the
 * active one is rendered, and therefore only it is submitted.
 */
export function NoteForm({
  action,
  noteId,
  initialKind = "text",
  initialTitle = "",
  initialText = "",
  initialSource = "",
  submitLabel,
  onDone,
  onCancel,
}: NoteFormProps) {
  const [state, formAction, pending] = useActionState<NoteActionResult, FormData>(action, {});
  const [kind, setKind] = useState<Kind>(initialKind);
  const [text, setText] = useState(initialText);
  const [source, setSource] = useState(initialSource);

  useEffect(() => {
    if (state.ok) onDone();
  }, [state.ok, onDone]);

  return (
    <form action={formAction} className="space-y-3">
      {noteId && <input type="hidden" name="noteId" value={noteId} />}
      <input type="hidden" name="kind" value={kind} />

      <div className="flex gap-1.5">
        {(["text", "list"] as const).map((option) => (
          <Button
            key={option}
            variant={kind === option ? "secondary" : "ghost"}
            size="sm"
            onClick={() => setKind(option)}
            aria-pressed={kind === option}
          >
            {option === "text" ? "Text" : "Checklist"}
          </Button>
        ))}
      </div>

      <FieldRow>
        <Label htmlFor={`title-${noteId ?? "new"}`}>Title</Label>
        <Input
          id={`title-${noteId ?? "new"}`}
          name="title"
          defaultValue={initialTitle}
          placeholder="Optional"
          maxLength={1000}
        />
      </FieldRow>

      {kind === "text" ? (
        <FieldRow>
          <Label htmlFor={`text-${noteId ?? "new"}`}>Note</Label>
          <Textarea
            id={`text-${noteId ?? "new"}`}
            name="text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="What's on your mind?"
            maxLength={20000}
            className="min-h-28"
          />
        </FieldRow>
      ) : (
        <FieldRow>
          <Label htmlFor={`items-${noteId ?? "new"}`}>Items — one per line</Label>
          <Textarea
            id={`items-${noteId ?? "new"}`}
            name="items"
            value={source}
            onChange={(e) => setSource(e.target.value)}
            placeholder={"[ ] milk\n[x] bread\n  [ ] indent to nest"}
            className="min-h-28 font-mono text-xs"
          />
          <p className="text-xs text-muted-foreground">
            Start a line with <code>[x]</code> to tick it. Indent a line to nest it under the one
            above — one level.
          </p>
        </FieldRow>
      )}

      {state.error && <p className="text-sm text-destructive">{state.error}</p>}

      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={pending}>
          {pending && <Loader2 className="animate-spin" />}
          {pending ? "Saving…" : submitLabel}
        </Button>
        <Button variant="ghost" size="sm" onClick={onCancel} disabled={pending}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
