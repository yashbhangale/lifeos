import "server-only";
import { googleFetch } from "@/lib/google/client";
import {
  dayRange,
  dayRangeForISODate,
  formatTime,
  isoDate,
  nextISODate,
  rfc3339,
  shiftISODate,
} from "@/lib/date";

const BASE = "https://www.googleapis.com/calendar/v3";

export type CalendarEvent = {
  id: string;
  /** Required to address the event on write — a name can't identify a calendar. */
  calendarId: string;
  calendarName: string;
  title: string;
  /** ISO instant, or null for an all-day event. */
  start: string | null;
  end: string | null;
  allDay: boolean;
  /** All-day events carry a plain `YYYY-MM-DD`. */
  date: string | null;
  /** All-day end date, **exclusive**, exactly as Google stores it. */
  endDate: string | null;
  location: string | null;
  description: string | null;
  /** Set when this is one occurrence of a recurring event. */
  recurringEventId: string | null;
  /** False for calendars shared read-only (holidays, someone else's diary). */
  writable: boolean;
};

type RawEvent = {
  id: string;
  status?: string;
  summary?: string;
  description?: string;
  location?: string;
  recurringEventId?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
};

type RawCalendarListEntry = {
  id: string;
  summary?: string;
  primary?: boolean;
  accessRole?: string;
};

export type CalendarInfo = {
  id: string;
  name: string;
  primary: boolean;
  accessRole: string;
  /** Only owner/writer calendars accept event writes; the rest 403. */
  writable: boolean;
};

export async function calendarList(userId: string): Promise<CalendarInfo[]> {
  const res = await googleFetch<{ items?: RawCalendarListEntry[] }>(
    userId,
    `${BASE}/users/me/calendarList?fields=items(id,summary,primary,accessRole)&maxResults=50`,
  );

  return (res.items ?? []).map((item) => ({
    id: item.id,
    name: item.summary ?? item.id,
    primary: Boolean(item.primary),
    accessRole: item.accessRole ?? "reader",
    writable: item.accessRole === "owner" || item.accessRole === "writer",
  }));
}

/** Human-readable names for the calendar IDs we're reading. */
export async function calendarNames(userId: string): Promise<Record<string, string>> {
  const calendars = await calendarList(userId);

  const names: Record<string, string> = {};
  for (const item of calendars) {
    names[item.id] = item.name;
    // `primary` is also a usable calendar ID, so it earns its own entry.
    if (item.primary) names.primary = item.name;
  }
  return names;
}

function normalise(
  raw: RawEvent,
  calendar: { id: string; name: string; writable: boolean },
): CalendarEvent | null {
  if (raw.status === "cancelled") return null;

  const allDay = Boolean(raw.start?.date && !raw.start?.dateTime);

  return {
    id: raw.id,
    calendarId: calendar.id,
    calendarName: calendar.name,
    title: raw.summary?.trim() || "(no title)",
    start: raw.start?.dateTime ?? null,
    end: raw.end?.dateTime ?? null,
    allDay,
    date: raw.start?.date ?? null,
    endDate: raw.end?.date ?? null,
    location: raw.location ?? null,
    description: raw.description?.trim() || null,
    recurringEventId: raw.recurringEventId ?? null,
    writable: calendar.writable,
  };
}

async function fetchWindow(
  userId: string,
  calendar: { id: string; name: string; writable: boolean },
  timeMin: Date,
  timeMax: Date,
  maxResults: number,
): Promise<CalendarEvent[]> {
  const params = new URLSearchParams({
    timeMin: rfc3339(timeMin),
    timeMax: rfc3339(timeMax),
    // Without singleEvents the API returns recurrence *rules* rather than the
    // individual instances, so a daily standup would never appear.
    singleEvents: "true",
    orderBy: "startTime",
    maxResults: String(maxResults),
    fields: "items(id,status,summary,description,location,recurringEventId,start,end)",
  });

  const res = await googleFetch<{ items?: RawEvent[] }>(
    userId,
    `${BASE}/calendars/${encodeURIComponent(calendar.id)}/events?${params}`,
  );

  return (res.items ?? [])
    .map((item) => normalise(item, calendar))
    .filter((e): e is CalendarEvent => e !== null);
}

function sortByStart(events: CalendarEvent[]): CalendarEvent[] {
  return events.sort((a, b) => {
    // All-day events sort to the top of their day.
    if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
    const at = a.start ?? a.date ?? "";
    const bt = b.start ?? b.date ?? "";
    return at.localeCompare(bt);
  });
}

/** Parses the comma-separated `calendarIds` setting. */
function parseCalendarIds(setting: string): string[] {
  const ids = setting
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return ids.length > 0 ? ids : ["primary"];
}

/**
 * The selected calendars, resolved to names and access roles. Falls back to a
 * bare id when the calendar list can't be read, so a calendarList outage
 * degrades the labels rather than the events.
 */
async function selectedCalendars(
  userId: string,
  calendarIdSetting: string,
): Promise<{ id: string; name: string; writable: boolean }[]> {
  const ids = parseCalendarIds(calendarIdSetting);
  const all = await calendarList(userId).catch(() => [] as CalendarInfo[]);
  const byId = new Map(all.map((c) => [c.id, c]));
  const primary = all.find((c) => c.primary);

  return ids.map((id) => {
    const match = byId.get(id) ?? (id === "primary" ? primary : undefined);
    return {
      id,
      name: match?.name ?? id,
      // Assume writable when unknown: a wrong "read-only" would hide the edit
      // controls entirely, while a wrong "writable" surfaces a clear 403.
      writable: match?.writable ?? true,
    };
  });
}

async function eventsBetween(
  userId: string,
  calendarIdSetting: string,
  start: Date,
  end: Date,
  maxResults = 50,
): Promise<CalendarEvent[]> {
  const calendars = await selectedCalendars(userId, calendarIdSetting);

  const perCalendar = await Promise.all(
    calendars.map((calendar) =>
      fetchWindow(userId, calendar, start, end, maxResults).catch(() => [] as CalendarEvent[]),
    ),
  );

  return sortByStart(perCalendar.flat());
}

/** Events on an arbitrary local day, named as `YYYY-MM-DD`. */
export async function eventsOnDay(
  userId: string,
  tz: string,
  calendarIdSetting: string,
  dateISO: string,
): Promise<CalendarEvent[]> {
  const { start, end } = dayRangeForISODate(tz, dateISO);
  return eventsBetween(userId, calendarIdSetting, start, end);
}

export async function todayEvents(
  userId: string,
  tz: string,
  calendarIdSetting: string,
): Promise<CalendarEvent[]> {
  const { start, end } = dayRange(tz);
  return eventsBetween(userId, calendarIdSetting, start, end);
}

export async function upcomingEvents(
  userId: string,
  tz: string,
  calendarIdSetting: string,
  days = 7,
): Promise<CalendarEvent[]> {
  const { end: tomorrow } = dayRange(tz);
  const horizon = new Date(tomorrow.getTime() + days * 24 * 3_600_000);
  return eventsBetween(userId, calendarIdSetting, tomorrow, horizon);
}

export type EventDay = { date: string; events: CalendarEvent[] };

/**
 * `days` consecutive local days starting the day after `fromISO`, each with its
 * own events — the shape the agenda renders. Days with nothing on them are kept,
 * so the list reads as a calendar rather than a filtered feed.
 */
export async function agenda(
  userId: string,
  tz: string,
  calendarIdSetting: string,
  fromISO: string,
  days = 7,
): Promise<EventDay[]> {
  const dates = Array.from({ length: days }, (_, i) => shiftISODate(fromISO, i + 1));

  const { start } = dayRangeForISODate(tz, dates[0]);
  const { end } = dayRangeForISODate(tz, dates[dates.length - 1]);

  // One request per calendar for the whole window, then bucketed locally —
  // cheaper than `days` requests, and the day boundaries are ours to decide.
  const events = await eventsBetween(userId, calendarIdSetting, start, end, 250);

  const buckets = new Map<string, CalendarEvent[]>(dates.map((d) => [d, []]));

  for (const event of events) {
    const key = event.allDay ? event.date : localDateOf(event.start, tz);
    if (key && buckets.has(key)) buckets.get(key)!.push(event);
  }

  return dates.map((date) => ({ date, events: buckets.get(date) ?? [] }));
}

/** The local calendar date an ISO instant falls on. */
function localDateOf(instant: string | null, tz: string): string | null {
  if (!instant) return null;
  const at = new Date(instant);
  if (Number.isNaN(at.getTime())) return null;
  return isoDate(tz, at);
}

export type EventInput = {
  calendarId: string;
  title: string;
  location: string;
  description: string;
  allDay: boolean;
  /** `YYYY-MM-DD` start date. */
  date: string;
  /** `YYYY-MM-DD` end date, **inclusive** as the user thinks of it. */
  endDate: string;
  /** `HH:MM`, ignored when `allDay`. */
  startTime: string;
  endTime: string;
  /** IANA name the naive times should be interpreted in. */
  timeZone: string;
};

/**
 * Builds the `start`/`end` pair Google expects.
 *
 * Timed events send a **naive** local datetime plus an explicit `timeZone`,
 * which the API accepts and which keeps offset arithmetic out of this codebase
 * entirely — `lib/date` stays the only place that reasons about zones.
 *
 * All-day events send bare dates, with `end.date` pushed one day past the last
 * day of the event because Google treats it as exclusive.
 */
function eventTimes(input: EventInput) {
  const endDate = input.endDate || input.date;

  if (input.allDay) {
    return {
      start: { date: input.date },
      end: { date: nextISODate(endDate) },
    };
  }

  return {
    start: { dateTime: `${input.date}T${input.startTime}:00`, timeZone: input.timeZone },
    end: { dateTime: `${endDate}T${input.endTime}:00`, timeZone: input.timeZone },
  };
}

function eventBody(input: EventInput) {
  return {
    summary: input.title,
    location: input.location || null,
    description: input.description || null,
    ...eventTimes(input),
  };
}

export async function createEvent(userId: string, input: EventInput): Promise<void> {
  await googleFetch(
    userId,
    `${BASE}/calendars/${encodeURIComponent(input.calendarId)}/events`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(eventBody(input)),
    },
  );
}

/**
 * Updates one event.
 *
 * For a recurring event this is the id of a single *instance* (we always read
 * with `singleEvents=true`), so the change lands on that occurrence alone and
 * leaves the series intact.
 *
 * PATCH replaces object-valued fields wholesale, so sending `start` as a
 * date-only or dateTime-only object is what lets an event flip between all-day
 * and timed.
 */
export async function updateEvent(
  userId: string,
  eventId: string,
  input: EventInput,
): Promise<void> {
  await googleFetch(
    userId,
    `${BASE}/calendars/${encodeURIComponent(input.calendarId)}/events/${encodeURIComponent(eventId)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(eventBody(input)),
    },
  );
}

export async function deleteEvent(
  userId: string,
  calendarId: string,
  eventId: string,
): Promise<void> {
  await googleFetch(
    userId,
    `${BASE}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`,
    { method: "DELETE" },
  );
}

/** Exactly the fields the edit form needs, all as `<input>`-ready strings. */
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

/**
 * Turns a stored event back into form values.
 *
 * Computed on the server so every timezone conversion stays in `lib/date`, and
 * so the all-day `end.date` is converted back from Google's **exclusive** form
 * to the inclusive last-day a person expects to see in a date picker.
 */
export function eventFormValues(event: CalendarEvent, tz: string): EventFormValues {
  const common = {
    calendarId: event.calendarId,
    title: event.title === "(no title)" ? "" : event.title,
    location: event.location ?? "",
    description: event.description ?? "",
  };

  if (event.allDay) {
    const date = event.date ?? isoDate(tz);
    return {
      ...common,
      allDay: true,
      date,
      endDate: event.endDate ? shiftISODate(event.endDate, -1) : date,
      startTime: "09:00",
      endTime: "10:00",
    };
  }

  const start = event.start ? new Date(event.start) : new Date();
  const end = event.end ? new Date(event.end) : start;

  return {
    ...common,
    allDay: false,
    date: isoDate(tz, start),
    endDate: isoDate(tz, end),
    startTime: formatTime(start, tz),
    endTime: formatTime(end, tz),
  };
}
