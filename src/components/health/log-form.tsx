"use client";

import { useActionState } from "react";
import { Plus } from "lucide-react";
import { logHealthAction, type LogResult } from "@/actions/health";
import { METRIC_FIELDS } from "@/lib/metrics";
import { Button } from "@/components/ui/button";
import { FieldRow, Input, Label } from "@/components/ui/input";

/**
 * Log today's numbers by hand.
 *
 * Collapsed into a `<details>` rather than always-open: on most visits you're
 * reading the charts, not writing to them, and a seven-field form above the fold
 * would bury them. `<details>` also needs no state and no JavaScript to toggle,
 * which matters when this is the primary entry path on a phone.
 */
export function LogHealthForm({ today }: { today: string }) {
  const [state, formAction, pending] = useActionState<LogResult, FormData>(logHealthAction, {});

  return (
    <details className="rounded-lg border border-input">
      <summary className="cursor-pointer list-none px-4 py-2.5 text-sm font-medium [&::-webkit-details-marker]:hidden">
        <span className="inline-flex items-center gap-2">
          <Plus className="size-4" />
          Log a reading
        </span>
      </summary>

      <form action={formAction} className="space-y-3 border-t border-input px-4 py-3">
        <FieldRow className="max-w-44">
          <Label htmlFor="date">Date</Label>
          {/* `max` stops the picker offering a future day; the action re-checks. */}
          <Input id="date" name="date" type="date" defaultValue={today} max={today} />
        </FieldRow>

        <div className="grid gap-3 sm:grid-cols-2">
          {METRIC_FIELDS.map((f) => (
            <FieldRow key={f.metric}>
              <Label htmlFor={f.metric}>
                {f.label}{" "}
                <span className="font-normal text-muted-foreground">({f.unit})</span>
              </Label>
              <Input
                id={f.metric}
                name={f.metric}
                type="number"
                // `decimal` gives Android a keypad with a point on it; `type`
                // plus `step` keeps non-numeric text out before it's submitted.
                inputMode="decimal"
                step={f.step}
                min="0"
                max="1000000"
                placeholder={f.placeholder}
                autoComplete="off"
              />
            </FieldRow>
          ))}
        </div>

        <div className="flex items-center gap-3 pt-1">
          <Button type="submit" disabled={pending}>
            {pending ? "Saving…" : "Save"}
          </Button>
          {state.error && <p className="text-sm text-destructive">{state.error}</p>}
          {state.ok && state.message && <p className="text-sm text-success">{state.message}</p>}
        </div>

        <p className="text-xs text-muted-foreground">
          Leave a field blank to skip it. Re-logging a day corrects that day rather than
          adding a second reading.
        </p>
      </form>
    </details>
  );
}
