import { eventFormValues, type CalendarEvent } from "@/lib/google/calendar";
import { EventRow } from "@/components/calendar/event-row";
import type { CalendarOption } from "@/components/calendar/event-form";

/**
 * Server-side bridge between the calendar library and the interactive rows: it
 * builds each row's form values here, so no page has to, and no timezone
 * conversion leaks into a client component.
 */
export function EventList({
  events,
  tz,
  calendars,
  showCalendarName = false,
  compact = false,
  className = "space-y-3",
}: {
  events: CalendarEvent[];
  tz: string;
  calendars: CalendarOption[];
  showCalendarName?: boolean;
  compact?: boolean;
  className?: string;
}) {
  return (
    <ul className={className}>
      {events.map((event) => (
        // Ids are only unique per calendar, so the key has to include both.
        <EventRow
          key={`${event.calendarId}:${event.id}`}
          event={event}
          values={eventFormValues(event, tz)}
          tz={tz}
          calendars={calendars}
          showCalendarName={showCalendarName}
          compact={compact}
        />
      ))}
    </ul>
  );
}
