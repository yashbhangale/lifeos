/**
 * Every day-boundary and date-formatting calculation in the app goes through
 * this file.
 *
 * Why: "today's events", "today's tasks", "today's steps" and "did I journal
 * today" are all timezone-sensitive questions, and the server's clock is UTC.
 * Scattering `new Date()` around would make the dashboard wrong for anyone not
 * living in UTC. No date library — `Intl` covers what we need.
 */

const MS_PER_HOUR = 3_600_000;

type LocalParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
};

function partsIn(tz: string, at: Date): LocalParts {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

  const map: Record<string, string> = {};
  for (const p of dtf.formatToParts(at)) {
    if (p.type !== "literal") map[p.type] = p.value;
  }

  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    // Some engines render midnight as hour "24" when hour12 is false.
    hour: Number(map.hour) % 24,
    minute: Number(map.minute),
    second: Number(map.second),
  };
}

/** Offset of `tz` from UTC at instant `at`, in ms. Positive east of UTC. */
function offsetMs(tz: string, at: Date): number {
  const p = partsIn(tz, at);
  const asIfUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  // Truncate both sides to whole seconds so the result is a clean offset.
  return asIfUtc - Math.floor(at.getTime() / 1000) * 1000;
}

/** The UTC instant of local midnight for the day containing `at`. */
export function startOfDay(tz: string, at: Date = new Date()): Date {
  const p = partsIn(tz, at);
  const naive = Date.UTC(p.year, p.month - 1, p.day, 0, 0, 0);
  // Guess, then correct once: the offset at `at` can differ from the offset at
  // local midnight across a DST transition.
  let instant = naive - offsetMs(tz, new Date(naive));
  instant = naive - offsetMs(tz, new Date(instant));
  return new Date(instant);
}

/** Next local midnight — an *exclusive* upper bound for "today". */
export function endOfDay(tz: string, at: Date = new Date()): Date {
  const start = startOfDay(tz, at);
  // +36h then snap back, so DST-shortened/lengthened days still land correctly.
  return startOfDay(tz, new Date(start.getTime() + 36 * MS_PER_HOUR));
}

/** Half-open `[start, end)` range covering the local day containing `at`. */
export function dayRange(tz: string, at: Date = new Date()) {
  return { start: startOfDay(tz, at), end: endOfDay(tz, at) };
}

/** Half-open range covering the local day named by a `YYYY-MM-DD` string. */
export function dayRangeForISODate(tz: string, dateISO: string) {
  // Local noon is guaranteed to sit inside the requested local day, which naive
  // UTC-noon isn't for zones at +13/+14. Falls back to today on a bad date.
  return dayRange(tz, noonOnDate(tz, dateISO) ?? new Date());
}

/** Half-open range covering the last `days` local days, ending tomorrow midnight. */
export function recentRange(tz: string, days: number, at: Date = new Date()) {
  const end = endOfDay(tz, at);
  let start = startOfDay(tz, at);
  for (let i = 1; i < days; i++) {
    start = startOfDay(tz, new Date(start.getTime() - 12 * MS_PER_HOUR));
  }
  return { start, end };
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Local calendar date as `YYYY-MM-DD`. Use for cache keys and day comparisons. */
export function isoDate(tz: string, at: Date = new Date()): string {
  const p = partsIn(tz, at);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

/**
 * Minutes since local midnight, `0`–`1439`.
 *
 * The coordinate system the dashboard's day ribbon is drawn in: every event and
 * the now-marker are positioned by where they fall in the local day.
 */
export function minutesOfDay(tz: string, at: Date = new Date()): number {
  const { hour, minute } = partsIn(tz, at);
  return hour * 60 + minute;
}

/** True for a well-formed, real `YYYY-MM-DD`. Guards the `?d=` URL parameter. */
export function isValidISODate(value: string | null | undefined): boolean {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  // Rejects 2026-02-30 and friends by round-tripping through a real date.
  const at = new Date(Date.UTC(y, m - 1, d));
  return at.getUTCMonth() === m - 1 && at.getUTCDate() === d;
}

/**
 * The UTC instant of local **noon** on `dateISO`, or null if that isn't a real
 * calendar date.
 *
 * Health readings are stamped at local noon rather than at the moment of entry,
 * by both the manual form and the Apps Script collector. Two reasons: the
 * `HealthMetric` unique constraint keys on the exact instant, so a fixed
 * time-of-day makes re-logging a day overwrite instead of duplicate; and noon
 * sits 12 hours from either day boundary, so nothing drifts onto the wrong day.
 */
export function noonOnDate(tz: string, dateISO: string): Date | null {
  if (!isValidISODate(dateISO)) return null;

  const [y, m, d] = dateISO.split("-").map(Number);
  const naive = Date.UTC(y, m - 1, d, 12, 0, 0);
  // Guess, then correct once — same DST reasoning as startOfDay().
  let instant = naive - offsetMs(tz, new Date(naive));
  instant = naive - offsetMs(tz, new Date(instant));

  return new Date(instant);
}

/**
 * Calendar-date arithmetic on a `YYYY-MM-DD` string, done in UTC on purpose:
 * an ISO date is a calendar date with no timezone, and "the day after
 * 2026-08-23" is 2026-08-24 everywhere on earth. Routing this through a
 * timezone would only introduce DST bugs.
 */
export function shiftISODate(dateISO: string, days: number): string {
  const [y, m, d] = dateISO.split("-").map(Number);
  const at = new Date(Date.UTC(y, m - 1, d));
  at.setUTCDate(at.getUTCDate() + days);
  return `${at.getUTCFullYear()}-${pad(at.getUTCMonth() + 1)}-${pad(at.getUTCDate())}`;
}

/**
 * The day after `dateISO`.
 *
 * Needed because the Calendar API treats an all-day event's `end.date` as
 * **exclusive** — a one-day event on the 23rd is `start 2026-08-23`,
 * `end 2026-08-24`. Passing the same date twice creates a zero-length event.
 */
export function nextISODate(dateISO: string): string {
  return shiftISODate(dateISO, 1);
}

/**
 * Formatters for a bare `YYYY-MM-DD`.
 *
 * Rendered in UTC deliberately: the string is already the calendar date we mean,
 * so converting it into a timezone would shift it a day for anyone west of UTC
 * — the same trap `taskDueLabel` documents.
 */
function formatISODate(dateISO: string, options: Intl.DateTimeFormatOptions): string {
  const at = new Date(`${dateISO}T12:00:00.000Z`);
  if (Number.isNaN(at.getTime())) return dateISO;
  return new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...options }).format(at);
}

/** `Sunday, 23 August` — the calendar day-navigation heading. */
export function formatISODateLong(dateISO: string): string {
  return formatISODate(dateISO, { weekday: "long", day: "numeric", month: "long" });
}

/** `Sun 23 Aug` — compact, for the agenda's day rows. */
export function formatISODateShort(dateISO: string): string {
  return formatISODate(dateISO, { weekday: "short", day: "numeric", month: "short" });
}

/** `23 Aug` — for chart axes, where the weekday is noise. */
export function formatISODateCompact(dateISO: string): string {
  return formatISODate(dateISO, { day: "numeric", month: "short" });
}

/** `M` / `T` — a single letter, for the seven-day sparkline axis. */
export function isoWeekdayInitial(dateISO: string): string {
  return formatISODate(dateISO, { weekday: "narrow" });
}

/**
 * `23 August 2026` — the heading for a new journal entry.
 *
 * This exact shape is the one the README documents and `parseHeadingDate()` in
 * `lib/google/docs` already reads back, so entries the app writes stay
 * parseable by the app.
 */
export function journalHeadingDate(tz: string, at: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(at);
}

/** `09:30` in the user's timezone. */
export function formatTime(at: Date, tz: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(at);
}

/** `Saturday, 23 August` — the dashboard header. */
export function formatDateLong(at: Date, tz: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(at);
}

/** `23 Aug 2026` — compact, for goal target dates. */
export function formatDateShort(at: Date, tz: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(at);
}

/**
 * `Today 14:32` / `Yesterday 09:10` / `23 Aug 2026` — timestamps on things that
 * change often, like Keep notes, where "when" matters more than the exact date.
 */
export function relativeDayTime(at: Date, tz: string): string {
  const day = isoDate(tz, at);
  const today = isoDate(tz);
  if (day === today) return `Today ${formatTime(at, tz)}`;
  if (day === shiftISODate(today, -1)) return `Yesterday ${formatTime(at, tz)}`;
  return formatDateShort(at, tz);
}

/** `October 2026` — goal target months. */
export function formatMonthYear(at: Date, tz: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    month: "long",
    year: "numeric",
  }).format(at);
}

export function greeting(tz: string, at: Date = new Date()): string {
  const { hour } = partsIn(tz, at);
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

/**
 * Google Tasks stores `due` as a **date only** — the API accepts RFC3339 but
 * discards the time, always returning `00:00:00.000Z`. So we read the UTC
 * calendar components directly and never timezone-convert them, otherwise a due
 * date shows up a day early for anyone west of UTC.
 */
export function taskDueLabel(due: string, tz: string): string {
  const d = new Date(due);
  if (Number.isNaN(d.getTime())) return "";

  const dueISO = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  const today = isoDate(tz);
  const tomorrow = isoDate(tz, new Date(endOfDay(tz).getTime() + MS_PER_HOUR));

  if (dueISO === today) return "Today";
  if (dueISO === tomorrow) return "Tomorrow";

  const label = new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC", // deliberate: the stored date is already the intended one
    day: "numeric",
    month: "short",
  }).format(d);

  return dueISO < today ? `Overdue · ${label}` : label;
}

/** The calendar date inside a Google Tasks `due` string, read in UTC on purpose. */
function dueISODate(due: string): string | null {
  const d = new Date(due);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** True if a Google Tasks `due` string is before today (local). */
export function isOverdue(due: string, tz: string): boolean {
  const dueISO = dueISODate(due);
  return dueISO !== null && dueISO < isoDate(tz);
}

/** True if a Google Tasks `due` string lands on today (local). */
export function isDueToday(due: string, tz: string): boolean {
  return dueISODate(due) === isoDate(tz);
}

/** Whole local days from today until `target`. Negative if in the past. */
export function daysUntil(target: Date, tz: string): number {
  const a = startOfDay(tz).getTime();
  const b = startOfDay(tz, target).getTime();
  return Math.round((b - a) / (24 * MS_PER_HOUR));
}

/** RFC3339 for Google API query params (`timeMin` / `timeMax`). */
export function rfc3339(at: Date): string {
  return at.toISOString();
}

/** Falls back to UTC if a stored timezone string isn't valid on this platform. */
export function safeTimezone(tz: string | null | undefined): string {
  if (!tz) return "UTC";
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: tz }).format(new Date());
    return tz;
  } catch {
    return "UTC";
  }
}
