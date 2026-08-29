import "server-only";
import { db } from "@/lib/db";

/**
 * Dead-simple TTL cache backed by the SQLite `Cache` table.
 *
 * Purpose: the dashboard reads from four Google APIs. Without this, every page
 * load (and every dev hot-reload) hits Google again — slow, and a fast route to
 * rate limits. Not Redis, deliberately.
 */

export async function cached<T>(
  key: string,
  ttlSeconds: number,
  produce: () => Promise<T>,
): Promise<T> {
  const now = new Date();

  const hit = await db.cache.findUnique({ where: { key } });
  if (hit && hit.expiresAt > now) {
    try {
      return JSON.parse(hit.value) as T;
    } catch {
      // Corrupt entry — fall through and regenerate.
    }
  }

  const value = await produce();
  const expiresAt = new Date(now.getTime() + ttlSeconds * 1000);

  await db.cache.upsert({
    where: { key },
    create: { key, value: JSON.stringify(value), expiresAt },
    update: { value: JSON.stringify(value), expiresAt },
  });

  return value;
}

/**
 * Write an entry outright, replacing whatever was there.
 *
 * `cached()` only writes on a miss, which is wrong for a value that's already
 * been computed by other means — a manual sync, say, whose result should reset
 * the timer the background sync reads.
 */
export async function put<T>(key: string, ttlSeconds: number, value: T): Promise<void> {
  const expiresAt = new Date(Date.now() + ttlSeconds * 1000);
  await db.cache.upsert({
    where: { key },
    create: { key, value: JSON.stringify(value), expiresAt },
    update: { value: JSON.stringify(value), expiresAt },
  });
}

/** Read a cache entry without producing one. */
export async function peek<T>(key: string): Promise<T | null> {
  const hit = await db.cache.findUnique({ where: { key } });
  if (!hit || hit.expiresAt <= new Date()) return null;
  try {
    return JSON.parse(hit.value) as T;
  } catch {
    return null;
  }
}

/** Drop cache entries whose key starts with `prefix` — used by manual refresh. */
export async function invalidate(prefix: string): Promise<void> {
  await db.cache.deleteMany({ where: { key: { startsWith: prefix } } });
}

/** Opportunistic cleanup of expired rows. */
export async function pruneExpired(): Promise<void> {
  await db.cache.deleteMany({ where: { expiresAt: { lt: new Date() } } });
}

export const cacheKey = {
  calendar: (userId: string, day: string) => `calendar:${userId}:${day}`,
  upcoming: (userId: string) => `calendar-upcoming:${userId}`,
  calendars: (userId: string) => `calendar-list:${userId}`,
  tasks: (userId: string) => `tasks:${userId}`,
  taskLists: (userId: string) => `task-lists:${userId}`,
  journal: (userId: string) => `journal:${userId}`,
  health: (userId: string, day: string) => `health:${userId}:${day}`,
  /** Not a cached value — a "last pulled at" marker for the background sync. */
  healthSync: (userId: string) => `health-sync:${userId}`,
  notes: (userId: string) => `notes:${userId}`,
  /**
   * One note's body text. Listing a Drive folder returns metadata only, so every
   * note costs an extra export request — cached individually to keep a page load
   * at one request in the steady state.
   *
   * `modifiedTime` is in the key on purpose: an edit changes it, so the old entry
   * is simply never read again and there's nothing to invalidate. The `note-body:`
   * prefix is deliberately outside `notes:`, so dropping the list after a write
   * doesn't throw away every body with it.
   */
  noteBody: (userId: string, fileId: string, modifiedTime: string) =>
    `note-body:${userId}:${fileId}:${modifiedTime}`,
  insight: (userId: string, day: string) => `insight:${userId}:${day}`,
};

/** TTLs in seconds. Short enough to feel live, long enough to stay fast. */
export const TTL = {
  calendar: 300,
  tasks: 120,
  journal: 900,
  health: 600,
  notes: 300,
  // Note bodies are keyed by Drive's `modifiedTime`, so a stale one can never be
  // served — an edit produces a different key. This TTL therefore isn't about
  // freshness, only about how long an untouched note's text keeps its row. A day
  // means the common case (reading notes you haven't changed) costs no requests.
  noteBody: 60 * 60 * 24,
  // Google is the source of truth for health, so pulling it more than a few
  // times a day buys nothing — and this one runs during a page render.
  healthSync: 60 * 60 * 3,
  insight: 60 * 60 * 6,
  // Lists of calendars and task lists change once in a blue moon, but they're
  // needed on every render of a create form.
  containers: 1800,
};
