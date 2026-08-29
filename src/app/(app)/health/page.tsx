import { Minus, TrendingDown, TrendingUp } from "lucide-react";
import { requireUser } from "@/lib/auth";
import {
  metricWindow,
  todaySummary,
  formatMetric,
  sourceLabel,
  type MetricStats,
} from "@/lib/health";
import { autoSyncHealth, healthConnection, lastAutoSync } from "@/lib/google/fit";
import { formatISODateCompact, formatISODateShort, isoDate, relativeDayTime } from "@/lib/date";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, EmptyState } from "@/components/ui/badge";
import { ImportHealthButton } from "@/components/health/import-button";
import { LogHealthForm } from "@/components/health/log-form";
import { HealthSyncPanel } from "@/components/health/sync-panel";
import { MetricBars } from "@/components/health/metric-bars";

export const metadata = { title: "Health · Personal OS" };
export const dynamic = "force-dynamic";

const DAYS = 30;

/** Metrics where a rising trend is an improvement. The rest stay uncoloured. */
const HIGHER_IS_BETTER = new Set(["steps", "distance", "active_minutes", "sleep"]);

/** Errors the OAuth callback can bounce back here after a health consent. */
const consentErrors: Record<string, string> = {
  access_denied: "You cancelled the permission request, so nothing changed.",
  state_mismatch: "Security check failed. Try connecting again.",
  exchange_failed: "Google wouldn't complete the grant. Check the server logs.",
};

export default async function HealthPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const user = await requireUser();
  const tz = user.timezone;

  const [{ error }, connection] = await Promise.all([searchParams, healthConnection(user.id)]);

  // Pulls from Google if the last pull was hours ago, so the page has data on the
  // first visit after signing in without anyone pressing Sync. Cheap on a hit —
  // one indexed row — and it never throws.
  await autoSyncHealth(user.id, tz);

  // Not named `window`: shadowing a DOM global in a file full of JSX invites the
  // wrong kind of confusion.
  const [summary, range, syncedAt] = await Promise.all([
    todaySummary(user.id, tz),
    metricWindow(user.id, tz, DAYS),
    lastAutoSync(user.id),
  ]);

  const consentError = error ? (consentErrors[error] ?? "Connecting failed.") : null;
  const connected = connection.fit || connection.healthApi;
  const synced = syncedAt ? new Date(syncedAt) : null;

  return (
    <div className="space-y-5">
      <header className="space-y-3">
        <div className="flex items-baseline justify-between gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">Health</h1>
          {synced && !Number.isNaN(synced.getTime()) && (
            <span className="shrink-0 text-xs text-muted-foreground">
              synced {relativeDayTime(synced, tz)}
            </span>
          )}
        </div>

        {consentError && (
          <p className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {consentError}
          </p>
        )}

        <HealthSyncPanel connected={connected} />
      </header>

      <Card>
        <CardHeader>
          <CardTitle>Today</CardTitle>
          <span className="text-xs text-muted-foreground">{formatISODateShort(isoDate(tz))}</span>
        </CardHeader>
        <CardContent>
          {summary.length === 0 ? (
            <EmptyState>
              {connected
                ? "Nothing recorded yet. Google has no readings for today — walk about, or add one by hand below."
                : "No readings yet. Connect Google Fit or Google Health above, or add one by hand below."}
            </EmptyState>
          ) : (
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {summary.map((m) => (
                <div key={m.metric} className="rounded-md bg-secondary/50 px-3 py-2.5">
                  <dt className="text-xs text-muted-foreground">{m.label}</dt>
                  <dd className="tnum text-lg leading-tight font-semibold">
                    {formatMetric(m.metric, m.value)}
                    <span className="ml-1 text-xs font-normal text-muted-foreground">{m.unit}</span>
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Last {range.days} days</CardTitle>
          <span className="text-xs text-muted-foreground">
            {formatISODateCompact(range.from)} – {formatISODateCompact(range.to)}
          </span>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-muted-foreground">
            {range.activeDays} of {range.days} days have readings
            {range.stats.length > 0 && ` · ${range.stats.length} metrics tracked`}
          </p>

          {range.sources.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {range.sources.map((s) => (
                <Badge key={s.source} tone="outline">
                  {s.label} · {s.readings}
                </Badge>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {range.stats.length === 0 ? (
        <EmptyState>
          No readings in the last {range.days} days yet. Once Fit or Health returns data, every
          metric gets its own breakdown here.
        </EmptyState>
      ) : (
        range.stats.map((stat) => <MetricCard key={stat.metric} stat={stat} />)
      )}

      <details className="rounded-lg border border-border bg-card">
        <summary className="cursor-pointer list-none px-4 py-3 text-sm font-medium select-none">
          + Add a reading by hand
        </summary>
        <div className="space-y-4 border-t border-border p-4">
          <LogHealthForm today={isoDate(tz)} />
          {user.settings.healthSheetId && <ImportHealthButton />}
        </div>
      </details>

      <p className="text-xs leading-relaxed text-muted-foreground">
        Readings come straight from Google Fit and the Google Health API, refreshed in the
        background a few times a day. Averages skip days with no reading — a day your phone stayed
        home isn&apos;t a day of zero steps. When both APIs report the same day, the higher figure
        is used rather than the sum, since they&apos;re two views of the same activity.
      </p>
    </div>
  );
}

/** One metric, in as much detail as 30 days of readings supports. */
function MetricCard({ stat }: { stat: MetricStats }) {
  const headline = stat.total ?? stat.average;
  const headlineLabel = stat.total !== null ? `total over ${stat.daysWithData} days` : "average";

  return (
    <Card>
      <CardHeader>
        <CardTitle>{stat.label}</CardTitle>
        <Trend stat={stat} />
      </CardHeader>

      <CardContent className="space-y-4">
        <div>
          <p className="tnum text-2xl leading-none font-semibold">
            {formatMetric(stat.metric, headline)}
            <span className="ml-1.5 text-sm font-normal text-muted-foreground">{stat.unit}</span>
          </p>
          <p className="pt-1 text-xs text-muted-foreground">{headlineLabel}</p>
        </div>

        <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-4">
          <Stat label="Today" metric={stat.metric} value={stat.today} unit={stat.unit} />
          <Stat
            label="Daily avg"
            metric={stat.metric}
            value={stat.average}
            unit={stat.unit}
            note={`over ${stat.daysWithData} ${stat.daysWithData === 1 ? "day" : "days"}`}
          />
          <Stat
            label="Best day"
            metric={stat.metric}
            value={stat.best.value}
            unit={stat.unit}
            note={formatISODateCompact(stat.best.date)}
          />
          <Stat
            label="Lowest"
            metric={stat.metric}
            value={stat.worst.value}
            unit={stat.unit}
            note={formatISODateCompact(stat.worst.date)}
          />
        </dl>

        <div className="space-y-1.5">
          <MetricBars metric={stat.metric} points={stat.points} unit={stat.unit} />
          <div className="flex justify-between text-[0.6875rem] text-muted-foreground">
            <span>{formatISODateCompact(stat.points[0].date)}</span>
            <span>{formatISODateCompact(stat.points[stat.points.length - 1].date)}</span>
          </div>
        </div>

        {stat.weeks.length > 1 && (
          <div className="space-y-1">
            <p className="text-xs font-medium text-muted-foreground">Week by week</p>
            <ul className="divide-y divide-border">
              {stat.weeks.map((week) => (
                <li
                  key={week.index}
                  className="flex items-baseline justify-between gap-3 py-1.5 text-sm"
                >
                  <span className="text-muted-foreground">
                    {formatISODateCompact(week.from)} – {formatISODateCompact(week.to)}
                    <span className="pl-1.5 text-[0.6875rem]">
                      {week.days}
                      {week.days === 1 ? " day" : " days"}
                    </span>
                  </span>
                  <span className="tnum shrink-0 font-medium">
                    {formatMetric(stat.metric, stat.total !== null ? week.total : week.average)}
                    <span className="ml-1 text-xs font-normal text-muted-foreground">
                      {stat.unit}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <p className="text-[0.6875rem] text-muted-foreground">
          {stat.latest && `Last reading ${formatISODateCompact(stat.latest.date)}`}
          {stat.sources.length > 0 && ` · from ${stat.sources.map(sourceLabel).join(", ")}`}
        </p>
      </CardContent>
    </Card>
  );
}

function Stat({
  label,
  metric,
  value,
  unit,
  note,
}: {
  label: string;
  metric: string;
  value: number | null;
  unit: string;
  note?: string;
}) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="tnum text-sm font-medium">
        {value === null ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          <>
            {formatMetric(metric, value)}
            <span className="ml-1 text-xs font-normal text-muted-foreground">{unit}</span>
          </>
        )}
      </dd>
      {note && <p className="text-[0.6875rem] text-muted-foreground">{note}</p>}
    </div>
  );
}

/** Last seven days against the seven before. */
function Trend({ stat }: { stat: MetricStats }) {
  if (stat.trend === null) {
    return <span className="shrink-0 text-xs text-muted-foreground">no trend yet</span>;
  }

  const rounded = Math.round(stat.trend);
  const flat = Math.abs(rounded) < 1;
  const Icon = flat ? Minus : rounded > 0 ? TrendingUp : TrendingDown;

  // Only coloured where the direction has an obvious reading — more steps is
  // better, but "more weight" isn't something this app should have an opinion on.
  const good = HIGHER_IS_BETTER.has(stat.metric) && !flat && rounded > 0;

  return (
    <span
      className={`tnum inline-flex shrink-0 items-center gap-1 text-xs ${
        good ? "text-success" : "text-muted-foreground"
      }`}
      title="Last 7 days vs the 7 before"
    >
      <Icon className="size-3.5" />
      {flat ? "steady" : `${rounded > 0 ? "+" : ""}${rounded}% vs prev 7d`}
    </span>
  );
}
