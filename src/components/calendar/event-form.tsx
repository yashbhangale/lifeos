"use client";

import { useActionState, useState } from "react";
import {
  createEventAction,
  updateEventAction,
  type CalendarActionResult,
} from "@/actions/calendar";
import { Button } from "@/components/ui/button";
import { FieldRow, Input, Label, Select, Textarea } from "@/components/ui/input";

export type CalendarOption = { id: string; name: string };

/**
 * Mirrors `EventFormValues` in `lib/google/calendar`, which is `server-only` and
 * so can't be imported here. The server builds the values; this file only reads
 * them.
 */
export type EventFormValues = {
  calendarId: string;
  title: string;
  location: string;
  description: string;
  allDay: boolean;
  date: string;
  endDate: string;
  startTime: string;
  endTime: string;
};

export function EventForm({
  calendars,
  values,
  eventId,
  defaultDate,
  recurring = false,
  onDone,
}: {
  /** Writable calendars only — a read-only one would 403 on submit. */
  calendars: CalendarOption[];
  values?: EventFormValues;
  eventId?: string;
  defaultDate: string;
  recurring?: boolean;
  onDone?: () => void;
}) {
  const editing = Boolean(eventId);
  const action = editing ? updateEventAction : createEventAction;
  const uid = eventId ?? "new";

  // Controlled only so the time fields can hide; everything else is uncontrolled.
  const [allDay, setAllDay] = useState(values?.allDay ?? false);

  const [state, formAction, pending] = useActionState<CalendarActionResult, FormData>(
    async (prev, formData) => {
      const result = await action(prev, formData);
      if (result.ok) onDone?.();
      return result;
    },
    {},
  );

  const date = values?.date ?? defaultDate;

  return (
    <form action={formAction} className="space-y-3">
      {editing && <input type="hidden" name="eventId" value={eventId} />}

      <FieldRow>
        <Label htmlFor={`ev-title-${uid}`}>Title</Label>
        <Input
          id={`ev-title-${uid}`}
          name="title"
          defaultValue={values?.title ?? ""}
          placeholder="Coffee with Sam"
          maxLength={500}
          required
          autoComplete="off"
        />
      </FieldRow>

      <label className="flex cursor-pointer items-center gap-2 text-sm">
        <input
          type="checkbox"
          name="allDay"
          checked={allDay}
          onChange={(e) => setAllDay(e.currentTarget.checked)}
          className="size-4 cursor-pointer accent-foreground"
        />
        All day
      </label>

      <div className="grid grid-cols-2 gap-3">
        <FieldRow>
          <Label htmlFor={`ev-date-${uid}`}>{allDay ? "Start date" : "Date"}</Label>
          <Input id={`ev-date-${uid}`} name="date" type="date" defaultValue={date} required />
        </FieldRow>

        {allDay ? (
          <FieldRow>
            <Label htmlFor={`ev-endDate-${uid}`}>End date</Label>
            <Input
              id={`ev-endDate-${uid}`}
              name="endDate"
              type="date"
              defaultValue={values?.endDate ?? date}
            />
          </FieldRow>
        ) : (
          // Submitted so a timed event ending after midnight still works; for the
          // usual same-day case it just mirrors the start date.
          <input type="hidden" name="endDate" value={values?.endDate ?? date} />
        )}
      </div>

      {!allDay && (
        <div className="grid grid-cols-2 gap-3">
          <FieldRow>
            <Label htmlFor={`ev-start-${uid}`}>Starts</Label>
            <Input
              id={`ev-start-${uid}`}
              name="startTime"
              type="time"
              defaultValue={values?.startTime ?? "09:00"}
              required
            />
          </FieldRow>
          <FieldRow>
            <Label htmlFor={`ev-end-${uid}`}>Ends</Label>
            <Input
              id={`ev-end-${uid}`}
              name="endTime"
              type="time"
              defaultValue={values?.endTime ?? "10:00"}
              required
            />
          </FieldRow>
        </div>
      )}

      <FieldRow>
        <Label htmlFor={`ev-location-${uid}`}>Location</Label>
        <Input
          id={`ev-location-${uid}`}
          name="location"
          defaultValue={values?.location ?? ""}
          placeholder="Optional"
          maxLength={500}
        />
      </FieldRow>

      <FieldRow>
        <Label htmlFor={`ev-description-${uid}`}>Notes</Label>
        <Textarea
          id={`ev-description-${uid}`}
          name="description"
          defaultValue={values?.description ?? ""}
          placeholder="Optional"
          rows={2}
        />
      </FieldRow>

      {editing ? (
        // The calendar can't change on edit: moving an event between calendars is
        // a copy plus a delete, which leaves a duplicate behind if the delete fails.
        <input type="hidden" name="calendarId" value={values?.calendarId ?? ""} />
      ) : (
        <FieldRow>
          <Label htmlFor={`ev-calendar-${uid}`}>Calendar</Label>
          <Select
            id={`ev-calendar-${uid}`}
            name="calendarId"
            defaultValue={values?.calendarId ?? calendars[0]?.id ?? ""}
          >
            {calendars.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </FieldRow>
      )}

      {recurring && (
        <p className="text-xs text-muted-foreground">
          This is one occurrence of a repeating event. Saving changes only this occurrence — the
          rest of the series is left alone.
        </p>
      )}

      {state.error && <p className="text-sm text-destructive">{state.error}</p>}

      <div className="flex gap-2 pt-1">
        <Button type="submit" disabled={pending || calendars.length === 0}>
          {pending ? "Saving…" : editing ? "Save changes" : "Add event"}
        </Button>
        {onDone && (
          <Button type="button" variant="ghost" onClick={onDone} disabled={pending}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}
