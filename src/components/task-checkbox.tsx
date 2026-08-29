"use client";

import { useState, useTransition, type ReactNode } from "react";
import { markTaskComplete, markTaskIncomplete } from "@/actions/tasks";
import { cn } from "@/lib/utils";

/**
 * Ticks a Google Task off — or back on. Optimistic: the row updates immediately
 * and reverts if Google rejects it. Google Tasks stays the source of truth.
 *
 * `children` lets a caller put a due date and notes inside the label while the
 * optimistic strike-through still applies to the title alone.
 */
export function TaskCheckbox({
  listId,
  taskId,
  title,
  completed = false,
  className,
  children,
}: {
  listId: string;
  taskId: string;
  title: string;
  completed?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  const [done, setDone] = useState(completed);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function toggle() {
    if (pending) return;

    const next = !done;
    setDone(next);
    setError(null);

    startTransition(async () => {
      const result = next
        ? await markTaskComplete(listId, taskId)
        : await markTaskIncomplete(listId, taskId);

      if (result.error) {
        setDone(!next);
        setError(result.error);
      }
    });
  }

  return (
    <div className={cn("space-y-1", className)}>
      <label className="flex cursor-pointer items-start gap-2.5">
        <input
          type="checkbox"
          checked={done}
          onChange={toggle}
          disabled={pending}
          aria-label={done ? `Reopen “${title}”` : `Complete “${title}”`}
          className="mt-0.5 size-4 shrink-0 cursor-pointer accent-foreground"
        />
        <span className="min-w-0 flex-1">
          <span
            className={cn(
              "block text-sm leading-snug",
              done && "text-muted-foreground line-through",
            )}
          >
            {title}
          </span>
          {children}
        </span>
      </label>
      {error && <p className="pl-6 text-xs text-destructive">{error}</p>}
    </div>
  );
}
