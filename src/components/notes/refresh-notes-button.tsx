"use client";

import { useTransition } from "react";
import { RefreshCw } from "lucide-react";
import { refreshNotesAction } from "@/actions/notes";
import { cn } from "@/lib/utils";

/** Drops the cached Drive response and re-renders. */
export function RefreshNotesButton() {
  const [pending, startTransition] = useTransition();

  return (
    <button
      type="button"
      onClick={() => startTransition(async () => void (await refreshNotesAction()))}
      disabled={pending}
      aria-label="Pull notes from Drive"
      className="shrink-0 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:opacity-50"
    >
      <RefreshCw className={cn("size-4", pending && "animate-spin")} />
    </button>
  );
}
