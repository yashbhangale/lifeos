"use client";

import { useEffect, useState } from "react";
import type { DayShape } from "@/lib/day-shape";
import { cn } from "@/lib/utils";

/** The rail's only fixed measurements, in px. */
const LANE = 22;
const GAP = 4;
const PAD = 4;

/** `in 40m` / `in 2h` / `in 2h 10m` — how far off the next thing is. */
function countdown(minutes: number): string {
  if (minutes <= 1) return "now";
  if (minutes < 60) return `in ${minutes}m`;

  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `in ${hours}h` : `in ${hours}h ${rest}m`;
}

/**
 * Today, drawn.
 *
 * The dashboard's one figure: the day as a band from morning to night, events
 * placed where they actually fall, the hours already spent washed back, and a
 * live line at the current minute. It answers "what does today look like" before
 * a single word is read, and the line under it says what that means right now.
 *
 * Client-side for the clock, which has to move. Every position and label is
 * computed on the server by `buildDayShape`, so the first paint is already
 * correct and hydration has nothing to fix.
 *
 * The band is `aria-hidden`: it restates the Schedule panel, which lists the same
 * events as text. The chips and the caption underneath carry the words.
 */
export function DayRail({
  shape,
  tz,
  available = true,
}: {
  shape: DayShape;
  tz: string;
  /** False when the calendar couldn't be read — an empty rail isn't an empty day. */
  available?: boolean;
}) {
  const [nowMin, setNowMin] = useState(shape.nowMin);

  useEffect(() => {
    const read = () => {
      const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone: tz,
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).formatToParts(new Date());

      const value = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
      // Some engines render midnight as "24" when hour12 is false.
      setNowMin((value("hour") % 24) * 60 + value("minute"));
    };

    read();

    // On the minute, not the second: the line moves 0.1% of the rail in a minute.
    let interval: ReturnType<typeof setInterval>;
    const timeout = setTimeout(
      () => {
        read();
        interval = setInterval(read, 60_000);
      },
      (60 - new Date().getSeconds()) * 1000,
    );

    return () => {
      clearTimeout(timeout);
      clearInterval(interval);
    };
  }, [tz]);

  const span = Math.max(60, shape.to - shape.from);
  const clamped = Math.min(shape.to, Math.max(shape.from, nowMin));
  const nowPct = ((clamped - shape.from) / span) * 100;

  const height = shape.lanes * LANE + (shape.lanes - 1) * GAP + PAD * 2;

  // Recomputed as the clock moves, so the caption rolls from what's on now to
  // what's next without a reload.
  const current = shape.blocks.find((b) => nowMin >= b.fromMin && nowMin < b.toMin) ?? null;
  const next = current ? null : (shape.blocks.find((b) => b.fromMin > nowMin) ?? null);

  return (
    <div className="space-y-2">
      {shape.allDay.length > 0 && (
        <ul className="flex flex-wrap gap-1">
          {shape.allDay.map((title, i) => (
            <li
              key={`${title}-${i}`}
              className="max-w-full truncate rounded border border-area-calendar/30 bg-area-calendar/10 px-1.5 py-0.5 font-mono text-[0.6875rem] text-area-calendar"
            >
              {title}
            </li>
          ))}
        </ul>
      )}

      <div aria-hidden>
        <div
          className="relative overflow-hidden rounded-md border border-border"
          style={{ height, background: shape.scrim }}
        >
          {/* Hours already spent, washed back so the day ahead reads first. */}
          <div
            className="absolute inset-y-0 left-0 bg-background/40"
            style={{ width: `${nowPct}%` }}
          />

          {shape.hours.map((h) => (
            <div
              key={h.label}
              className="absolute inset-y-0 w-px bg-[var(--rail-line)] opacity-40"
              style={{ left: `${h.pct}%` }}
            />
          ))}

          {shape.blocks.map((block, i) => {
            const live = nowMin >= block.fromMin && nowMin < block.toMin;
            const done = block.toMin <= nowMin;

            return (
              <div
                key={block.key}
                className={cn(
                  "rail-block absolute flex items-center overflow-hidden rounded-[3px] px-1.5",
                  "border-l-2 border-area-calendar bg-area-calendar/20",
                  live && "bg-area-calendar/40 ring-1 ring-area-calendar/50",
                  done && "opacity-50",
                )}
                style={{
                  left: `${block.leftPct}%`,
                  width: `${block.widthPct}%`,
                  top: PAD + block.lane * (LANE + GAP),
                  height: LANE,
                  animationDelay: `${180 + i * 45}ms`,
                }}
              >
                {block.showTitle && (
                  <span className="truncate text-[0.6875rem] leading-none font-medium text-foreground/85">
                    {block.title}
                  </span>
                )}
              </div>
            );
          })}

          <div
            className="absolute inset-y-0 z-10 w-px bg-foreground"
            style={{ left: `${nowPct}%` }}
          >
            <span className="absolute -top-px -left-[2.5px] size-[5px] rounded-full bg-foreground" />
            <span className="rail-pulse absolute -top-px -left-[2.5px] size-[5px] rounded-full bg-foreground" />
          </div>
        </div>

        {/* Axis. Ticks centre on the hour, except at the ends where centring would
            hang the label off the rail. */}
        <div className="relative mt-1 h-3">
          {shape.hours.map((h) => (
            <span
              key={h.label}
              className="tnum absolute font-mono text-[0.625rem] text-muted-foreground/60"
              style={{
                left: `${Math.min(h.pct, 100)}%`,
                transform:
                  h.pct < 2 ? "none" : h.pct > 97 ? "translateX(-100%)" : "translateX(-50%)",
              }}
            >
              {h.label}
            </span>
          ))}
        </div>
      </div>

      <p className="flex items-baseline gap-2 text-sm">
        {!available ? (
          <span className="text-muted-foreground">Calendar unavailable right now.</span>
        ) : current ? (
          <>
            <span className="shrink-0 font-mono text-[0.6875rem] tracking-[0.1em] text-area-calendar uppercase">
              Now
            </span>
            <span className="min-w-0 flex-1 truncate font-medium">{current.title}</span>
            {current.endLabel && (
              <span className="tnum shrink-0 font-mono text-xs text-muted-foreground">
                to {current.endLabel}
              </span>
            )}
          </>
        ) : next ? (
          <>
            <span className="shrink-0 font-mono text-[0.6875rem] tracking-[0.1em] text-muted-foreground uppercase">
              Next
            </span>
            <span className="min-w-0 flex-1 truncate font-medium">{next.title}</span>
            <span className="tnum shrink-0 font-mono text-xs text-muted-foreground">
              {next.startLabel} · {countdown(next.fromMin - nowMin)}
            </span>
          </>
        ) : shape.timed > 0 ? (
          <span className="text-muted-foreground">Nothing left on the calendar today.</span>
        ) : shape.allDay.length > 0 ? (
          <span className="text-muted-foreground">All-day items only today.</span>
        ) : (
          <span className="text-muted-foreground">Nothing scheduled. The day is yours.</span>
        )}
      </p>
    </div>
  );
}
