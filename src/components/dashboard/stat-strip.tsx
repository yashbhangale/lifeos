import Link from "next/link";
import { cn } from "@/lib/utils";

/**
 * The day in four figures.
 *
 * Sits under the rail as a status line: events, tasks, steps, journal — the
 * numbers you'd want before deciding whether to read any panel at all. Each cell
 * links to the page behind it, so the strip doubles as the fastest navigation on
 * the dashboard.
 *
 * A `<ul>` rather than a `<dl>`: the whole cell is a link, and an anchor can't
 * legally wrap a `dt`/`dd` pair.
 */
const tones = {
  plain: "text-foreground",
  muted: "text-muted-foreground",
  alert: "text-destructive",
  good: "text-success",
} as const;

export type Stat = {
  label: string;
  /** Pre-formatted — the strip never does arithmetic or unit logic. */
  value: string;
  href: string;
  tone?: keyof typeof tones;
};

export function StatStrip({ stats }: { stats: Stat[] }) {
  return (
    <ul className="flex divide-x divide-border overflow-hidden rounded-lg border border-border">
      {stats.map((stat) => (
        <li key={stat.label} className="min-w-0 flex-1">
          <Link
            href={stat.href}
            // Reversed so the figure reads first but the label is announced
            // first — the value alone ("3") means nothing out of context.
            className="flex h-full flex-col-reverse gap-0.5 px-2.5 py-2.5 transition-colors hover:bg-accent/50 sm:px-3"
          >
            <span className="truncate font-mono text-[0.625rem] tracking-[0.1em] text-muted-foreground uppercase">
              {stat.label}
            </span>
            <span
              className={cn(
                // Steps is the only wide figure; a step down on narrow screens
                // keeps five digits inside a quarter of a 320px phone.
                "tnum truncate font-display text-lg leading-none font-semibold sm:text-xl",
                tones[stat.tone ?? "plain"],
              )}
            >
              {stat.value}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
