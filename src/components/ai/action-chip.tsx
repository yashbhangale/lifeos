"use client";

import { Check, Loader2, X } from "lucide-react";
import { AREA, type Area } from "@/components/ai/commands";
import { cn } from "@/lib/utils";

/** One tool the agent ran this turn. `ok` is undefined while it's still running. */
export type Action = { id: string; name: string; label: string; ok?: boolean; summary?: string };

/**
 * Maps a tool name onto the life area it touches, for the icon and its colour.
 * Substring matching is safe here because every tool name contains exactly one
 * of these words (`create_calendar_event`, `list_tasks`, `log_health`, …).
 */
function areaOf(tool: string): Area | null {
  if (tool.includes("calendar")) return "calendar";
  if (tool.includes("task")) return "tasks";
  if (tool.includes("note")) return "notes";
  if (tool.includes("journal")) return "journal";
  if (tool.includes("goal")) return "goals";
  if (tool.includes("health")) return "health";
  return null;
}

function AreaIcon({ area, className }: { area: Area; className?: string }) {
  const Icon = AREA[area].icon;
  return <Icon className={className} />;
}

/**
 * The visible receipt for a tool call: what the agent is doing, then what it
 * did. Multi-line summaries (a listing) collapse into a scrollable block, so a
 * 40-event agenda can't push the actual reply off screen.
 */
export function ActionChip({ action }: { action: Action }) {
  const pending = action.ok === undefined;
  const failed = action.ok === false;
  const area = areaOf(action.name);

  const text = pending ? action.label : (action.summary ?? "");
  const lines = text.split("\n");
  const multiline = lines.length > 1;

  return (
    <div
      className={cn(
        "rise flex items-start gap-2 rounded-md border bg-card px-2.5 py-1.5 text-xs",
        failed ? "border-destructive/40" : "border-border",
      )}
    >
      {/* Status leads — whether it worked matters more than which area it hit. */}
      <span className="mt-0.5 shrink-0">
        {pending ? (
          <Loader2 className="size-3.5 animate-spin text-muted-foreground" />
        ) : failed ? (
          <X className="size-3.5 text-destructive" />
        ) : (
          <Check className="size-3.5 text-success" />
        )}
      </span>

      {area && !failed && (
        <AreaIcon
          area={area}
          className={cn(
            "mt-0.5 size-3.5 shrink-0",
            pending ? "text-muted-foreground" : AREA[area].text,
          )}
        />
      )}

      <div
        className={cn(
          "min-w-0 flex-1 leading-snug",
          pending && "text-muted-foreground",
          failed && "text-destructive",
          multiline && "max-h-40 overflow-y-auto",
        )}
      >
        {multiline ? (
          <ul className="space-y-0.5">
            {lines.map((line, i) => (
              <li key={i} className="truncate">
                {line.replace(/^-\s*/, "")}
              </li>
            ))}
          </ul>
        ) : (
          text
        )}
      </div>
    </div>
  );
}
