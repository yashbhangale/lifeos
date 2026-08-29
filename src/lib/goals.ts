import "server-only";
import { db } from "@/lib/db";

export type GoalRecord = {
  id: string;
  title: string;
  description: string | null;
  category: string;
  targetDate: Date | null;
  status: string;
  progress: number;
};

/** Active goals, least-progressed first — those are the ones needing attention. */
export async function activeGoals(userId: string, limit?: number): Promise<GoalRecord[]> {
  return db.goal.findMany({
    where: { userId, status: "active" },
    orderBy: [{ progress: "asc" }, { targetDate: "asc" }, { sortOrder: "asc" }],
    take: limit,
    select: {
      id: true,
      title: true,
      description: true,
      category: true,
      targetDate: true,
      status: true,
      progress: true,
    },
  });
}

export async function completedGoals(userId: string): Promise<GoalRecord[]> {
  return db.goal.findMany({
    where: { userId, status: "completed" },
    orderBy: { updatedAt: "desc" },
    select: {
      id: true,
      title: true,
      description: true,
      category: true,
      targetDate: true,
      status: true,
      progress: true,
    },
  });
}
