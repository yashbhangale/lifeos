import "server-only";
import { db } from "@/lib/db";
import { cacheKey, cached, peek, put, TTL } from "@/lib/cache";
import { GoogleApiError, googleFetch } from "@/lib/google/client";
import { GoogleAuthError, grantedApis } from "@/lib/google/oauth";
import { isoDate, noonOnDate, shiftISODate, startOfDay } from "@/lib/date";
import { METRIC_UNITS } from "@/lib/metrics";

/**
 * Reads health data straight out of Google — no spreadsheet, no phone
 * automation, no typing.
 *
 * Two APIs, because it isn't knowable from the outside which one your account
 * actually has data in:
 *
 * - **Fitness API** (`fitness/v1`) — the classic Google Fit REST surface. Closed
 *   to *new* Cloud projects since 2024, so whether it works depends on whether
 *   yours can enable it. If the Fit app has been counting your steps, this is
 *   where they are.
 * - **Google Health API** (`health.googleapis.com/v4`) — the current one, and
 *   the successor to the Fitbit Web API. Documented for Fitbit and Pixel Watch
 *   hardware, but its `google-sources` data family is described as including
 *   manual logs and Health Connect, so it's worth asking.
 *
 * Each is tried independently and reports its own outcome, so "nothing appeared"
 * always comes with a reason attached rather than an empty page.
 */

/** Separate sources, so neither API overwrites the other — or your typed entries. */
export const FIT_SOURCE = "google_fit";
export const HEALTH_API_SOURCE = "google_health";

/** One metric on one local day, already converted to the dashboard's units. */
type Daily = { date: string; metric: string; value: number };

export type SyncReport = {
  api: "fit" | "health";
  label: string;
  written: number;
  metrics: string[];
  error?: string;
};

const pad = (n: number) => String(n).padStart(2, "0");

// ─── Google Fitness API ──────────────────────────────────────────────────────

const FIT_BASE = "https://www.googleapis.com/fitness/v1/users/me";

type FitSpec = {
  metric: string;
  dataTypeName: string;
  /**
   * `sum` — the bucket arrives pre-totalled (steps, distance, calories).
   * `mean` — the bucket is a summary point whose values are [average, max, min],
   *   so averaging the first value of each point is the number we want.
   */
  reduce: "sum" | "mean";
  scale?: number;
};

const FIT_SPECS: readonly FitSpec[] = [
  { metric: "steps", dataTypeName: "com.google.step_count.delta", reduce: "sum" },
  // Fit reports metres; the dashboard's unit for distance is km.
  { metric: "distance", dataTypeName: "com.google.distance.delta", reduce: "sum", scale: 0.001 },
  { metric: "active_minutes", dataTypeName: "com.google.active_minutes", reduce: "sum" },
  { metric: "calories", dataTypeName: "com.google.calories.expended", reduce: "sum" },
  { metric: "heart_rate", dataTypeName: "com.google.heart_rate.bpm", reduce: "mean" },
  { metric: "weight", dataTypeName: "com.google.weight", reduce: "mean" },
];

type FitPoint = { value?: { intVal?: number; fpVal?: number }[] };
type FitBucket = { startTimeMillis?: string; dataset?: { point?: FitPoint[] }[] };

function fitPointValue(point: FitPoint): number | null {
  const first = point.value?.[0];
  if (!first) return null;
  const raw = first.intVal ?? first.fpVal;
  return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
}

async function fitAggregate(
  userId: string,
  spec: FitSpec,
  tz: string,
  startMs: number,
  endMs: number,
): Promise<Daily[]> {
  const res = await googleFetch<{ bucket?: FitBucket[] }>(
    userId,
    `${FIT_BASE}/dataset:aggregate`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        aggregateBy: [{ dataTypeName: spec.dataTypeName }],
        // `period` with a timezone, not `durationMillis: 86400000`: fixed 24h
        // buckets started at local midnight drift an hour at every DST change
        // and then start naming the wrong day.
        bucketByTime: { period: { type: "day", value: 1, timeZoneId: tz } },
        startTimeMillis: String(startMs),
        endTimeMillis: String(endMs),
      }),
    },
  );

  const out: Daily[] = [];

  for (const bucket of res.bucket ?? []) {
    const startedAt = Number(bucket.startTimeMillis);
    if (!Number.isFinite(startedAt)) continue;

    const values = (bucket.dataset ?? [])
      .flatMap((d) => d.point ?? [])
      .map(fitPointValue)
      .filter((v): v is number => v !== null);

    if (values.length === 0) continue;

    const total = values.reduce((a, b) => a + b, 0);
    const value = (spec.reduce === "sum" ? total : total / values.length) * (spec.scale ?? 1);

    // Fit returns a bucket for every day in the range, zero-filled. A zero-step
    // day is indistinguishable from a day you left your phone at home, and
    // storing it would drag every average down and flatten the charts.
    if (!(value > 0)) continue;

    out.push({ date: isoDate(tz, new Date(startedAt)), metric: spec.metric, value });
  }

  return out;
}

/** Fit's sleep lives in sessions, not in any aggregatable data type. */
const SLEEP_ACTIVITY_TYPE = 72;

async function fitSleep(
  userId: string,
  tz: string,
  startMs: number,
  endMs: number,
): Promise<Daily[]> {
  type FitSession = { startTimeMillis?: string; endTimeMillis?: string; activityType?: number };

  const params = new URLSearchParams({
    startTime: new Date(startMs).toISOString(),
    endTime: new Date(endMs).toISOString(),
    activityType: String(SLEEP_ACTIVITY_TYPE),
  });

  const res = await googleFetch<{ session?: FitSession[] }>(
    userId,
    `${FIT_BASE}/sessions?${params.toString()}`,
  );

  const hoursByDay = new Map<string, number>();

  for (const session of res.session ?? []) {
    // The query param is a filter, but sub-stage sessions (light/deep/REM) share
    // the window and would double-count if any slipped through.
    if (session.activityType !== SLEEP_ACTIVITY_TYPE) continue;

    const from = Number(session.startTimeMillis);
    const to = Number(session.endTimeMillis);
    if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) continue;

    // Credited to the day you woke up, which is where Fit and every sleep
    // tracker put it — "last night's sleep" belongs to this morning.
    const date = isoDate(tz, new Date(to));
    hoursByDay.set(date, (hoursByDay.get(date) ?? 0) + (to - from) / 3_600_000);
  }

  return [...hoursByDay].map(([date, hours]) => ({ date, metric: "sleep", value: hours }));
}

/**
 * Runs every read at once and keeps whatever came back.
 *
 * Per-metric failures are expected and must not be fatal: a data type your
 * account has no source for 400s or 403s, and dropping the other six metrics
 * because `weight` isn't tracked would be absurd. Two failures *are* fatal
 * though, because they mean nothing will ever work: a dead grant, and an API
 * that isn't enabled.
 */
async function gather<T>(reads: Promise<T[]>[]): Promise<T[]> {
  const settled = await Promise.allSettled(reads);

  for (const result of settled) {
    if (result.status !== "rejected") continue;
    const err = result.reason;
    if (err instanceof GoogleAuthError) throw err;
    if (err instanceof GoogleApiError && err.code === "SERVICE_DISABLED") throw err;
    if (err instanceof GoogleApiError && err.status >= 500) throw err;
  }

  return settled.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
}

async function readFit(userId: string, tz: string, days: number): Promise<Daily[]> {
  const end = Date.now();
  const start = startOfDay(tz, new Date(end - (days - 1) * 86_400_000)).getTime();

  // Concurrent, not serial: a full sync is otherwise a dozen sequential
  // round-trips to Google, which is long enough to feel like a hang.
  return gather<Daily>([
    ...FIT_SPECS.map((spec) => fitAggregate(userId, spec, tz, start, end)),
    fitSleep(userId, tz, start, end),
  ]);
}

// ─── Google Health API ───────────────────────────────────────────────────────

const HEALTH_BASE = "https://health.googleapis.com/v4";

type HealthSpec = {
  metric: string;
  dataType: string;
  /** Google caps a single roll-up range per data type. */
  maxDays: number;
  scale?: number;
};

const HEALTH_SPECS: readonly HealthSpec[] = [
  { metric: "steps", dataType: "steps", maxDays: 90 },
  { metric: "distance", dataType: "distance", maxDays: 90, scale: 0.001 },
  { metric: "sleep", dataType: "sleep", maxDays: 90 },
  { metric: "weight", dataType: "weight", maxDays: 90 },
  { metric: "heart_rate", dataType: "heart-rate", maxDays: 14 },
  { metric: "active_minutes", dataType: "active-minutes", maxDays: 14 },
  { metric: "calories", dataType: "total-calories", maxDays: 14 },
];

/**
 * The v4 response schema isn't something we can pin down without a live account
 * that has data, so the reader below is written to *find* the day and the number
 * rather than to assume where they sit — and to hand back a sample of anything
 * it couldn't read, so "no data" and "shape changed" stay distinguishable.
 */

/** Keys that describe *when*, never *what*. Skipped when hunting for a value. */
const TIME_KEYS = new Set([
  "startTime",
  "endTime",
  "date",
  "time",
  "year",
  "month",
  "day",
  "hours",
  "minutes",
  "seconds",
  "nanos",
  "utcOffset",
  "timeZone",
]);

/** Most-specific first, so `{average, min, max}` yields the average. */
const PREFERRED_VALUE_KEYS = [
  "count",
  "steps",
  "totalSteps",
  "meters",
  "distanceMeters",
  "kilocalories",
  "calories",
  "energyKilocalories",
  "activeMinutes",
  "durationMinutes",
  "kilograms",
  "weightKilograms",
  "beatsPerMinute",
  "bpm",
  "average",
  "averageValue",
  "durationHours",
  "value",
  "total",
  "sum",
];

const keyRank = (key: string) => {
  const i = PREFERRED_VALUE_KEYS.indexOf(key);
  return i < 0 ? PREFERRED_VALUE_KEYS.length : i;
};

function findNumber(node: unknown, depth = 0): number | null {
  if (typeof node === "number") return Number.isFinite(node) ? node : null;
  // Google's JSON mapping encodes int64 as a decimal string.
  if (typeof node === "string") {
    return /^-?\d+(\.\d+)?$/.test(node.trim()) ? Number(node) : null;
  }
  if (node === null || typeof node !== "object" || depth > 4) return null;

  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findNumber(item, depth + 1);
      if (found !== null) return found;
    }
    return null;
  }

  const entries = Object.entries(node as Record<string, unknown>)
    .filter(([k]) => !TIME_KEYS.has(k))
    .sort(([a], [b]) => keyRank(a) - keyRank(b));

  for (const [, v] of entries) {
    const found = findNumber(v, depth + 1);
    if (found !== null) return found;
  }
  return null;
}

function findDate(point: Record<string, unknown>, tz: string): string | null {
  for (const key of ["startTime", "date", "startDateTime", "endTime", "time"]) {
    const raw = point[key];
    if (!raw) continue;

    if (typeof raw === "string") {
      // A bare `YYYY-MM-DD` is already the local calendar date; converting it
      // through a timezone would shift it a day.
      if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
      const at = new Date(raw);
      if (!Number.isNaN(at.getTime())) return isoDate(tz, at);
      continue;
    }

    if (typeof raw === "object") {
      // A CivilDateTime carries no zone — its year/month/day *are* the local day.
      const c = raw as { year?: number; month?: number; day?: number };
      if (c.year && c.month && c.day) return `${c.year}-${pad(c.month)}-${pad(c.day)}`;
    }
  }
  return null;
}

function collectPoints(res: Record<string, unknown>): Record<string, unknown>[] {
  const objects = (v: unknown) =>
    Array.isArray(v)
      ? v.filter((x): x is Record<string, unknown> => typeof x === "object" && x !== null)
      : null;

  for (const key of ["dataPoints", "dataPoint", "points", "dailyRollUps", "rollUps", "buckets"]) {
    const found = objects(res[key]);
    if (found) return found;
  }
  // Unknown envelope key — the first array of objects beats giving up.
  for (const value of Object.values(res)) {
    const found = objects(value);
    if (found?.length) return found;
  }
  return [];
}

const civil = (dateISO: string) => {
  const [year, month, day] = dateISO.split("-").map(Number);
  return { year, month, day, hours: 0, minutes: 0, seconds: 0 };
};

/** `[from, to)` windows of at most `maxDays`, covering `fromISO` up to `toISO`. */
function chunkDates(fromISO: string, toISO: string, maxDays: number): [string, string][] {
  const out: [string, string][] = [];
  let cursor = fromISO;
  // 400 windows is far past any range we ask for; it only stops a bad date from
  // spinning here forever.
  while (cursor < toISO && out.length < 400) {
    const next = shiftISODate(cursor, maxDays);
    out.push([cursor, next < toISO ? next : toISO]);
    cursor = next;
  }
  return out;
}

async function healthRollUp(
  userId: string,
  spec: HealthSpec,
  tz: string,
  fromISO: string,
  toISO: string,
): Promise<{ readings: Daily[]; sample?: string }> {
  const readings: Daily[] = [];
  let unreadable: string | undefined;

  for (const [from, to] of chunkDates(fromISO, toISO, spec.maxDays)) {
    let pageToken: string | undefined;
    let pages = 0;

    do {
      const res = await googleFetch<Record<string, unknown>>(
        userId,
        `${HEALTH_BASE}/users/me/dataTypes/${spec.dataType}/dataPoints:dailyRollUp`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            range: { start: civil(from), end: civil(to) },
            windowSizeDays: 1,
            pageSize: 100,
            // Everything the account has — wearable, phone, or hand-logged.
            dataSourceFamily: "all-sources",
            ...(pageToken ? { pageToken } : {}),
          }),
        },
      );

      const points = collectPoints(res);
      let parsed = 0;

      for (const point of points) {
        const date = findDate(point, tz);
        const raw = findNumber(point);
        if (!date || raw === null) continue;

        const value = raw * (spec.scale ?? 1);
        if (!(value > 0)) continue;

        readings.push({ date, metric: spec.metric, value });
        parsed++;
      }

      // Google sent rows we couldn't interpret. Keep one — that's the difference
      // between "you have no data" and "the response shape moved".
      if (points.length > 0 && parsed === 0 && !unreadable) {
        unreadable = JSON.stringify(points[0]).slice(0, 200);
      }

      pageToken = typeof res.nextPageToken === "string" ? res.nextPageToken : undefined;
    } while (pageToken && ++pages < 20);
  }

  return { readings, sample: unreadable };
}

async function readHealthApi(
  userId: string,
  tz: string,
  days: number,
): Promise<{ readings: Daily[]; sample?: string }> {
  const toISO = shiftISODate(isoDate(tz), 1); // exclusive bound, so today counts
  const fromISO = shiftISODate(toISO, -days);

  const readings: Daily[] = [];
  let sample: string | undefined;

  for (const spec of HEALTH_SPECS) {
    try {
      const result = await healthRollUp(userId, spec, tz, fromISO, toISO);
      readings.push(...result.readings);
      sample ??= result.sample;
    } catch (err) {
      // An unsupported data type 400s or 404s. Skip it; keep the rest.
      if (err instanceof GoogleAuthError) throw err;
      if (err instanceof GoogleApiError && err.code === "SERVICE_DISABLED") throw err;
      if (err instanceof GoogleApiError && err.status >= 500) throw err;
    }
  }

  return { readings, sample };
}

// ─── Persistence ─────────────────────────────────────────────────────────────

/**
 * Writes one source's readings, stamped at local noon.
 *
 * Same idempotency contract as the sheet import and the manual form: the
 * `@@unique([userId, metric, recordedAt, source])` index means re-syncing a day
 * corrects it in place. Later readings for a day win, which is what you want
 * when a sync mid-morning is followed by another at night.
 */
async function persist(
  userId: string,
  source: string,
  tz: string,
  readings: Daily[],
): Promise<number> {
  const byDay = new Map<string, Daily>();
  for (const r of readings) byDay.set(`${r.date}|${r.metric}`, r);

  let written = 0;

  for (const r of byDay.values()) {
    const recordedAt = noonOnDate(tz, r.date);
    if (!recordedAt) continue;

    const unit = METRIC_UNITS[r.metric] ?? "";
    // Two decimals: nobody needs 6.199999999 km, and it keeps the charts' axis
    // labels honest.
    const value = Math.round(r.value * 100) / 100;

    await db.healthMetric.upsert({
      where: {
        userId_metric_recordedAt_source: { userId, metric: r.metric, recordedAt, source },
      },
      create: { userId, metric: r.metric, value, unit, recordedAt, source },
      update: { value, unit },
    });
    written++;
  }

  return written;
}

// ─── Entry point ─────────────────────────────────────────────────────────────

/** Which health APIs the stored Google grant can read. */
export async function healthConnection(userId: string) {
  const account = await db.account.findUnique({ where: { userId }, select: { scope: true } });
  return grantedApis(account?.scope);
}

function describe(err: unknown, label: string, api: "fit" | "health"): string {
  if (err instanceof GoogleAuthError) {
    return `${label}: Google wouldn't accept these permissions. Press “Connect health data” again and make sure every box on the consent screen is ticked.`;
  }
  if (err instanceof GoogleApiError && err.code === "SERVICE_DISABLED") {
    const name = api === "fit" ? "Fitness API" : "Google Health API";
    return `${label}: enable the ${name} under APIs & Services → Library in your Cloud project.`;
  }
  if (err instanceof Error) return `${label}: ${err.message}`;
  return `${label}: sync failed.`;
}

/**
 * Pulls both APIs into SQLite and reports what each one did.
 *
 * 30 days by default: enough to fill the charts and see a trend, short enough
 * that a first sync doesn't sit there for a minute. The Health API's 14-day cap
 * on some data types means this is a handful of requests, not one.
 */
export async function syncGoogleHealth(
  userId: string,
  tz: string,
  days = 30,
): Promise<SyncReport[]> {
  const granted = await healthConnection(userId);
  const reports: SyncReport[] = [];

  const empty = (api: "fit" | "health", label: string): SyncReport => ({
    api,
    label,
    written: 0,
    metrics: [],
  });

  if (granted.fit) {
    const report = empty("fit", "Google Fit");
    try {
      const readings = await readFit(userId, tz, days);
      report.written = await persist(userId, FIT_SOURCE, tz, readings);
      report.metrics = [...new Set(readings.map((r) => r.metric))];
    } catch (err) {
      report.error = describe(err, "Google Fit", "fit");
    }
    reports.push(report);
  }

  if (granted.healthApi) {
    const report = empty("health", "Google Health");
    try {
      const { readings, sample } = await readHealthApi(userId, tz, days);
      report.written = await persist(userId, HEALTH_API_SOURCE, tz, readings);
      report.metrics = [...new Set(readings.map((r) => r.metric))];
      if (report.written === 0 && sample) {
        report.error = `Google Health returned rows this app couldn't read: ${sample}`;
      }
    } catch (err) {
      report.error = describe(err, "Google Health", "health");
    }
    reports.push(report);
  }

  return reports;
}

/**
 * Keeps the dashboard current without anyone pressing anything.
 *
 * Called from the Health page and the home dashboard. The cache entry is used as
 * a timer, not as data: a successful *or* failed run writes it, so a broken grant
 * doesn't mean a dozen doomed Google requests on every render. `TTL.healthSync`
 * is hours, so the cost lands once or twice a day; the Sync button bypasses this
 * entirely for anyone who wants it now.
 */
export async function autoSyncHealth(userId: string, tz: string): Promise<void> {
  const granted = await healthConnection(userId);
  if (!granted.fit && !granted.healthApi) return;

  try {
    await cached(cacheKey.healthSync(userId), TTL.healthSync, async () => {
      const reports = await syncGoogleHealth(userId, tz);
      // Stored purely so `peek` can tell the page when the last pull happened.
      return { at: new Date().toISOString(), written: reports.reduce((n, r) => n + r.written, 0) };
    });
  } catch (err) {
    // This runs during a render. A refused token or a Google outage must not turn
    // the Health page into an error page — the readings already in SQLite are
    // still worth showing, and the Sync button reports the real reason.
    if (process.env.NODE_ENV === "development") {
      console.error("[auto sync health]", err);
    }
  }
}

/** When the background sync last ran, for the "up to date" line on the page. */
export async function lastAutoSync(userId: string): Promise<string | null> {
  const marker = await peek<{ at?: string }>(cacheKey.healthSync(userId));
  return marker?.at ?? null;
}

/**
 * Resets the background-sync timer after a manual sync.
 *
 * Without this, pressing Sync would leave the marker untouched: the page would
 * still say "synced three hours ago", and the next render would go straight back
 * to Google for data it had just fetched.
 */
export async function markHealthSynced(userId: string, written: number): Promise<void> {
  await put(cacheKey.healthSync(userId), TTL.healthSync, {
    at: new Date().toISOString(),
    written,
  });
}
