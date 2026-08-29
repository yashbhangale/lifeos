import "server-only";
import { db } from "@/lib/db";
import { GoogleAuthError, refreshAccessToken } from "@/lib/google/oauth";

/**
 * One authenticated fetch wrapper for every Google REST call in the app.
 * Handles token refresh, a single 401 retry, and rate limits.
 */

const REFRESH_SKEW_MS = 60_000; // refresh a minute early rather than racing expiry

/** Returns a valid access token, refreshing and persisting if needed. */
export async function getAccessToken(userId: string): Promise<string> {
  const account = await db.account.findUnique({ where: { userId } });
  if (!account) {
    throw new GoogleAuthError("No Google account connected.");
  }

  if (account.expiresAt.getTime() - REFRESH_SKEW_MS > Date.now()) {
    return account.accessToken;
  }

  const refreshed = await refreshAccessToken(account.refreshToken);

  await db.account.update({
    where: { userId },
    data: {
      accessToken: refreshed.accessToken,
      refreshToken: refreshed.refreshToken ?? account.refreshToken,
      expiresAt: refreshed.expiresAt,
      // A refresh response may omit `scope`; don't clobber what we know.
      scope: refreshed.scope || account.scope,
    },
  });

  return refreshed.accessToken;
}

/** Raised for transport/API failures so callers can degrade one card, not the page. */
export class GoogleApiError extends Error {
  readonly status: number;
  /**
   * Google's own error reason where we recognise it — currently only
   * `SERVICE_DISABLED`. Lets a caller replace the generic message with advice
   * naming the API *it* needs, instead of matching on message text.
   */
  readonly code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = "GoogleApiError";
    this.status = status;
    this.code = code;
  }
}

/**
 * One authenticated request against a Google REST endpoint — GET, POST, PATCH
 * or DELETE — returning the successful `Response` untouched.
 *
 * Token refresh, the single 401 retry and the mapping of Google's error shapes
 * onto our own all live here; `googleFetch` and `googleFetchText` differ only in
 * how they read the body.
 *
 * `forceRefresh` is used internally for the one retry after a 401 — Google
 * occasionally rejects a token that our clock still considers valid.
 */
async function send(
  userId: string,
  url: string,
  init: RequestInit = {},
  forceRefresh = false,
): Promise<Response> {
  if (forceRefresh) {
    // Expire our copy so getAccessToken is guaranteed to refresh.
    await db.account.update({ where: { userId }, data: { expiresAt: new Date(0) } });
  }

  const token = await getAccessToken(userId);

  // `Accept` is a default a caller may override — Drive's export endpoint returns
  // plain text, not JSON. `Authorization` is not: it's ours unconditionally.
  const headers = new Headers(init.headers);
  if (!headers.has("Accept")) headers.set("Accept", "application/json");
  headers.set("Authorization", `Bearer ${token}`);

  const res = await fetch(url, { ...init, headers, cache: "no-store" });

  if (res.ok) return res;

  const body = await res.text();

  if (res.status === 401 && !forceRefresh) {
    return send(userId, url, init, true);
  }

  if (res.status === 401) {
    throw new GoogleAuthError("Google rejected our credentials — please reconnect.");
  }

  if (res.status === 403 && body.includes("SERVICE_DISABLED")) {
    throw new GoogleApiError(
      403,
      "This Google API isn't enabled for your Cloud project. Enable it under " +
        "APIs & Services → Library — the app uses Calendar, Tasks, Docs, Drive, " +
        "Fitness and Google Health.",
      "SERVICE_DISABLED",
    );
  }

  // A grant issued before write support shipped reads fine and 403s on write.
  // GoogleAuthError is what renders the "Reconnect Google" link.
  if (
    res.status === 403 &&
    /ACCESS_TOKEN_SCOPE_INSUFFICIENT|insufficientPermissions|Request had insufficient authentication scopes/.test(
      body,
    )
  ) {
    throw new GoogleAuthError(
      "Your Google connection predates editing support — reconnect to grant " +
        "permission to add and edit.",
    );
  }

  if (res.status === 403 && /rateLimitExceeded|userRateLimitExceeded/.test(body)) {
    throw new GoogleApiError(403, "Google rate limit hit — try again in a moment.");
  }

  if (res.status === 429) {
    throw new GoogleApiError(429, "Too many requests to Google — try again shortly.");
  }

  if (res.status === 404) {
    throw new GoogleApiError(
      404,
      "Not found. Check the document/spreadsheet ID in Settings, and that this " +
        "Google account can open it.",
    );
  }

  throw new GoogleApiError(res.status, `Google API error ${res.status}: ${body.slice(0, 300)}`);
}

/**
 * A Google REST call whose response is JSON. The common case.
 *
 * `forceRefresh` skips the stored access token and mints a fresh one first. The
 * 401 retry inside `send` does this on its own, so callers rarely need it.
 */
export async function googleFetch<T>(
  userId: string,
  url: string,
  init: RequestInit = {},
  forceRefresh = false,
): Promise<T> {
  const res = await send(userId, url, init, forceRefresh);
  // DELETE returns 204 with an empty body on both Tasks and Calendar, and
  // res.json() throws on empty input. Callers of a delete ignore the result.
  const text = await res.text();
  return (text ? JSON.parse(text) : {}) as T;
}

/**
 * A Google REST call whose response is *not* JSON.
 *
 * Exists for Drive's `files.export`, which hands back the file itself — the Notes
 * page reads each note's body as `text/plain` that way. `send` still defaults
 * `Accept` to JSON, so pass the one you want in `init.headers`.
 */
export async function googleFetchText(
  userId: string,
  url: string,
  init: RequestInit = {},
): Promise<string> {
  const res = await send(userId, url, init);
  return res.text();
}

/**
 * Wraps a data-source read so one broken integration degrades a single dashboard
 * card instead of blanking the whole page.
 */
export async function safeSource<T>(
  label: string,
  read: () => Promise<T>,
): Promise<{ ok: true; data: T } | { ok: false; error: string; needsReconnect: boolean }> {
  try {
    return { ok: true, data: await read() };
  } catch (err) {
    const needsReconnect = err instanceof GoogleAuthError;
    const message = err instanceof Error ? err.message : `Failed to load ${label}.`;
    if (process.env.NODE_ENV === "development") {
      console.error(`[${label}]`, err);
    }
    return { ok: false, error: message, needsReconnect };
  }
}
