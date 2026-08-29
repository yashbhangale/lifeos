"use client";

import { useEffect, useRef } from "react";
import { CornerDownLeft } from "lucide-react";
import { AREA, type Command } from "@/components/ai/commands";
import { cn } from "@/lib/utils";

/**
 * The `/` command palette, floating above the composer.
 *
 * Deliberately not a Radix/cmdk popover: the composer keeps focus the whole
 * time (you're still typing into it), so this is a plain listbox the textarea
 * points at with `aria-activedescendant`. Arrow keys and Enter are handled by
 * the composer's keydown, which owns the selection index.
 */
export function SlashMenu({
  commands,
  activeIndex,
  onSelect,
  onHover,
  listId,
}: {
  commands: Command[];
  activeIndex: number;
  onSelect: (cmd: Command) => void;
  onHover: (index: number) => void;
  listId: string;
}) {
  const scroller = useRef<HTMLDivElement>(null);

  // Keep the keyboard selection in view as it moves past the fold.
  useEffect(() => {
    const el = scroller.current?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  if (commands.length === 0) {
    return (
      <div className="absolute bottom-full left-0 z-20 mb-2 w-full overflow-hidden rounded-lg border border-border bg-card shadow-lg">
        <p className="px-3 py-2.5 text-sm text-muted-foreground">
          No matching command — keep typing to just ask in your own words.
        </p>
      </div>
    );
  }

  let lastArea: string | null = null;

  return (
    <div className="absolute bottom-full left-0 z-20 mb-2 w-full overflow-hidden rounded-lg border border-border bg-card shadow-lg">
      <div ref={scroller} id={listId} role="listbox" className="max-h-72 overflow-y-auto py-1">
        {commands.map((cmd, index) => {
          const area = AREA[cmd.area];
          const Icon = area.icon;
          const active = index === activeIndex;
          const newGroup = cmd.area !== lastArea;
          lastArea = cmd.area;

          return (
            <div key={cmd.name}>
              {newGroup && (
                <p className="px-3 pt-2 pb-1 text-[0.6875rem] font-medium tracking-widest text-muted-foreground uppercase">
                  {area.label}
                </p>
              )}

              <div
                id={`${listId}-${index}`}
                role="option"
                aria-selected={active}
                data-index={index}
                // Mouse down rather than click: click fires after the textarea
                // has already lost focus, which closes the menu first.
                onMouseDown={(e) => {
                  e.preventDefault();
                  onSelect(cmd);
                }}
                onMouseMove={() => onHover(index)}
                className={cn(
                  "flex cursor-pointer items-center gap-2.5 px-3 py-1.5 text-sm",
                  active && "bg-accent text-accent-foreground",
                )}
              >
                <Icon className={cn("size-4 shrink-0", area.text)} />

                <span className="min-w-0 flex-1 truncate">
                  <span className="font-medium">{cmd.label}</span>
                  <span className="ml-2 text-xs text-muted-foreground">{cmd.hint}</span>
                </span>

                <code className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground">
                  /{cmd.name}
                </code>

                {active && <CornerDownLeft className="size-3.5 shrink-0 text-muted-foreground" />}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
