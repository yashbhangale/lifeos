import "server-only";
import { z } from "zod";
import { defineTool, revalidate, type Tool } from "@/lib/ai/tools/registry";
import { invalidate } from "@/lib/cache";
import { formatTime, isoDate, isValidISODate, shiftISODate } from "@/lib/date";
import {
  agenda,
  createEvent,
  deleteEvent,
  eventFormValues,
  eventsOnDay,
  todayEvents,
  updateEvent,
  upcomingEvents,
  type CalendarEvent,
  type EventInput,
} from "@/lib/google/calendar";

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const isoDateField = z.string().trim().refine(isValidISODate, "Use a real date as YYYY-MM-DD.");
const timeField = z.string().trim().regex(TIME, "Use 24-hour HH:MM, e.g. 15:00.");

/** Drops every cached calendar day and agenda window — an edit can move an event. */
async function refresh(userId: string): Promise<void> {
  await Promise.all([
    invalidate(`calendar:${userId}`),
    invalidate(`calendar-upcoming:${userId}`),
  ]);
  revalidate("/calendar", "/");
}

/** One event as a line the model can read an id and calendar off. */
function line(event: CalendarEvent, tz: string): string {
  const when = event.allDay
    ? `${event.date} (all day)`
    : `${event.start ? formatTime(new Date(event.start), tz) : "?"}–${
        event.end ? formatTime(new Date(event.end), tz) : "?"
      } on ${event.date ?? (event.start ? isoDate(tz, new Date(event.start)) : "?")}`;

  const where = event.location ? ` @ ${event.location}` : "";
  return `- ${when} — ${event.title}${where}  ·  id=${event.id} calendar=${event.calendarId}`;
}

/**
 * Finds one event by id so an update can merge onto its current values, or a
 * delete can name it. Scans a wide window (about a month back, two months on)
 * around today — far enough for anything a person is likely editing by chat.
 */
async function findEvent(
  userId: string,
  tz: string,
  calendarIds: string,
  eventId: string,
): Promise<CalendarEvent | null> {
  const from = shiftISODate(isoDate(tz), -31);
  const days = await agenda(userId, tz, calendarIds, from, 90);
  for (const day of days) {
    const match = day.events.find((e) => e.id === eventId);
    if (match) return match;
  }
  return null;
}

const list = defineTool({
  spec: {
    name: "list_calendar_events",
    description:
      "List calendar events. Use before updating or deleting an event to get its id and calendar. " +
      "Default range is the week ahead; pass a fromDate to look at a specific day or window.",
    parameters: {
      type: "object",
      properties: {
        range: {
          type: "string",
          enum: ["today", "week"],
          description: "‘today’ for today only, ‘week’ for today plus the next 7 days. Default ‘week’.",
        },
        fromDate: { type: "string", description: "Start date YYYY-MM-DD. Overrides range." },
        days: { type: "number", description: "How many days from fromDate (default 1)." },
      },
    },
  },
  schema: z.object({
    range: z.enum(["today", "week"]).optional(),
    fromDate: isoDateField.optional(),
    days: z.coerce.number().int().min(1).max(31).optional(),
  }),
  async run(user, args) {
    const tz = user.timezone;
    const ids = user.settings.calendarIds;
    let events: CalendarEvent[];

    if (args.fromDate) {
      const days = args.days ?? 1;
      if (days <= 1) {
        events = await eventsOnDay(user.id, tz, ids, args.fromDate);
      } else {
        // agenda() starts the day *after* its anchor, so step the anchor back one.
        const window = await agenda(user.id, tz, ids, shiftISODate(args.fromDate, -1), days);
        events = window.flatMap((d) => d.events);
      }
    } else if (args.range === "today") {
      events = await todayEvents(user.id, tz, ids);
    } else {
      const [today, ahead] = await Promise.all([
        todayEvents(user.id, tz, ids),
        upcomingEvents(user.id, tz, ids, 7),
      ]);
      events = [...today, ...ahead];
    }

    if (events.length === 0) return "No events found in that range.";
    return events
      .slice(0, 40)
      .map((e) => line(e, tz))
      .join("\n");
  },
});

const create = defineTool({
  spec: {
    name: "create_calendar_event",
    description:
      "Create a calendar event. Compute the concrete date (and times, unless all-day) from NOW " +
      "and the user's timezone in the DATA section. Times are 24-hour HH:MM.",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string", description: "Event title." },
        date: { type: "string", description: "Start date YYYY-MM-DD." },
        startTime: { type: "string", description: "Start time HH:MM (24h). Omit for all-day." },
        endTime: { type: "string", description: "End time HH:MM (24h). Omit for all-day." },
        endDate: { type: "string", description: "End date YYYY-MM-DD for multi-day events." },
        allDay: { type: "boolean", description: "True for an all-day event." },
        location: { type: "string" },
        description: { type: "string" },
        calendarId: { type: "string", description: "Calendar id; defaults to the primary calendar." },
      },
      required: ["title", "date"],
    },
  },
  schema: z.object({
    title: z.string().trim().min(1, "The event needs a title.").max(500),
    date: isoDateField,
    startTime: timeField.optional(),
    endTime: timeField.optional(),
    endDate: isoDateField.optional(),
    allDay: z.boolean().optional(),
    location: z.string().trim().max(500).optional(),
    description: z.string().trim().max(8000).optional(),
    calendarId: z.string().trim().min(1).optional(),
  }),
  async run(user, args) {
    const allDay = args.allDay ?? false;
    const startTime = args.startTime ?? "09:00";
    const endTime = args.endTime ?? (args.startTime ? args.startTime : "10:00");

    const input: EventInput = {
      calendarId: args.calendarId ?? "primary",
      title: args.title,
      location: args.location ?? "",
      description: args.description ?? "",
      allDay,
      date: args.date,
      endDate: args.endDate ?? "",
      startTime,
      endTime,
      timeZone: user.timezone,
    };

    await createEvent(user.id, input);
    await refresh(user.id);

    const when = allDay ? `${args.date} (all day)` : `${args.date} ${startTime}–${endTime}`;
    return `Added “${args.title}” on ${when}.`;
  },
});

const update = defineTool({
  spec: {
    name: "update_calendar_event",
    description:
      "Update an existing event. First call list_calendar_events to get its id and calendar. " +
      "Only pass the fields that change; the rest are kept.",
    parameters: {
      type: "object",
      properties: {
        eventId: { type: "string" },
        calendarId: { type: "string", description: "The event's calendar id." },
        title: { type: "string" },
        date: { type: "string", description: "New start date YYYY-MM-DD." },
        startTime: { type: "string", description: "New start time HH:MM (24h)." },
        endTime: { type: "string", description: "New end time HH:MM (24h)." },
        endDate: { type: "string", description: "New end date YYYY-MM-DD." },
        allDay: { type: "boolean" },
        location: { type: "string" },
        description: { type: "string" },
      },
      required: ["eventId", "calendarId"],
    },
  },
  schema: z.object({
    eventId: z.string().trim().min(1),
    calendarId: z.string().trim().min(1),
    title: z.string().trim().min(1).max(500).optional(),
    date: isoDateField.optional(),
    startTime: timeField.optional(),
    endTime: timeField.optional(),
    endDate: isoDateField.optional(),
    allDay: z.boolean().optional(),
    location: z.string().trim().max(500).optional(),
    description: z.string().trim().max(8000).optional(),
  }),
  async run(user, args) {
    const tz = user.timezone;
    const current = await findEvent(user.id, tz, user.settings.calendarIds, args.eventId);
    if (!current) {
      return `Couldn't find an event with id ${args.eventId}. Ask the user to confirm which event, or list events again.`;
    }

    const base = eventFormValues(current, tz);
    const input: EventInput = {
      calendarId: args.calendarId,
      title: args.title ?? base.title,
      location: args.location ?? base.location,
      description: args.description ?? base.description,
      allDay: args.allDay ?? base.allDay,
      date: args.date ?? base.date,
      endDate: args.endDate ?? base.endDate,
      startTime: args.startTime ?? base.startTime,
      endTime: args.endTime ?? base.endTime,
      timeZone: tz,
    };

    await updateEvent(user.id, args.eventId, input);
    await refresh(user.id);
    return `Updated “${input.title}”.`;
  },
});

const remove = defineTool({
  destructive: true,
  spec: {
    name: "delete_calendar_event",
    description:
      "Delete/cancel a calendar event. Only call after the user has explicitly confirmed the deletion. " +
      "Get the id and calendar from list_calendar_events first.",
    parameters: {
      type: "object",
      properties: {
        eventId: { type: "string" },
        calendarId: { type: "string" },
      },
      required: ["eventId", "calendarId"],
    },
  },
  schema: z.object({
    eventId: z.string().trim().min(1),
    calendarId: z.string().trim().min(1),
  }),
  async run(user, args) {
    // Name the event in the confirmation when we can still find it.
    const current = await findEvent(user.id, user.timezone, user.settings.calendarIds, args.eventId);
    await deleteEvent(user.id, args.calendarId, args.eventId);
    await refresh(user.id);
    return current ? `Deleted “${current.title}”.` : "Event deleted.";
  },
});

export const calendarTools: Tool[] = [list, create, update, remove];
