"use client";

import { useState, useTransition } from "react";
import { FolderPlus } from "lucide-react";
import { createNotesFolderAction } from "@/actions/notes";
import { Button } from "@/components/ui/button";

/**
 * Retry for the Drive folder sign-in was supposed to create.
 *
 * Normally nobody sees this: the OAuth callback creates the notes folder on first
 * sign-in. It exists for the accounts where that call failed — most likely because
 * the Drive permission wasn't granted yet — so the fix is one click.
 */
export function CreateNotesFolderButton() {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function run() {
    setError(null);
    startTransition(async () => {
      const result = await createNotesFolderAction();
      if (result.error) setError(result.error);
    });
  }

  return (
    <div className="space-y-2">
      <Button onClick={run} disabled={pending}>
        <FolderPlus />
        {pending ? "Creating…" : "Create my notes folder"}
      </Button>
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}
