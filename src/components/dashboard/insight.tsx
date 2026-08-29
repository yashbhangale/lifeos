"use client";

import { useState, useTransition } from "react";
import { RefreshCw, Sparkles } from "lucide-react";
import { generateInsightAction } from "@/actions/ai";
import { Button } from "@/components/ui/button";

export function InsightCard({
  initial,
  configured,
}: {
  initial: string | null;
  configured: boolean;
}) {
  const [text, setText] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function generate() {
    setError(null);
    startTransition(async () => {
      const result = await generateInsightAction();
      if (result.error) setError(result.error);
      else if (result.text) setText(result.text);
    });
  }

  if (!configured) {
    return (
      <p className="text-sm text-muted-foreground">
        Add an AI provider in{" "}
        <a href="/settings" className="underline underline-offset-4">
          Settings
        </a>{" "}
        to get a daily insight.
      </p>
    );
  }

  return (
    <div className="space-y-2.5">
      {text ? (
        <p className="text-sm leading-relaxed text-foreground/90">{text}</p>
      ) : (
        <p className="text-sm text-muted-foreground">
          {pending ? "Reading today's data…" : "No insight yet for today."}
        </p>
      )}

      {error && <p className="text-sm text-destructive">{error}</p>}

      <Button size="sm" variant="ghost" onClick={generate} disabled={pending} className="-ml-3">
        {text ? <RefreshCw /> : <Sparkles />}
        {pending ? "Thinking…" : text ? "Regenerate" : "Generate insight"}
      </Button>
    </div>
  );
}
