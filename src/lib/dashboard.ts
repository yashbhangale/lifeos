import "server-only";
import { cached, cacheKey, TTL } from "@/lib/cache";
import { safeSource } from "@/lib/google/client";
import { calendarList, eventsOnDay, type CalendarEvent, type CalendarInfo } from "@/lib/google/calendar";
import { incompleteTasks, type Task } from "@/lib/google/tasks";
import { fetchJournal, type JournalEntry } from "@/lib/google/docs";
import { driveNotes, type Note } from "@/lib/google/notes";
import { autoSyncHealth } from "@/lib/google/fit";
import { activeGoals, type GoalRecord } from "@/lib/goals";
import {
  dailySeries,
  importHealthSheet,
  todaySummary,
  type HealthSummary,
} from "@/lib/health";
import { isoDate, shiftISODate } from "@/lib/date";
import type { CurrentUser } from "@/lib/auth";

export type Source<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; needsReconnect: boolean }
  | { ok: false; error: null; needsReconnect: false }; // not configured yet

export type JournalStatus = {
  title: string;
  latest: JournalEntry | null;
  hasToday: boolean;
  entryCount: number;
};

/** One day of one metric. `null` is a day with no reading — a gap, not a zero. */
export type MetricDay = { date: string; value: number | null };

export type DashboardData = {
  calendar: Source<CalendarEvent[]>;
  /** The day the Calendar card's date switcher is showing. */
  calendarDate: string;
  /**
   * Today's events, whatever day the Calendar card is showing.
   *
   * The day rail is always today — it has a live now-line on it, so it can't
   * follow the `?d=` switcher. Same object as `calendar` on the common path;
   * only a second fetch when the card has been moved off today.
   */
  todayEvents: Source<CalendarEvent[]>;
  /** For the inline "new event" form. Empty when the list can't be read. */
  calendars: CalendarInfo[];
  tasks: Source<Task[]>;
  goals: GoalRecord[];
  health: HealthSummary[];
  /** Seven days of steps, oldest first, for the health panel's sparkline. */
  stepsWeek: MetricDay[];
  journal: Source<JournalStatus>;
  /** Recent notes. Empty when Drive isn't granted or isn't available. */
  notes: Note[];
};

const notConfigured = { ok: false as const, error: null, needsReconnect: false as const };

/** One day of calendar events, cached per day so a date switch is cheap to revisit. */
function dayEvents(user: CurrentUser, dateISO: string) {
  return safeSource("calendar", () =>
    cached(cacheKey.calendar(user.id, dateISO), TTL.calendar, () =>
      eventsOnDay(user.id, user.timezone, user.settings.calendarIds, dateISO),
    ),
  );
}

/**
 * Loads every dashboard source in parallel, isolating failures so one broken
 * integration degrades a single card rather than the whole page.
 *
 * `dateISO` is the day the Calendar card should show — the card has its own date
 * switcher, so Home isn't always looking at today.
 */
export async function loadDashboard(
  user: CurrentUser,
  dateISO?: string,
): Promise<DashboardData> {
  const today = isoDate(user.timezone);
  const calendarDate = dateISO ?? today;
  const s = user.settings;

  const [calendar, todayEvents, calendars, tasks, goals, health, journal, notes] =
    await Promise.all([
      dayEvents(user, calendarDate),

      // Null on the common path: the card is on today, so the rail can share its
      // events instead of paying for a second read.
      calendarDate === today ? null : dayEvents(user, today),

      // Degrades to an empty list, which just hides the inline "new event" form —
      // not worth a card-level error of its own.
      cached(cacheKey.calendars(user.id), TTL.containers, () => calendarList(user.id)).catch(
        () => [] as CalendarInfo[],
      ),

      safeSource("tasks", () =>
        cached(cacheKey.tasks(user.id), TTL.tasks, () => incompleteTasks(user.id, s.taskListId)),
      ),

      activeGoals(user.id, 5),

      loadHealth(user),

      s.journalDocId
        ? safeSource("journal", async () => {
            const journal = await cached(cacheKey.journal(user.id), TTL.journal, () =>
              fetchJournal(user.id, s.journalDocId!),
            );

            return {
              title: journal.title,
              latest: journal.entries[0] ?? null,
              hasToday: journal.entries.some((e) => e.date === today),
              entryCount: journal.entries.length,
            } satisfies JournalStatus;
          })
        : Promise.resolve(notConfigured),

      // Notes report their own failures rather than throwing, and a card with no
      // notes is a perfectly fine card, so this never needs a Source wrapper.
      driveNotes(user.id).then((r) => r.notes),
    ]);

  return {
    calendar,
    calendarDate,
    todayEvents: todayEvents ?? calendar,
    calendars,
    tasks,
    goals,
    health: health.summary,
    stepsWeek: health.stepsWeek,
    journal,
    notes,
  };
}

/**
 * Health for the dashboard: pull from Google if it's been a few hours, import the
 * legacy sheet if one is configured, then read SQLite either way.
 *
 * Returns today's summary alongside the week of steps behind it, because both
 * come from the same store and the sync above has to finish before either read.
 *
 * Nothing here is allowed to fail loudly — whatever was stored on the last
 * successful pull is still worth showing.
 */
async function loadHealth(
  user: CurrentUser,
): Promise<{ summary: HealthSummary[]; stepsWeek: MetricDay[] }> {
  const { healthSheetId, healthSheetRange } = user.settings;

  // Fit / Health API — the automatic path, rate-limited by its own cache marker.
  await autoSyncHealth(user.id, user.timezone);

  if (healthSheetId) {
    const today = isoDate(user.timezone);
    await cached(cacheKey.health(user.id, today), TTL.health, async () => {
      await importHealthSheet(user.id, healthSheetId, healthSheetRange);
      return Date.now();
    }).catch(() => null);
  }

  const [summary, series] = await Promise.all([
    todaySummary(user.id, user.timezone).catch(() => []),
    dailySeries(user.id, user.timezone, 7).catch(() => []),
  ]);

  const recorded = new Map(
    (series.find((s) => s.metric === "steps")?.points ?? []).map((p) => [p.date, p.value]),
  );

  // Built from the calendar rather than from the rows, so days the phone wasn't
  // carried stay visible as gaps instead of collapsing the axis.
  const today = isoDate(user.timezone);
  const stepsWeek = Array.from({ length: 7 }, (_, i) => {
    const date = shiftISODate(today, i - 6);
    return { date, value: recorded.get(date) ?? null };
  });

  return { summary, stepsWeek };
}
