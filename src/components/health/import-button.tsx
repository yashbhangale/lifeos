"use client";

import { useState, useTransition } from "react";
import { Download } from "lucide-react";
import { importHealthAction } from "@/actions/health";
import { Button } from "@/components/ui/button";

/** Manual "pull the sheet now" trigger for the Health page. */
export function ImportHealthButton() {
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function run() {
    setMessage(null);
    setError(null);
    startTransition(async () => {
      const result = await importHealthAction();
      if (result.error) setError(result.error);
      else setMessage(`Imported ${result.imported ?? 0} readings.`);
    });
  }

  return (
    <div className="space-y-1.5">
      <Button size="sm" variant="outline" onClick={run} disabled={pending}>
        <Download />
        {pending ? "Importing…" : "Import from Sheet"}
      </Button>
      {message && <p className="text-xs text-muted-foreground">{message}</p>}
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}
