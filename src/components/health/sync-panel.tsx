"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { HeartPulse, RefreshCw } from "lucide-react";
import { syncHealthAction } from "@/actions/health";
import { Button } from "@/components/ui/button";

/**
 * Connect-then-sync for the Google health APIs.
 *
 * The connect step is a plain link rather than a button because it's a GET
 * redirect to Google's consent screen — same reasoning as the sign-in page.
 */
export function HealthSyncPanel({ connected }: { connected: boolean }) {
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function run() {
    setMessage(null);
    setError(null);
    startTransition(async () => {
      const result = await syncHealthAction();
      setMessage(result.message ?? null);
      setError(result.error ?? null);
    });
  }

  if (!connected) {
    return (
      <div className="space-y-1.5">
        <Link
          href="/api/auth/google/health"
          prefetch={false}
          className="inline-flex h-9 items-center justify-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 [&_svg]:size-4"
        >
          <HeartPulse />
          Connect health data
        </Link>
        <p className="text-xs leading-relaxed text-muted-foreground">
          Asks Google for read-only access to Fit and the Google Health API. If it
          refuses the whole request, try{" "}
          <Link
            href="/api/auth/google/health?api=fit"
            prefetch={false}
            className="underline underline-offset-4"
          >
            Fit only
          </Link>{" "}
          or{" "}
          <Link
            href="/api/auth/google/health?api=health"
            prefetch={false}
            className="underline underline-offset-4"
          >
            Health only
          </Link>
          .
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={run} disabled={pending}>
          <RefreshCw className={pending ? "animate-spin" : undefined} />
          {pending ? "Syncing…" : "Sync from Google"}
        </Button>
        <Link
          href="/api/auth/google/health"
          prefetch={false}
          className="text-xs text-muted-foreground underline underline-offset-4"
        >
          Re-grant permissions
        </Link>
      </div>
      {message && <p className="text-xs text-muted-foreground">{message}</p>}
      {error && <p className="text-xs leading-relaxed text-destructive">{error}</p>}
    </div>
  );
}
