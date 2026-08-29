"use client";

import Link from "next/link";
import { useEffect } from "react";
import { Button } from "@/components/ui/button";

/**
 * Last-resort boundary for the authenticated pages. Individual data sources
 * already degrade to a single broken card, so reaching this means something
 * unexpected threw during render — a bad settings value, a database problem.
 *
 * `reset()` re-renders the segment, which is usually enough for a transient
 * failure; the link out covers the case where it isn't.
 */
export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    // The browser only receives a digest in production; the message stays server-side.
    console.error(error);
  }, [error]);

  return (
    <div className="space-y-4 py-8">
      <div className="space-y-1.5">
        <h1 className="text-2xl font-semibold tracking-tight">Something broke</h1>
        <p className="text-sm text-muted-foreground">
          This page failed to render. The server log has the details.
        </p>
        {error.digest && (
          <p className="text-xs text-muted-foreground">
            Reference <code className="tnum">{error.digest}</code>
          </p>
        )}
      </div>

      <div className="flex items-center gap-4">
        <Button onClick={reset}>Try again</Button>
        {/* A link, not a Button — this primitive has no `asChild`, and an anchor
            inside a button is invalid markup. */}
        <Link href="/" className="text-sm text-muted-foreground underline underline-offset-4">
          Go home
        </Link>
      </div>
    </div>
  );
}
