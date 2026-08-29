import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { formatISODateLong, formatISODateShort, shiftISODate } from "@/lib/date";
import { cn } from "@/lib/utils";

/**
 * Day switcher built from plain `<Link>`s with the date in the query string.
 *
 * Deliberately not a client component: the date is already URL state, so
 * navigation costs no JavaScript at all — the same trick the journal's `?q=`
 * search uses. It also means a particular day can be bookmarked and shared.
 */
export function DayNav({
  dateISO,
  todayISO,
  basePath,
  compact = false,
}: {
  dateISO: string;
  todayISO: string;
  /** `/calendar` or `/` — the route the date parameter hangs off. */
  basePath: string;
  compact?: boolean;
}) {
  // Today gets the bare path so the canonical URL stays clean.
  const href = (target: string) => (target === todayISO ? basePath : `${basePath}?d=${target}`);

  const isToday = dateISO === todayISO;
  const label = compact ? formatISODateShort(dateISO) : formatISODateLong(dateISO);

  const arrow = cn(
    "inline-flex size-8 items-center justify-center rounded-md text-muted-foreground",
    "transition-colors hover:bg-accent hover:text-accent-foreground",
    "[&_svg]:size-4",
  );

  return (
    <div className="flex items-center gap-1">
      <Link href={href(shiftISODate(dateISO, -1))} className={arrow} aria-label="Previous day">
        <ChevronLeft />
      </Link>

      <span
        className={cn(
          "min-w-0 flex-1 text-center font-medium",
          compact ? "text-sm" : "text-base",
        )}
      >
        {isToday ? (compact ? "Today" : `Today · ${label}`) : label}
      </span>

      <Link href={href(shiftISODate(dateISO, 1))} className={arrow} aria-label="Next day">
        <ChevronRight />
      </Link>

      {!isToday && (
        <Link
          href={basePath}
          className="ml-1 rounded-md px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
        >
          Today
        </Link>
      )}
    </div>
  );
}
