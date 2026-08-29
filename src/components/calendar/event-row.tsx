"use client";

import { useState, useTransition } from "react";
import { MapPin, Pencil, Repeat, Trash2 } from "lucide-react";
import { deleteEventAction } from "@/actions/calendar";
import { formatTime } from "@/lib/date";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  EventForm,
  type CalendarOption,
  type EventFormValues,
} from "@/components/calendar/event-form";

/** Declared locally — `lib/google/calendar` is `server-only`. */
export type RowEvent = {
  id: string;
  calendarId: string;
  calendarName: string;
  title: string;
  start: string | null;
  end: string | null;
  allDay: boolean;
  location: string | null;
  description: string | null;
  recurringEventId: string | null;
  writable: boolean;
};

/**
 * `formatTime` takes an explicit timezone, so this renders identically on the
 * server and in the browser — no hydration mismatch from the local clock.
 */
function timeLabel(event: RowEvent, tz: string): string {
  if (event.allDay || !event.start) return "All day";
  const start = formatTime(new Date(event.start), tz);
  if (!event.end) return start;
  return `${start} – ${formatTime(new Date(event.end), tz)}`;
}

export function EventRow({
  event,
  values,
  tz,
  calendars,
  showCalendarName = false,
  compact = false,
}: {
  event: RowEvent;
  /** Prebuilt on the server so timezone maths stays in `lib/date`. */
  values: EventFormValues;
  tz: string;
  calendars: CalendarOption[];
  showCalendarName?: boolean;
  compact?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (editing) {
    return (
      <li className="rounded-md border border-border bg-background p-3">
        <EventForm
          calendars={calendars}
          values={values}
          eventId={event.id}
          defaultDate={values.date}
          recurring={Boolean(event.recurringEventId)}
          onDone={() => setEditing(false)}
        />
      </li>
    );
  }

  return (
    <li className="group flex items-start gap-3">
      <span className="tnum w-[4.5rem] shrink-0 pt-0.5 text-xs text-muted-foreground">
        {timeLabel(event, tz)}
      </span>

      <div className="min-w-0 flex-1">
        <p className="text-sm leading-snug font-medium">{event.title}</p>

        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
          {event.location && (
            <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
              <MapPin className="size-3 shrink-0" />
              {event.location}
            </span>
          )}
          {event.recurringEventId && (
            <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
              <Repeat className="size-3 shrink-0" />
              recurring
            </span>
          )}
          {showCalendarName && <Badge tone="outline">{event.calendarName}</Badge>}
        </div>

        {!compact && event.description && (
          <p className="mt-1 text-xs whitespace-pre-line text-muted-foreground">
            {event.description}
          </p>
        )}

        {error && <p className="mt-1 text-xs text-destructive">{error}</p>}
      </div>

      {event.writable && (
        <div className="flex shrink-0 gap-0.5 opacity-60 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
          <Button
            size="sm"
            variant="ghost"
            className="size-8 px-0"
            onClick={() => setEditing(true)}
            disabled={pending}
          >
            <Pencil />
            <span className="sr-only">Edit “{event.title}”</span>
          </Button>

          <Button
            size="sm"
            variant="ghost"
            className="size-8 px-0 text-muted-foreground hover:text-destructive"
            disabled={pending}
            onClick={() => {
              const warning = event.recurringEventId
                ? `Delete this occurrence of “${event.title}”? The rest of the series stays.`
                : `Delete “${event.title}” from Google Calendar?`;
              if (!confirm(warning)) return;

              setError(null);
              startTransition(async () => {
                const result = await deleteEventAction(event.calendarId, event.id);
                if (result.error) setError(result.error);
              });
            }}
          >
            <Trash2 />
            <span className="sr-only">Delete “{event.title}”</span>
          </Button>
        </div>
      )}
    </li>
  );
}
