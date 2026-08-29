import { isoWeekdayInitial } from "@/lib/date";
import type { MetricDay } from "@/lib/dashboard";
import { cn } from "@/lib/utils";

/** Bar height range, in px. The floor keeps a bad day visible as a bad day. */
const MIN = 3;
const MAX = 34;

/**
 * Seven days of steps, as bars.
 *
 * Deliberately unlabelled: the exact numbers are on the Health page, and what
 * this has to answer is "is today normal for me" — a question about shape, which
 * a row of bars answers faster than a row of figures.
 *
 * Days with no reading stay in the row as a baseline tick rather than being
 * dropped, so a week with a gap doesn't read as a week of seven good days.
 */
export function StepsBars({ days }: { days: MetricDay[] }) {
  const peak = Math.max(...days.map((d) => d.value ?? 0), 1);

  return (
    <ul className="flex items-end gap-1.5" aria-hidden>
      {days.map((day, i) => {
        const today = i === days.length - 1;
        const height = day.value === null ? 1 : MIN + (day.value / peak) * (MAX - MIN);

        return (
          <li key={day.date} className="flex flex-1 flex-col items-center gap-1">
            <span
              className={cn(
                "w-full rounded-[2px]",
                day.value === null
                  ? "bg-border"
                  : today
                    ? "bg-area-health"
                    : "bg-area-health/35",
              )}
              style={{ height }}
            />
            <span
              className={cn(
                "font-mono text-[0.5625rem] leading-none",
                today ? "text-foreground" : "text-muted-foreground/60",
              )}
            >
              {isoWeekdayInitial(day.date)}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
