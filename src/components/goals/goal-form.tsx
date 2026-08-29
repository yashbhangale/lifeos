"use client";

import { useActionState } from "react";
import { createGoal, updateGoal, type ActionResult } from "@/actions/goals";
import { GOAL_CATEGORIES } from "@/lib/goal-categories";
import { Button } from "@/components/ui/button";
import { FieldRow, Input, Label, Select, Textarea } from "@/components/ui/input";

type Goal = {
  id: string;
  title: string;
  description: string | null;
  category: string;
  targetDate: Date | null;
  progress: number;
};

/** `YYYY-MM-DD` for <input type="date">, read in UTC to match how we store it. */
function dateInputValue(date: Date | null): string {
  if (!date) return "";
  return date.toISOString().slice(0, 10);
}

export function GoalForm({
  goal,
  onDone,
}: {
  goal?: Goal;
  onDone?: () => void;
}) {
  const editing = Boolean(goal);
  const action = editing ? updateGoal : createGoal;

  const [state, formAction, pending] = useActionState<ActionResult, FormData>(
    async (prev, formData) => {
      const result = await action(prev, formData);
      if (result.ok) onDone?.();
      return result;
    },
    {},
  );

  return (
    <form action={formAction} className="space-y-3">
      {editing && <input type="hidden" name="id" value={goal!.id} />}

      <FieldRow>
        <Label htmlFor={`title-${goal?.id ?? "new"}`}>Title</Label>
        <Input
          id={`title-${goal?.id ?? "new"}`}
          name="title"
          defaultValue={goal?.title ?? ""}
          placeholder="CKA Certification"
          maxLength={120}
          required
        />
      </FieldRow>

      <FieldRow>
        <Label htmlFor={`description-${goal?.id ?? "new"}`}>Description</Label>
        <Textarea
          id={`description-${goal?.id ?? "new"}`}
          name="description"
          defaultValue={goal?.description ?? ""}
          placeholder="Optional — what does done look like?"
          rows={2}
        />
      </FieldRow>

      <div className="grid grid-cols-2 gap-3">
        <FieldRow>
          <Label htmlFor={`category-${goal?.id ?? "new"}`}>Category</Label>
          <Select
            id={`category-${goal?.id ?? "new"}`}
            name="category"
            defaultValue={goal?.category ?? "personal"}
          >
            {GOAL_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c[0].toUpperCase() + c.slice(1)}
              </option>
            ))}
          </Select>
        </FieldRow>

        <FieldRow>
          <Label htmlFor={`targetDate-${goal?.id ?? "new"}`}>Target date</Label>
          <Input
            id={`targetDate-${goal?.id ?? "new"}`}
            name="targetDate"
            type="date"
            defaultValue={dateInputValue(goal?.targetDate ?? null)}
          />
        </FieldRow>
      </div>

      <FieldRow>
        <Label htmlFor={`progress-${goal?.id ?? "new"}`}>Progress (%)</Label>
        <Input
          id={`progress-${goal?.id ?? "new"}`}
          name="progress"
          type="number"
          min={0}
          max={100}
          defaultValue={goal?.progress ?? 0}
          className="tnum"
        />
      </FieldRow>

      {state.error && <p className="text-sm text-destructive">{state.error}</p>}

      <div className="flex gap-2 pt-1">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : editing ? "Save changes" : "Add goal"}
        </Button>
        {onDone && (
          <Button type="button" variant="ghost" onClick={onDone} disabled={pending}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}
