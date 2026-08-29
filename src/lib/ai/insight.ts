import "server-only";
import { cacheKey, peek, TTL } from "@/lib/cache";
import { db } from "@/lib/db";
import { isoDate } from "@/lib/date";
import { getProvider, isAIConfigured } from "@/lib/ai";
import { renderContext, SYSTEM_PROMPT } from "@/lib/ai/context";
import type { DashboardData } from "@/lib/dashboard";
import type { CurrentUser } from "@/lib/auth";

const INSIGHT_PROMPT = `Write ONE short observation about today — two sentences at \
most, under 45 words.

Ground it in something specific from the data: a light or heavy calendar, an \
overdue task, a goal that's close to done, an unusual health number, a missing \
journal entry, a note left in Keep. Mention the specific thing by name.

Plain prose. No greeting, no bullet points, no quotes around it, no advice \
that isn't tied to what's actually there. If today genuinely looks unremarkable, \
say that briefly rather than inventing significance.`;

export type Insight = { text: string; cached: boolean } | null;

/**
 * The dashboard's one-line insight.
 *
 * Cached per user per day so opening the dashboard doesn't bill an API call every
 * time — the spec's "cache the result where practical". Read-only: it never
 * generates on page load. `generateInsight()` (below) does that, triggered
 * explicitly, so a slow AI provider can't slow down the dashboard.
 */
export async function readInsight(user: CurrentUser): Promise<Insight> {
  const key = cacheKey.insight(user.id, isoDate(user.timezone));
  const hit = await peek<string>(key);
  return hit ? { text: hit, cached: true } : null;
}

/** Generates and caches today's insight. Throws so callers can show the reason. */
export async function generateInsight(
  user: CurrentUser,
  data: DashboardData,
): Promise<string> {
  if (!isAIConfigured(user)) {
    throw new Error("AI isn't configured yet — add a provider and API key in Settings.");
  }

  const provider = getProvider(user);
  const context = renderContext(user, data);

  const text = await provider.complete([
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: `DATA:\n${context}\n\n---\n\n${INSIGHT_PROMPT}` },
  ]);

  const clean = text.trim().replace(/^["“]|["”]$/g, "");
  if (!clean) throw new Error("The AI returned an empty response.");

  const key = cacheKey.insight(user.id, isoDate(user.timezone));
  const expiresAt = new Date(Date.now() + TTL.insight * 1000);

  await db.cache.upsert({
    where: { key },
    create: { key, value: JSON.stringify(clean), expiresAt },
    update: { value: JSON.stringify(clean), expiresAt },
  });

  return clean;
}
