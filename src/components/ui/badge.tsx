import * as React from "react";
import { cn } from "@/lib/utils";

const tones = {
  default: "bg-secondary text-secondary-foreground",
  outline: "border border-border text-muted-foreground",
  success: "bg-success/15 text-success",
  warning: "bg-warning/15 text-warning",
  destructive: "bg-destructive/15 text-destructive",
} as const;

export function Badge({
  className,
  tone = "default",
  ...props
}: React.ComponentProps<"span"> & { tone?: keyof typeof tones }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium",
        tones[tone],
        className,
      )}
      {...props}
    />
  );
}

/** Consistent "nothing here yet" line. Keeps cards from looking broken. */
export function EmptyState({ children }: { children: React.ReactNode }) {
  return <p className="py-1 text-sm text-muted-foreground">{children}</p>;
}

/** Inline, non-fatal error for a single card whose data source failed. */
export function CardError({
  message,
  needsReconnect = false,
}: {
  message: string;
  needsReconnect?: boolean;
}) {
  return (
    <div className="space-y-2 py-1">
      <p className="text-sm text-destructive">{message}</p>
      {needsReconnect && (
        <a
          href="/api/auth/google"
          className="inline-block text-sm font-medium underline underline-offset-4"
        >
          Reconnect Google
        </a>
      )}
    </div>
  );
}
