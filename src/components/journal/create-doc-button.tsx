"use client";

import { useState, useTransition } from "react";
import { FilePlus2 } from "lucide-react";
import { createJournalDocument } from "@/actions/journal";
import { Button } from "@/components/ui/button";

/**
 * Retry for the document sign-in was supposed to create.
 *
 * Normally nobody sees this: the OAuth callback creates the journal doc on first
 * sign-in. It exists for the accounts where that call failed, so the fix is one
 * click rather than a trip to Google Docs and a paste into Settings.
 */
export function CreateJournalDocButton() {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function run() {
    setError(null);
    startTransition(async () => {
      const result = await createJournalDocument();
      if (result.error) setError(result.error);
    });
  }

  return (
    <div className="space-y-2">
      <Button onClick={run} disabled={pending}>
        <FilePlus2 />
        {pending ? "Creating…" : "Create my journal document"}
      </Button>
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}
