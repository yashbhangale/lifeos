import Link from "next/link";
import {
  Activity,
  CalendarDays,
  CheckSquare,
  NotebookPen,
  Sparkles,
  StickyNote,
  Target,
} from "lucide-react";
import { requireUser } from "@/lib/auth";
import { loadDashboard, type Source } from "@/lib/dashboard";
import { readInsight } from "@/lib/ai/insight";
import { isAIConfigured } from "@/lib/ai";
import { buildDayShape } from "@/lib/day-shape";
import {
  formatDateLong,
  formatISODateShort,
  formatTime,
  isDueToday,
  isoDate,
  isOverdue,
  isValidISODate,
  taskDueLabel,
  greeting,
} from "@/lib/date";
import { formatMetric } from "@/lib/health";
import { CardError, EmptyState } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Clock } from "@/components/dashboard/clock";
import { DayRail } from "@/components/dashboard/day-rail";
import { InsightCard } from "@/components/dashboard/insight";
import { Panel } from "@/components/dashboard/panel";
import { StatStrip, type Stat } from "@/components/dashboard/stat-strip";
import { StepsBars } from "@/components/dashboard/steps-bars";
import { DayNav } from "@/components/calendar/day-nav";
import { EventForm } from "@/components/calendar/event-form";
import { EventList } from "@/components/calendar/event-list";
import { TaskCheckbox } from "@/components/task-checkbox";
import { RefreshButton } from "@/components/refresh-button";
import { ReconnectNotice } from "@/components/reconnect-notice";

export const metadata = { title: "Today · Personal OS" };
// Always fresh: this page is a live view of today.
export const dynamic = "force-dynamic";

/** Renders a panel body, or the source's failure/unconfigured state. */
function SourceBody<T>({
  source,
  hint,
  children,
}: {
  source: Source<T>;
  hint: string;
  children: (data: T) => React.ReactNode;
}) {
  if (source.ok) return <>{children(source.data)}</>;
  if (source.error === null) return <EmptyState>{hint}</EmptyState>;
  return <CardError message={source.error} needsReconnect={source.needsReconnect} />;
}

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ d?: string }>;
}) {
  const user = await requireUser();
  const tz = user.timezone;
  const now = new Date();

  // `?d=` only moves the Schedule panel; everything else on this page is about
  // today. Anything unparseable falls back to today rather than erroring.
  const { d } = await searchParams;
  const today = isoDate(tz);
  const viewing = isValidISODate(d) ? d! : today;

  const [data, insight] = await Promise.all([loadDashboard(user, viewing), readInsight(user)]);

  // Read-only calendars are left out: picking one would fail with a 403.
  const writable = data.calendars
    .filter((c) => c.writable)
    .map((c) => ({ id: c.id, name: c.name }));
  const multiCalendar = data.calendars.length > 1;

  // The rail is always today, even when the Schedule panel is browsing.
  const shape = buildDayShape(data.todayEvents.ok ? data.todayEvents.data : [], tz, now);

  const openTasks = data.tasks.ok ? data.tasks.data : [];
  const overdue = openTasks.filter((t) => t.due && isOverdue(t.due, tz)).length;
  const dueToday = openTasks.filter((t) => t.due && isDueToday(t.due, tz)).length;
  const steps = data.health.find((m) => m.metric === "steps");
  const journalDone = data.journal.ok && data.journal.data.hasToday;

  // Four figures, each linking to the page behind it. The task cell reports the
  // most urgent thing it can: overdue if anything is, otherwise today's load.
  const stats: Stat[] = [
    {
      label: "Events",
      value: data.todayEvents.ok ? String(shape.total) : "—",
      href: "/calendar",
      tone: shape.total === 0 ? "muted" : "plain",
    },
    overdue > 0
      ? { label: "Overdue", value: String(overdue), href: "/tasks", tone: "alert" }
      : {
          label: "Due today",
          value: data.tasks.ok ? String(dueToday) : "—",
          href: "/tasks",
          tone: dueToday === 0 ? "muted" : "plain",
        },
    {
      label: "Steps",
      value: steps ? formatMetric("steps", steps.value) : "—",
      href: "/health",
      tone: steps ? "plain" : "muted",
    },
    {
      label: "Journaled",
      value: data.journal.ok ? (journalDone ? "Yes" : "No") : "—",
      href: "/journal",
      tone: journalDone ? "good" : "muted",
    },
  ];

  return (
    <div data-page="dashboard" className="space-y-4">
      {/* ── Today ──
          The hero: what day it is, what the day looks like, and the four numbers
          that decide whether any panel below is worth reading. */}
      <section className="rise space-y-3" style={{ "--i": 0 } as React.CSSProperties}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="font-mono text-[0.6875rem] tracking-[0.12em] text-muted-foreground uppercase">
              {formatDateLong(now, tz)} ·{" "}
              <Clock initial={formatTime(now, tz)} timezone={tz} />
            </p>
            <h1 className="truncate text-2xl font-semibold tracking-tight sm:text-3xl">
              {greeting(tz, now)}, {user.firstName}
            </h1>
          </div>
          <RefreshButton />
        </div>

        <DayRail shape={shape} tz={tz} available={data.todayEvents.ok} />
      </section>

      <ReconnectNotice />

      <div className="rise" style={{ "--i": 1 } as React.CSSProperties}>
        <StatStrip stats={stats} />
      </div>

      {/* ── Insight ──
          Prose, so it gets no area hue and no panel chrome — the one place on the
          dashboard that's allowed to be a sentence. */}
      <section
        className="rise rounded-xl border border-border bg-card px-4 pt-3.5 pb-3"
        style={{ "--i": 2 } as React.CSSProperties}
      >
        <div className="mb-2 flex items-center gap-2">
          <Sparkles className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={2.2} aria-hidden />
          <h2 className="font-mono text-[0.6875rem] font-medium tracking-[0.14em] text-muted-foreground uppercase">
            Insight
          </h2>
          <Link
            href="/ai"
            className="ml-auto shrink-0 font-mono text-[0.6875rem] tracking-[0.08em] text-muted-foreground uppercase transition-colors hover:text-foreground"
          >
            Ask
          </Link>
        </div>
        <InsightCard initial={insight?.text ?? null} configured={isAIConfigured(user)} />
      </section>

      {/* ── Panels ──
          One column on a phone, in priority order; a three-column bento on a wide
          screen, where Schedule earns the double width. */}
      <div className="grid gap-4 lg:grid-cols-3">
        <Panel
          title="Schedule"
          area="calendar"
          icon={CalendarDays}
          meta={data.calendar.ok ? data.calendar.data.length : null}
          href={data.calendarDate === today ? "/calendar" : `/calendar?d=${data.calendarDate}`}
          index={3}
          className="lg:col-span-2"
        >
          <div className="space-y-3">
            {/* Outside SourceBody on purpose — the day switcher has to keep working
                even when the events themselves failed to load. */}
            <DayNav dateISO={data.calendarDate} todayISO={today} basePath="/" compact />

            <SourceBody source={data.calendar} hint="Calendar isn't connected yet.">
              {(events) =>
                events.length === 0 ? (
                  <EmptyState>
                    {data.calendarDate === today
                      ? "Nothing on the calendar today."
                      : "Nothing scheduled."}
                  </EmptyState>
                ) : (
                  <EventList
                    events={events}
                    tz={tz}
                    calendars={writable}
                    showCalendarName={multiCalendar}
                    className="space-y-2.5"
                  />
                )
              }
            </SourceBody>

            {writable.length > 0 && (
              <details className="border-t border-border pt-3">
                <summary className="cursor-pointer list-none font-mono text-[0.6875rem] tracking-[0.08em] text-muted-foreground uppercase select-none hover:text-foreground">
                  + New event on {formatISODateShort(data.calendarDate)}
                </summary>
                <div className="pt-3">
                  {/* Defaults to the day on screen, not today — the point of the nav. */}
                  <EventForm calendars={writable} defaultDate={data.calendarDate} />
                </div>
              </details>
            )}
          </div>
        </Panel>

        <Panel
          title="Tasks"
          area="tasks"
          icon={CheckSquare}
          meta={data.tasks.ok ? data.tasks.data.length : null}
          href="/tasks"
          hrefLabel="All"
          index={4}
        >
          <SourceBody source={data.tasks} hint="Google Tasks isn't connected yet.">
            {(tasks) =>
              tasks.length === 0 ? (
                <EmptyState>Nothing outstanding. Enjoy it.</EmptyState>
              ) : (
                <ul className="space-y-2">
                  {tasks.slice(0, 6).map((t) => (
                    <li key={t.id}>
                      <TaskCheckbox listId={t.listId} taskId={t.id} title={t.title} />
                      {t.due && (
                        <span
                          className={
                            isOverdue(t.due, tz)
                              ? "ml-6 text-xs text-destructive"
                              : "ml-6 text-xs text-muted-foreground"
                          }
                        >
                          {taskDueLabel(t.due, tz)}
                        </span>
                      )}
                    </li>
                  ))}
                  {tasks.length > 6 && (
                    <li className="pt-0.5 text-xs text-muted-foreground">
                      + {tasks.length - 6} more
                    </li>
                  )}
                </ul>
              )
            }
          </SourceBody>
        </Panel>

        <Panel
          title="Goals"
          area="goals"
          icon={Target}
          meta={data.goals.length || null}
          href="/goals"
          hrefLabel="All"
          index={5}
        >
          {data.goals.length === 0 ? (
            <EmptyState>
              <Link href="/goals" className="underline underline-offset-4">
                Set your first goal
              </Link>
            </EmptyState>
          ) : (
            <ul className="space-y-3">
              {data.goals.map((g) => (
                <li key={g.id} className="space-y-1.5">
                  <div className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="min-w-0 truncate">{g.title}</span>
                    <span className="tnum shrink-0 font-mono text-xs text-muted-foreground">
                      {g.progress}%
                    </span>
                  </div>
                  <Progress value={g.progress} />
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Health" area="health" icon={Activity} href="/health" hrefLabel="More" index={6}>
          {data.health.length === 0 ? (
            <EmptyState>
              <Link href="/health" className="underline underline-offset-4">
                Connect Google Fit or Health
              </Link>{" "}
              to fill this in.
            </EmptyState>
          ) : (
            <div className="space-y-3">
              <ul className="space-y-1.5">
                {data.health.slice(0, 4).map((m) => (
                  <li key={m.metric} className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="text-muted-foreground">{m.label}</span>
                    <span className="tnum font-medium">
                      {formatMetric(m.metric, m.value)}
                      {m.unit !== "count" && (
                        <span className="ml-1 text-xs font-normal text-muted-foreground">
                          {m.unit}
                        </span>
                      )}
                    </span>
                  </li>
                ))}
              </ul>

              {/* Seven days of steps, so today's figure has something to mean. */}
              <StepsBars days={data.stepsWeek} />
            </div>
          )}
        </Panel>

        <Panel
          title="Notes"
          area="notes"
          icon={StickyNote}
          meta={data.notes.length || null}
          href="/notes"
          hrefLabel="All"
          index={7}
        >
          {data.notes.length === 0 ? (
            <EmptyState>
              <Link href="/notes" className="underline underline-offset-4">
                Connect Google Drive
              </Link>{" "}
              to see your notes here.
            </EmptyState>
          ) : (
            <ul className="space-y-2">
              {data.notes.slice(0, 4).map((note) => {
                const preview = note.items.length
                  ? note.items.map((i) => i.text).join(" · ")
                  : note.text.replace(/\s+/g, " ");

                return (
                  <li key={note.id} className="min-w-0 text-sm">
                    <p className="truncate font-medium">{note.title || "(untitled)"}</p>
                    {preview && <p className="truncate text-xs text-muted-foreground">{preview}</p>}
                  </li>
                );
              })}
              {data.notes.length > 4 && (
                <li className="pt-0.5 text-xs text-muted-foreground">
                  + {data.notes.length - 4} more
                </li>
              )}
            </ul>
          )}
        </Panel>

        {/* One line of state, so it spans the grid instead of standing as a box. */}
        <Panel
          title="Journal"
          area="journal"
          icon={NotebookPen}
          href="/journal"
          index={8}
          className="lg:col-span-3"
        >
          <SourceBody source={data.journal} hint="No journal document configured.">
            {(j) => (
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
                {j.hasToday ? (
                  <span className="font-medium text-success">Today&apos;s entry is written.</span>
                ) : (
                  <Link href="/journal" className="font-medium underline underline-offset-4">
                    Write today&apos;s entry
                  </Link>
                )}
                {j.latest && j.latest.date !== today && (
                  <span className="text-muted-foreground">Last wrote {j.latest.heading}.</span>
                )}
                {j.entryCount > 0 && (
                  <span className="tnum ml-auto font-mono text-[0.6875rem] tracking-[0.08em] text-muted-foreground/70 uppercase">
                    {j.entryCount} entries
                  </span>
                )}
              </div>
            )}
          </SourceBody>
        </Panel>
      </div>
    </div>
  );
}
