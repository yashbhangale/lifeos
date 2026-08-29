import { requireUser } from "@/lib/auth";
import { activeGoals, completedGoals } from "@/lib/goals";
import { formatMonthYear } from "@/lib/date";
import { GoalForm } from "@/components/goals/goal-form";
import { GoalRow } from "@/components/goals/goal-row";
import { EmptyState } from "@/components/ui/badge";

export const metadata = { title: "Goals · Personal OS" };

export default async function GoalsPage() {
  const user = await requireUser();
  const [active, done] = await Promise.all([
    activeGoals(user.id),
    completedGoals(user.id),
  ]);

  const label = (d: Date | null) => (d ? formatMonthYear(d, user.timezone) : null);

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Goals</h1>
        <p className="text-sm text-muted-foreground">
          {active.length} active{done.length > 0 && ` · ${done.length} completed`}
        </p>
      </header>

      {/* Native <details> — a collapsible form without a modal library. */}
      <details className="rounded-lg border border-border bg-card">
        <summary className="cursor-pointer list-none px-4 py-3 text-sm font-medium select-none">
          + New goal
        </summary>
        <div className="border-t border-border p-4">
          <GoalForm />
        </div>
      </details>

      <section className="space-y-3">
        {active.length === 0 ? (
          <EmptyState>No active goals yet. Add one above.</EmptyState>
        ) : (
          <ul className="space-y-3">
            {active.map((goal) => (
              <GoalRow key={goal.id} goal={goal} targetLabel={label(goal.targetDate)} />
            ))}
          </ul>
        )}
      </section>

      {done.length > 0 && (
        <details className="space-y-3">
          <summary className="cursor-pointer text-sm font-medium text-muted-foreground select-none">
            Completed ({done.length})
          </summary>
          <ul className="mt-3 space-y-3">
            {done.map((goal) => (
              <GoalRow key={goal.id} goal={goal} targetLabel={label(goal.targetDate)} />
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
