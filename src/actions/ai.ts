"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { loadDashboard } from "@/lib/dashboard";
import { generateInsight } from "@/lib/ai/insight";

export type InsightResult = { text?: string; error?: string };

/**
 * Generates today's insight on demand.
 *
 * Deliberately not called during dashboard render: the spec says not to produce
 * a big AI report on every load, and an AI round-trip inside a Server Component
 * would block first paint.
 */
export async function generateInsightAction(): Promise<InsightResult> {
  const user = await requireUser();

  try {
    const data = await loadDashboard(user);
    const text = await generateInsight(user, data);
    revalidatePath("/");
    return { text };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Couldn't generate an insight." };
  }
}
