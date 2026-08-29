import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { cached, cacheKey, TTL } from "@/lib/cache";
import { safeSource } from "@/lib/google/client";
import { agenda, calendarList, eventsOnDay } from "@/lib/google/calendar";
import { formatISODateShort, isoDate, isValidISODate } from "@/lib/date";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { CardError, EmptyState } from "@/components/ui/badge";
import { DayNav } from "@/components/calendar/day-nav";
import { EventForm } from "@/components/calendar/event-form";
import { EventList } from "@/components/calendar/event-list";
import { RefreshButton } from "@/components/refresh-button";
import { ReconnectNotice } from "@/components/reconnect-notice";

export const metadata = { title: "Calendar · Personal OS" };
export const dynamic = "force-dynamic";

const AGENDA_DAYS = 7;

export default async function CalendarPage({
  searchParams,
}: {
  searchParams: Promise<{ d?: string }>;
}) {
  const user = await requireUser();
  const { d } = await searchParams;

  const today = isoDate(user.timezone);
  // Anything unparseable in the URL falls back to today rather than erroring.
  const date = isValidISODate(d) ? d! : today;

  const [day, week, calendars] = await Promise.all([
    safeSource("calendar", () =>
      cached(cacheKey.calendar(user.id, date), TTL.calendar, () =>
        eventsOnDay(user.id, user.timezone, user.settings.calendarIds, date),
      ),
    ),
    safeSource("agenda", () =>
      cached(cacheKey.upcoming(user.id) + `:${date}`, TTL.calendar, () =>
        agenda(user.id, user.timezone, user.settings.calendarIds, date, AGENDA_DAYS),
      ),
    ),
    safeSource("calendars", () =>
      cached(cacheKey.calendars(user.id), TTL.containers, () => calendarList(user.id)),
    ),
  ]);

  // Only writable calendars are offered: picking a read-only one (a holidays
  // feed, someone else's shared diary) would fail with a 403 on submit.
  const writable = calendars.ok
    ? calendars.data.filter((c) => c.writable).map((c) => ({ id: c.id, name: c.name }))
    : [];

  const multiCalendar = writable.length > 1 || (calendars.ok && calendars.data.length > 1);

  return (
    <div className="space-y-5">
      <header className="space-y-1">
        <div className="flex items-baseline justify-between gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">Calendar</h1>
          <RefreshButton />
        </div>
        <p className="text-sm text-muted-foreground">Synced with Google Calendar</p>
      </header>

      <ReconnectNotice />

      <Card>
        <CardHeader className="pb-1">
          <div className="w-full">
            <DayNav dateISO={date} todayISO={today} basePath="/calendar" />
          </div>
        </CardHeader>
        <CardContent>
          {!day.ok ? (
            <CardError message={day.error} needsReconnect={day.needsReconnect} />
          ) : day.data.length === 0 ? (
            <EmptyState>Nothing scheduled.</EmptyState>
          ) : (
            <EventList
              events={day.data}
              tz={user.timezone}
              calendars={writable}
              showCalendarName={multiCalendar}
            />
          )}
        </CardContent>
      </Card>

      {writable.length > 0 && (
        <details className="rounded-lg border border-border bg-card">
          <summary className="cursor-pointer list-none px-4 py-3 text-sm font-medium select-none">
            + New event on {formatISODateShort(date)}
          </summary>
          <div className="border-t border-border p-4">
            {/* Defaults to the day being viewed, not today — the point of the nav. */}
            <EventForm calendars={writable} defaultDate={date} />
          </div>
        </details>
      )}

      <section className="space-y-3">
        <h2 className="text-xs font-medium tracking-widest text-muted-foreground uppercase">
          Next {AGENDA_DAYS} days
        </h2>

        {!week.ok ? (
          <CardError message={week.error} needsReconnect={week.needsReconnect} />
        ) : (
          <div className="space-y-2">
            {week.data.map((entry) => (
              <Card key={entry.date}>
                <CardHeader className="pb-1.5">
                  <CardTitle>
                    <Link href={`/calendar?d=${entry.date}`} className="hover:text-foreground">
                      {formatISODateShort(entry.date)}
                    </Link>
                  </CardTitle>
                  <span className="tnum text-xs text-muted-foreground">
                    {entry.events.length > 0 ? entry.events.length : ""}
                  </span>
                </CardHeader>
                <CardContent className="pb-3">
                  {entry.events.length === 0 ? (
                    <p className="text-sm text-muted-foreground">Free</p>
                  ) : (
                    <EventList
                      events={entry.events}
                      tz={user.timezone}
                      calendars={writable}
                      showCalendarName={multiCalendar}
                      compact
                      className="space-y-2"
                    />
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </section>

      <p className="text-xs text-muted-foreground">
        Google Calendar stays the source of truth. Editing a repeating event changes only that one
        occurrence, and events can&apos;t be moved between calendars here.
      </p>
    </div>
  );
}
