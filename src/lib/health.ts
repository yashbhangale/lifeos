import "server-only";
import { db } from "@/lib/db";
import { readRange, parseHealthRows } from "@/lib/google/sheets";
import { labelFor, rank, METRIC_UNITS } from "@/lib/metrics";
import { dayRange, recentRange, isoDate, shiftISODate } from "@/lib/date";

// Re-exported so the Health page and its charts keep one import for everything
// health-related, without reaching past this module into `lib/metrics`.
export { labelFor, formatMetric } from "@/lib/metrics";

export type HealthSummary = {
  metric: string;
  label: string;
  value: number;
  unit: string;
  recordedAt: Date;
};

/**
 * Pulls the configured sheet and upserts into SQLite.
 *
 * The `@@unique([userId, metric, recordedAt, source])` constraint makes this
 * idempotent, so re-importing the same rows is harmless — that's the whole
 * duplicate-handling strategy.
 */
export async function importHealthSheet(
  userId: string,
  spreadsheetId: string,
  range: string,
): Promise<number> {
  const rows = await readRange(userId, spreadsheetId, range);
  const metrics = parseHealthRows(rows);

  if (metrics.length === 0) return 0;

  // Only import the recent tail; a multi-year sheet doesn't need re-importing.
  const cutoff = Date.now() - 120 * 24 * 3_600_000;
  const recent = metrics.filter((m) => m.recordedAt.getTime() >= cutoff);

  for (const m of recent) {
    await db.healthMetric.upsert({
      where: {
        userId_metric_recordedAt_source: {
          userId,
          metric: m.metric,
          recordedAt: m.recordedAt,
          source: "google_sheets",
        },
      },
      create: {
        userId,
        metric: m.metric,
        value: m.value,
        unit: m.unit,
        recordedAt: m.recordedAt,
        source: "google_sheets",
      },
      update: { value: m.value, unit: m.unit },
    });
  }

  return recent.length;
}

/** Latest value per metric for today, falling back to the most recent reading. */
export async function todaySummary(userId: string, tz: string): Promise<HealthSummary[]> {
  const { start, end } = dayRange(tz);

  const today = await db.healthMetric.findMany({
    where: { userId, recordedAt: { gte: start, lt: end } },
    // Every source stamps readings at local noon, so `recordedAt` alone leaves a
    // tie. Breaking it on source descending gives a fixed precedence — `manual`
    // then `google_sheets` then `google_health` then `google_fit` — so what you
    // typed by hand always wins over what an API reported for the same day.
    orderBy: [{ recordedAt: "desc" }, { source: "desc" }],
  });

  const latest = new Map<string, HealthSummary>();

  for (const row of today) {
    if (!latest.has(row.metric)) {
      latest.set(row.metric, {
        metric: row.metric,
        label: labelFor(row.metric),
        value: row.value,
        unit: row.unit,
        recordedAt: row.recordedAt,
      });
    }
  }

  // Nothing logged today yet — show the most recent reading instead of an empty card.
  if (latest.size === 0) {
    const fallback = await db.healthMetric.findMany({
      where: { userId },
      orderBy: [{ recordedAt: "desc" }, { source: "desc" }],
      take: 40,
    });
    for (const row of fallback) {
      if (!latest.has(row.metric)) {
        latest.set(row.metric, {
          metric: row.metric,
          label: labelFor(row.metric),
          value: row.value,
          unit: row.unit,
          recordedAt: row.recordedAt,
        });
      }
    }
  }

  return [...latest.values()].sort((a, b) => rank(a.metric) - rank(b.metric));
}

export type DailySeries = { metric: string; points: { date: string; value: number }[] };

/** Daily totals/averages for the last `days` days — powers the Health page. */
export async function dailySeries(
  userId: string,
  tz: string,
  days = 14,
): Promise<DailySeries[]> {
  const { start, end } = recentRange(tz, days);

  const rows = await db.healthMetric.findMany({
    where: { userId, recordedAt: { gte: start, lt: end } },
    orderBy: { recordedAt: "asc" },
  });

  // metric → day → readings
  const grouped = new Map<string, Map<string, number[]>>();

  for (const row of rows) {
    // Group by the user's local day, not UTC — otherwise a late-evening reading
    // west of UTC lands on tomorrow's bar.
    const day = isoDate(tz, row.recordedAt);
    if (!grouped.has(row.metric)) grouped.set(row.metric, new Map());
    const byDay = grouped.get(row.metric)!;
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day)!.push(row.value);
  }

  // Cumulative metrics get a max (a running step count), rates get a mean.
  const useMax = new Set(["steps", "distance", "active_minutes", "calories"]);

  return [...grouped.entries()]
    .map(([metric, byDay]) => ({
      metric,
      points: [...byDay.entries()]
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([date, values]) => ({
          date,
          value: useMax.has(metric)
            ? Math.max(...values)
            : values.reduce((s, v) => s + v, 0) / values.length,
        })),
    }))
    .sort((a, b) => rank(a.metric) - rank(b.metric));
}

// ─── 30-day breakdown ────────────────────────────────────────────────────────

/**
 * Metrics that accumulate through the day, so a day's figure is a total and the
 * window's figure is a sum. The rest — heart rate, sleep, weight — are readings,
 * where a sum would be meaningless and only the average says anything.
 */
const CUMULATIVE = new Set(["steps", "distance", "active_minutes", "calories"]);

export type DayPoint = {
  date: string;
  value: number;
  /** True when nothing was recorded — a real gap, not a zero. */
  missing: boolean;
};

export type WeekBlock = {
  /** `1` is the most recent seven days. */
  index: number;
  from: string;
  to: string;
  days: number;
  total: number;
  average: number;
};

export type MetricStats = {
  metric: string;
  label: string;
  unit: string;
  /** Today's figure, or null if nothing has come in yet today. */
  today: number | null;
  /** Most recent figure in the window and the day it belongs to. */
  latest: DayPoint | null;
  /** Days in the window that have at least one reading. */
  daysWithData: number;
  /** Sum across the window — null for metrics where a sum means nothing. */
  total: number | null;
  /** Mean over the days that *have* data, never over the zero-filled gaps. */
  average: number;
  best: DayPoint;
  worst: DayPoint;
  /** Last 7 days vs the 7 before, as a percentage. Null if either half is empty. */
  trend: number | null;
  /** One entry per day in the window, oldest first, gaps included. */
  points: DayPoint[];
  /** Seven-day blocks, most recent first. */
  weeks: WeekBlock[];
  sources: string[];
};

export type HealthWindow = {
  days: number;
  from: string;
  to: string;
  /** Days with at least one reading of any metric. */
  activeDays: number;
  /** Readings per source, biggest contributor first. */
  sources: { source: string; label: string; readings: number }[];
  stats: MetricStats[];
};

/** How a stored `source` value is written on screen. */
export function sourceLabel(source: string): string {
  const labels: Record<string, string> = {
    google_fit: "Google Fit",
    google_health: "Google Health",
    google_sheets: "Sheet import",
    manual: "Typed here",
  };
  return labels[source] ?? source.replace(/_/g, " ");
}

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const mean = (values: number[]) => (values.length ? sum(values) / values.length : 0);

/** Mean of the days in `slice` that actually have a reading, or null if none do. */
function meanOver(slice: string[], byDay: Map<string, number>): number | null {
  const values = slice.map((d) => byDay.get(d)).filter((v): v is number => v !== undefined);
  return values.length ? mean(values) : null;
}

function weekBlocks(dayList: string[], byDay: Map<string, number>): WeekBlock[] {
  const blocks: WeekBlock[] = [];

  // Walk backwards from today in sevens, so block 1 is always "this week so far"
  // rather than a calendar week that happens to be two days old.
  for (let offset = 0, index = 1; offset < dayList.length; offset += 7, index++) {
    const slice = dayList.slice(
      Math.max(0, dayList.length - offset - 7),
      dayList.length - offset,
    );
    if (slice.length === 0) break;

    const values = slice.map((d) => byDay.get(d)).filter((v): v is number => v !== undefined);
    if (values.length === 0) continue;

    blocks.push({
      index,
      from: slice[0],
      to: slice[slice.length - 1],
      days: values.length,
      total: sum(values),
      average: mean(values),
    });
  }

  return blocks;
}

/**
 * Everything the Health page shows about the last `days` days, computed in one
 * query.
 *
 * Two deliberate choices worth knowing when reading the numbers:
 *
 * - **Averages ignore gaps.** A day with no reading is a day the phone wasn't
 *   carried, not a day of zero steps, so it doesn't get averaged in. The page
 *   prints how many days each average covers.
 * - **Sources don't add up.** When Fit and the Health API both report a day, the
 *   larger figure wins for cumulative metrics rather than the sum, because they
 *   are two views of the same steps.
 */
export async function metricWindow(
  userId: string,
  tz: string,
  days = 30,
): Promise<HealthWindow> {
  const { start, end } = recentRange(tz, days);

  const rows = await db.healthMetric.findMany({
    where: { userId, recordedAt: { gte: start, lt: end } },
    orderBy: { recordedAt: "asc" },
  });

  const today = isoDate(tz);
  // Oldest → newest, every day present whether or not it has data.
  const dayList = Array.from({ length: days }, (_, i) => shiftISODate(today, i - days + 1));

  type Bucket = { values: number[]; sources: Set<string>; unit: string };
  const grouped = new Map<string, Map<string, Bucket>>();
  const readingsBySource = new Map<string, number>();
  const activeDays = new Set<string>();

  for (const row of rows) {
    // The user's local day, not UTC — otherwise a late-evening reading west of
    // UTC lands on tomorrow.
    const day = isoDate(tz, row.recordedAt);
    activeDays.add(day);
    readingsBySource.set(row.source, (readingsBySource.get(row.source) ?? 0) + 1);

    if (!grouped.has(row.metric)) grouped.set(row.metric, new Map());
    const byDay = grouped.get(row.metric)!;
    if (!byDay.has(day)) {
      byDay.set(day, { values: [], sources: new Set(), unit: row.unit });
    }
    const bucket = byDay.get(day)!;
    bucket.values.push(row.value);
    bucket.sources.add(row.source);
  }

  const stats: MetricStats[] = [];

  for (const [metric, buckets] of grouped) {
    const cumulative = CUMULATIVE.has(metric);

    const byDay = new Map<string, number>();
    const sources = new Set<string>();
    let unit = METRIC_UNITS[metric] ?? "";

    for (const [day, bucket] of buckets) {
      byDay.set(day, cumulative ? Math.max(...bucket.values) : mean(bucket.values));
      for (const s of bucket.sources) sources.add(s);
      if (bucket.unit) unit = bucket.unit;
    }

    const points: DayPoint[] = dayList.map((date) => ({
      date,
      value: byDay.get(date) ?? 0,
      missing: !byDay.has(date),
    }));

    const present = points.filter((p) => !p.missing);
    if (present.length === 0) continue;

    const values = present.map((p) => p.value);
    const recent = meanOver(dayList.slice(-7), byDay);
    const prior = meanOver(dayList.slice(-14, -7), byDay);

    stats.push({
      metric,
      label: labelFor(metric),
      unit,
      today: byDay.get(today) ?? null,
      latest: present[present.length - 1],
      daysWithData: present.length,
      total: cumulative ? sum(values) : null,
      average: mean(values),
      best: present.reduce((a, b) => (b.value > a.value ? b : a)),
      worst: present.reduce((a, b) => (b.value < a.value ? b : a)),
      trend: recent !== null && prior !== null && prior > 0 ? ((recent - prior) / prior) * 100 : null,
      points,
      weeks: weekBlocks(dayList, byDay),
      sources: [...sources].sort(),
    });
  }

  return {
    days,
    from: dayList[0],
    to: dayList[dayList.length - 1],
    activeDays: activeDays.size,
    sources: [...readingsBySource.entries()]
      .map(([source, readings]) => ({ source, label: sourceLabel(source), readings }))
      .sort((a, b) => b.readings - a.readings),
    stats: stats.sort((a, b) => rank(a.metric) - rank(b.metric)),
  };
}
