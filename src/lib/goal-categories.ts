/**
 * The goal-category vocabulary, in the order the picker renders it.
 *
 * Deliberately has no `server-only` marker and no database or Google import, for
 * the same reason as `lib/metrics.ts`: the goal form is a client component and
 * needs the same list the server does.
 *
 * It specifically cannot live in `actions/goals.ts`. That file is `"use server"`,
 * where every runtime export must be an async function — Next.js replaces the
 * module on the client with a table of server-action references, so a client
 * `import { GOAL_CATEGORIES }` from there yields a proxy object rather than this
 * array, and calling `.map` on it throws.
 */
export const GOAL_CATEGORIES = [
  "career",
  "learning",
  "health",
  "personal",
  "finance",
] as const;
