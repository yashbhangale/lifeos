"use client";

import { useState, useTransition } from "react";
import { Check, Pencil, RotateCcw, Trash2 } from "lucide-react";
import {
  completeGoal,
  deleteGoal,
  reopenGoal,
  setGoalProgress,
} from "@/actions/goals";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Slider } from "@/components/ui/input";
import { GoalForm } from "@/components/goals/goal-form";

type Goal = {
  id: string;
  title: string;
  description: string | null;
  category: string;
  targetDate: Date | null;
  status: string;
  progress: number;
};

export function GoalRow({ goal, targetLabel }: { goal: Goal; targetLabel: string | null }) {
  const [editing, setEditing] = useState(false);
  const [pending, startTransition] = useTransition();

  // Local value so dragging feels instant; committed on release.
  const [draft, setDraft] = useState(goal.progress);
  const done = goal.status === "completed";

  function commit() {
    if (draft === goal.progress) return;
    startTransition(async () => {
      await setGoalProgress(goal.id, draft);
    });
  }

  if (editing) {
    return (
      <li className="rounded-lg border border-border bg-card p-4">
        <GoalForm goal={goal} onDone={() => setEditing(false)} />
      </li>
    );
  }

  return (
    <li className="rounded-lg border border-border bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <p className={done ? "font-medium line-through opacity-60" : "font-medium"}>
            {goal.title}
          </p>
          {goal.description && (
            <p className="text-sm text-muted-foreground">{goal.description}</p>
          )}
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <Badge tone="outline">{goal.category}</Badge>
            {targetLabel && <Badge tone="outline">Target {targetLabel}</Badge>}
          </div>
        </div>

        <span className="tnum shrink-0 text-sm font-medium tabular-nums">{draft}%</span>
      </div>

      <div className="mt-3 space-y-2">
        <Progress value={draft} tone={done ? "success" : "default"} />

        {!done && (
          <Slider
            aria-label={`Progress for ${goal.title}`}
            min={0}
            max={100}
            step={1}
            value={draft}
            disabled={pending}
            onChange={(e) => setDraft(Number(e.currentTarget.value))}
            onPointerUp={commit}
            onKeyUp={commit}
            onBlur={commit}
          />
        )}
      </div>

      <div className="mt-3 flex gap-1">
        <Button size="sm" variant="ghost" onClick={() => setEditing(true)} disabled={pending}>
          <Pencil /> Edit
        </Button>

        {done ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={pending}
            onClick={() => startTransition(async () => void (await reopenGoal(goal.id)))}
          >
            <RotateCcw /> Reopen
          </Button>
        ) : (
          <Button
            size="sm"
            variant="ghost"
            disabled={pending}
            onClick={() => startTransition(async () => void (await completeGoal(goal.id)))}
          >
            <Check /> Done
          </Button>
        )}

        <Button
          size="sm"
          variant="ghost"
          className="ml-auto text-muted-foreground hover:text-destructive"
          disabled={pending}
          onClick={() => {
            if (!confirm(`Delete “${goal.title}”?`)) return;
            startTransition(async () => void (await deleteGoal(goal.id)));
          }}
        >
          <Trash2 />
          <span className="sr-only">Delete</span>
        </Button>
      </div>
    </li>
  );
}
