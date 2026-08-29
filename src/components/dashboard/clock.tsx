"use client";

import { useEffect, useState } from "react";

/**
 * Live clock. Client-side because a server-rendered time would be frozen at
 * render, and the spec asks the dashboard to show the current time.
 *
 * Rendered from a server-provided initial value so there's no hydration flash.
 */
export function Clock({ initial, timezone }: { initial: string; timezone: string }) {
  const [time, setTime] = useState(initial);

  useEffect(() => {
    const format = () =>
      new Intl.DateTimeFormat("en-GB", {
        timeZone: timezone,
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).format(new Date());

    setTime(format());

    // Tick at the top of each minute rather than every second.
    let interval: ReturnType<typeof setInterval>;
    const timeout = setTimeout(() => {
      setTime(format());
      interval = setInterval(() => setTime(format()), 60_000);
    }, (60 - new Date().getSeconds()) * 1000);

    return () => {
      clearTimeout(timeout);
      clearInterval(interval);
    };
  }, [timezone]);

  return <span className="tnum">{time}</span>;
}
