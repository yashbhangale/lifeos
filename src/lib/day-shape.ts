/**
 * Geometry for the dashboard's day rail.
 *
 * Turns today's events into positions along a single horizontal axis: minutes
 * since local midnight, expressed as percentages across a visible window. Every
 * timezone question is answered here, through `lib/date`, so the rail component
 * itself never touches a `Date` — the same rule the rest of the app follows.
 *
 * Deliberately has no `server-only` marker and no database or Google import: the
 * page builds the shape on the server, the rail renders it on the client, and
 * both need to agree on the type.
 */
import { formatTime, isoDate, minutesOfDay } from "@/lib/date";
import type { CalendarEvent } from "@/lib/google/calendar";

const DAY = 1440;

/** The window the rail always shows, so an empty day still looks like a day. */
const WINDOW_FROM = 6 * 60;
const WINDOW_TO = 22 * 60;

/** An event with no end, or a nonsensical one, is drawn as half an hour. */
const ASSUMED_LENGTH = 30;

/** A 15-minute event still has to be a visible mark, not a hairline. */
const MIN_BLOCK_PCT = 1.4;

/** Below this a block is too narrow to hold a legible title. */
const TITLE_PCT = 12;

/**
 * Overlapping events stack into rows. Three is where the rail stops growing and
 * starts sharing the bottom row — past that it would be a calendar, not a rail.
 */
const MAX_LANES = 3;

export type RailBlock = {
  key: string;
  title: string;
  /** Minutes since local midnight, clipped to today. */
  fromMin: number;
  toMin: number;
  startLabel: string;
  /** Empty when the event had no usable end time. */
  endLabel: string;
  leftPct: number;
  widthPct: number;
  lane: number;
  showTitle: boolean;
};

export type DayShape = {
  /** Visible window, in minutes since local midnight. */
  from: number;
  to: number;
  lanes: number;
  blocks: RailBlock[];
  hours: { pct: number; label: string }[];
  allDay: string[];
  /** Night → daylight → night, with dawn and dusk where they actually fall. */
  scrim: string;
  /** Server's reading of the clock, so the first paint is already correct. */
  nowMin: number;
  /** Timed events, and timed plus all-day. */
  timed: number;
  total: number;
};

const floorHour = (m: number) => Math.floor(m / 60) * 60;
const ceilHour = (m: number) => Math.ceil(m / 60) * 60;

type Span = Omit<RailBlock, "leftPct" | "widthPct" | "lane" | "showTitle">;

/** Timed events as clipped, ordered spans of today. All-day events aren't spans. */
function spansOf(events: CalendarEvent[], tz: string, today: string): Span[] {
  const spans: Span[] = [];

  for (const event of events) {
    if (event.allDay || !event.start) continue;

    const startAt = new Date(event.start);
    if (Number.isNaN(startAt.getTime())) continue;

    // An event that began yesterday is clipped to midnight rather than dropped —
    // it's still part of today, and the rail should say so.
    const fromMin = isoDate(tz, startAt) === today ? minutesOfDay(tz, startAt) : 0;

    const endAt = event.end ? new Date(event.end) : null;
    // One nullable value, checked once — no boolean alias for the compiler to
    // reason about.
    const end = endAt && !Number.isNaN(endAt.getTime()) ? endAt : null;

    // Runs past midnight — including an event ending exactly at 00:00, whose end
    // instant belongs to tomorrow — so it fills the rail to the edge.
    let toMin = end
      ? isoDate(tz, end) === today
        ? minutesOfDay(tz, end)
        : DAY
      : fromMin + ASSUMED_LENGTH;

    if (toMin <= fromMin) toMin = Math.min(DAY, fromMin + ASSUMED_LENGTH);

    spans.push({
      // Ids are only unique per calendar, so the key needs both.
      key: `${event.calendarId}:${event.id}`,
      title: event.title,
      fromMin,
      toMin,
      startLabel: formatTime(startAt, tz),
      endLabel: end ? formatTime(end, tz) : "",
    });
  }

  return spans.sort((a, b) => a.fromMin - b.fromMin || a.toMin - b.toMin);
}

export function buildDayShape(
  events: CalendarEvent[],
  tz: string,
  at: Date = new Date(),
): DayShape {
  const today = isoDate(tz, at);
  const nowMin = minutesOfDay(tz, at);

  const allDay = events.filter((e) => e.allDay).map((e) => e.title);
  const spans = spansOf(events, tz, today);

  // Widen the window to hold whatever is actually on the day — a 05:40 flight or
  // a 23:00 finish — and always to hold the current time.
  let from = Math.min(WINDOW_FROM, floorHour(nowMin));
  let to = Math.max(WINDOW_TO, ceilHour(nowMin + 15));

  for (const span of spans) {
    from = Math.min(from, floorHour(span.fromMin));
    to = Math.max(to, ceilHour(span.toMin));
  }

  from = Math.max(0, from);
  to = Math.min(DAY, to);

  const span = Math.max(60, to - from);
  const pct = (min: number) => ((Math.min(to, Math.max(from, min)) - from) / span) * 100;

  // Greedy interval partitioning: the first row whose last event has finished.
  const laneEnds: number[] = [];

  const blocks: RailBlock[] = spans.map((s) => {
    let lane = laneEnds.findIndex((end) => end <= s.fromMin);

    if (lane === -1) {
      if (laneEnds.length < MAX_LANES) {
        lane = laneEnds.push(s.toMin) - 1;
      } else {
        // Out of rows: share the last one rather than grow the rail.
        lane = MAX_LANES - 1;
        laneEnds[lane] = Math.max(laneEnds[lane], s.toMin);
      }
    } else {
      laneEnds[lane] = s.toMin;
    }

    const leftPct = pct(s.fromMin);
    const width = Math.max(MIN_BLOCK_PCT, pct(s.toMin) - leftPct);

    return {
      ...s,
      lane,
      leftPct,
      // Keep the block inside the rail when the minimum width overshoots the end.
      widthPct: Math.min(width, 100 - leftPct),
      showTitle: width >= TITLE_PCT,
    };
  });

  // Every two hours on a short window, every three once the day stretches, so
  // the axis never crowds.
  const step = to - from <= 600 ? 120 : 180;
  const hours: { pct: number; label: string }[] = [];
  for (let m = Math.ceil(from / step) * step; m <= to; m += step) {
    hours.push({ pct: pct(m), label: String(Math.floor(m / 60) % 24).padStart(2, "0") });
  }

  // Dawn and dusk as gradient stops, so the rail reads as a day at a glance:
  // dark at both ends, light through the middle, wherever the window starts.
  const stop = (m: number) => `${pct(m).toFixed(1)}%`;
  const scrim =
    "linear-gradient(90deg," +
    `var(--rail-night) 0%,var(--rail-night) ${stop(5 * 60)},` +
    `var(--rail-day) ${stop(7 * 60 + 10)},var(--rail-day) ${stop(17 * 60 + 55)},` +
    `var(--rail-night) ${stop(20 * 60 + 15)},var(--rail-night) 100%)`;

  return {
    from,
    to,
    lanes: Math.max(1, laneEnds.length),
    blocks,
    hours,
    allDay,
    scrim,
    nowMin,
    timed: spans.length,
    total: spans.length + allDay.length,
  };
}
