"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { createEvent, deleteEvent, updateEvent, type EventInput } from "@/lib/google/calendar";
import { invalidate } from "@/lib/cache";
import { GoogleAuthError } from "@/lib/google/oauth";
import { isValidISODate } from "@/lib/date";

export type CalendarActionResult = { error?: string; ok?: boolean };

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

const eventInput = z
  .object({
    calendarId: z.string().trim().min(1, "Pick a calendar."),
    title: z.string().trim().min(1, "Give the event a title.").max(500, "Title is too long."),
    location: z.string().trim().max(500).optional().default(""),
    description: z.string().trim().max(8000).optional().default(""),
    // Not `coerce` — the string "false" would coerce to true, and readForm
    // already hands this over as a real boolean.
    allDay: z.boolean().default(false),
    date: z.string().trim().refine(isValidISODate, "Pick a valid date."),
    endDate: z.string().trim().optional().default(""),
    startTime: z.string().trim().optional().default("09:00"),
    endTime: z.string().trim().optional().default("10:00"),
  })
  .refine((v) => v.endDate === "" || isValidISODate(v.endDate), {
    message: "That end date isn't a real date.",
    path: ["endDate"],
  })
  .refine((v) => v.allDay || TIME.test(v.startTime), {
    message: "Start time must look like 09:00.",
    path: ["startTime"],
  })
  .refine((v) => v.allDay || TIME.test(v.endTime), {
    message: "End time must look like 10:00.",
    path: ["endTime"],
  })
  .refine(
    (v) => {
      const end = v.endDate || v.date;
      // All-day events may end on their start date (a one-day event); timed ones
      // must actually advance, or Google gets a zero- or negative-length event.
      if (v.allDay) return end >= v.date;
      return `${end}T${v.endTime}` > `${v.date}T${v.startTime}`;
    },
    { message: "The event has to end after it starts.", path: ["endTime"] },
  );

function readForm(formData: FormData) {
  return eventInput.safeParse({
    calendarId: formData.get("calendarId") ?? "",
    title: formData.get("title") ?? "",
    location: formData.get("location") ?? "",
    description: formData.get("description") ?? "",
    // An unchecked checkbox isn't submitted at all, so absence means false.
    allDay: formData.get("allDay") !== null,
    date: formData.get("date") ?? "",
    endDate: formData.get("endDate") ?? "",
    startTime: formData.get("startTime") ?? "09:00",
    endTime: formData.get("endTime") ?? "10:00",
  });
}

/**
 * `invalidate` is a `startsWith` match and `calendar:` does **not** cover
 * `calendar-upcoming:`, so both prefixes have to be cleared by hand — the same
 * pair `refreshAll` clears.
 *
 * Every cached day and agenda window is dropped rather than just the edited
 * day's: an event can be moved to a different date, which changes two days at
 * once, and the cache keys don't record where an event used to be.
 */
async function refresh(userId: string) {
  await Promise.all([
    invalidate(`calendar:${userId}`),
    invalidate(`calendar-upcoming:${userId}`),
  ]);

  revalidatePath("/calendar");
  revalidatePath("/");
}

async function write(
  run: () => Promise<void>,
  userId: string,
  fallback: string,
): Promise<CalendarActionResult> {
  try {
    await run();
  } catch (err) {
    if (err instanceof GoogleAuthError) return { error: err.message };
    return { error: err instanceof Error ? err.message : fallback };
  }

  await refresh(userId);
  return { ok: true };
}

export async function createEventAction(
  _prev: CalendarActionResult,
  formData: FormData,
): Promise<CalendarActionResult> {
  const user = await requireUser();
  const parsed = readForm(formData);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid event." };
  }

  const input: EventInput = { ...parsed.data, timeZone: user.timezone };

  return write(() => createEvent(user.id, input), user.id, "Couldn't create the event.");
}

export async function updateEventAction(
  _prev: CalendarActionResult,
  formData: FormData,
): Promise<CalendarActionResult> {
  const user = await requireUser();
  const eventId = String(formData.get("eventId") ?? "");
  if (!eventId) return { error: "Missing event id." };

  const parsed = readForm(formData);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid event." };
  }

  const input: EventInput = { ...parsed.data, timeZone: user.timezone };

  return write(() => updateEvent(user.id, eventId, input), user.id, "Couldn't save the event.");
}

export async function deleteEventAction(
  calendarId: string,
  eventId: string,
): Promise<CalendarActionResult> {
  const user = await requireUser();
  return write(
    () => deleteEvent(user.id, calendarId, eventId),
    user.id,
    "Couldn't delete the event.",
  );
}
