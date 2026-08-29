"use client";

import { useTransition } from "react";
import { RefreshCw } from "lucide-react";
import { refreshAll } from "@/actions/tasks";
import { cn } from "@/lib/utils";

/**
 * Manual sync — the spec's chosen strategy over background jobs. Drops every
 * cached Google response for this user and re-renders.
 */
export function RefreshButton() {
  const [pending, startTransition] = useTransition();

  return (
    <button
      type="button"
      onClick={() => startTransition(async () => void (await refreshAll()))}
      disabled={pending}
      aria-label="Refresh data"
      className="shrink-0 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:opacity-50"
    >
      <RefreshCw className={cn("size-4", pending && "animate-spin")} />
    </button>
  );
}
