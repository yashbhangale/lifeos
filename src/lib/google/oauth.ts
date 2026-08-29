import "server-only";
import { decodeJwt } from "jose";
import { env } from "@/lib/env";

/**
 * Raw Google OAuth 2.0 flow — no SDK.
 *
 * We need exactly three things from Google's auth server: a consent URL, a code
 * exchange, and a refresh. That's ~60 lines of fetch, versus a ~100 MB
 * `googleapis` dependency or a beta auth framework.
 */

const AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const REVOKE_ENDPOINT = "https://oauth2.googleapis.com/revoke";

/**
 * Identity — `openid` is what makes Google return an `id_token`, which is how the
 * callback knows who just consented.
 */
const IDENTITY_SCOPES = [
  "openid",
  "https://www.googleapis.com/auth/userinfo.email",
  "https://www.googleapis.com/auth/userinfo.profile",
] as const;

/**
 * Notes storage: each note is a Google Doc in a folder this app creates.
 *
 * `drive.file` is *per-file* access — it sees only files created or opened
 * through this app, never the rest of your Drive. That makes it the one Drive
 * scope Google classes as **non-sensitive**, so it needs no verification and,
 * unlike Keep, grants without complaint on a personal Google account.
 *
 * The trade-off is the reason it's safe: a Doc you create by hand inside the
 * notes folder is invisible to us, because we didn't create it. Editing one the
 * app made works fine, which is the case that matters.
 */
export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";

/**
 * What the dashboard can't work without.
 *
 * Several of these are read/write because the app edits the underlying data:
 *
 * - `tasks` — create, edit, complete and delete tasks across your lists.
 * - `calendar.events` — create, edit and delete events. Paired with
 *   `calendar.readonly`, which is what grants `calendarList` (calendar names and
 *   `accessRole`); `calendar.events` alone can't enumerate calendars.
 * - `documents` — create the journal document and append entries to it. The app
 *   only ever *inserts* into the Doc, but the Docs API has no insert-only scope.
 * - `drive.file` — the Notes page. `documents` can create and edit a Doc but has
 *   no way to *list* files, so enumerating your notes needs Drive.
 *
 * All of these are "sensitive" at worst, never "restricted", so an unverified
 * production app can use them without a security assessment.
 */
const CORE_SCOPES = [
  ...IDENTITY_SCOPES,
  "https://www.googleapis.com/auth/calendar.readonly",
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/tasks",
  "https://www.googleapis.com/auth/documents",
  DRIVE_SCOPE,
  "https://www.googleapis.com/auth/spreadsheets.readonly",
] as const;

/** Google Fit's classic REST surface. */
export const FITNESS_SCOPES = [
  "https://www.googleapis.com/auth/fitness.activity.read",
  "https://www.googleapis.com/auth/fitness.heart_rate.read",
  "https://www.googleapis.com/auth/fitness.body.read",
  "https://www.googleapis.com/auth/fitness.sleep.read",
  "https://www.googleapis.com/auth/fitness.location.read",
] as const;

/** The current `health.googleapis.com` API. */
export const HEALTH_API_SCOPES = [
  "https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly",
  "https://www.googleapis.com/auth/googlehealth.sleep.readonly",
  "https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly",
] as const;

/**
 * Google Keep. **Nothing in the app asks for this any more** — Notes is backed by
 * Drive (`DRIVE_SCOPE`). Kept only so a Workspace deployment has a starting point.
 *
 * Read/write: "See, edit, create and permanently delete all your Google Keep
 * data." The read-only variant was never enough, because `notes.create` accepts
 * only this scope.
 *
 * Why it was abandoned: the Keep API is Workspace-only. Google documents exactly
 * two ways to authorize it — domain-wide delegation with a service account, or an
 * OAuth client whose scopes an **administrator** approves for a domain's users.
 * A personal account has neither, so Google never renders the scope and refuses
 * the whole authorization request:
 *
 *     Error 400: invalid_scope
 *     Some requested scopes cannot be shown: [.../auth/keep]
 *
 * Enabling `keep.googleapis.com` in the Cloud project does not change that; the
 * account type is the wall. See `src/lib/google/keep.ts`.
 */
export const KEEP_SCOPES = ["https://www.googleapis.com/auth/keep"] as const;

/** The read-only Keep scope. Unused, and see `KEEP_SCOPES` for why. */
export const KEEP_READONLY_SCOPE = "https://www.googleapis.com/auth/keep.readonly";

/**
 * What sign-in asks for: one consent screen, and no second trip for health.
 *
 * Google rejects an *entire* authorization request if any single scope in it is
 * unknown or ungrantable for your project (`Error 400: invalid_scope`), on its own
 * page before our callback is ever reached. So the rule for this array is narrow:
 * only scopes that are reliably grantable. Fitness and Google Health qualify;
 * `drive.file` is non-sensitive and always qualifies. Keep is the one that never
 * did — it needs a Workspace domain, not just its API enabled — which is why
 * Notes is backed by Drive instead.
 *
 * `/api/auth/google?minimal=1` drops the optional families entirely — the way back
 * in if even these are refused for your Cloud project.
 */
export const GOOGLE_SCOPES = [
  ...CORE_SCOPES,
  ...FITNESS_SCOPES,
  ...HEALTH_API_SCOPES,
] as const;

/** Which health API a targeted re-consent should ask for. */
export type HealthConsent = "fit" | "health" | "both";

function healthScopesFor(which: HealthConsent): string[] {
  if (which === "fit") return [...FITNESS_SCOPES];
  if (which === "health") return [...HEALTH_API_SCOPES];
  return [...FITNESS_SCOPES, ...HEALTH_API_SCOPES];
}

/**
 * The scopes that only writes need. Google never adds scopes to an existing
 * refresh token, so anyone who connected before write support shipped holds a
 * grant that reads fine and fails on every write. Comparing against the stored
 * `Account.scope` lets us say "reconnect" up front instead of surfacing a 403
 * once they've typed out an entry.
 *
 * `drive.file` is in here for the same reason, and it's what prompts existing
 * grants to reconnect for the Drive-backed Notes page. It's safe to include
 * because it's non-sensitive: Google won't withhold it, so the banner it triggers
 * is always dismissible by reconnecting once.
 *
 * Health deliberately isn't in here. Google may legitimately grant a subset of
 * what we ask for, and a banner that can never be dismissed is worse than a
 * feature that says "not connected" on its own page.
 */
const WRITE_SCOPES = [
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/tasks",
  "https://www.googleapis.com/auth/documents",
  DRIVE_SCOPE,
] as const;

const grantedSet = (granted: string | null | undefined) =>
  new Set((granted ?? "").split(/\s+/).filter(Boolean));

/** Write scopes absent from a granted scope string. Empty means good to go. */
export function missingScopes(granted: string | null | undefined): string[] {
  const held = grantedSet(granted);
  return WRITE_SCOPES.filter((scope) => !held.has(scope));
}

/**
 * Which optional integrations the stored grant can actually read. Checked before
 * calling, so a page says "not connected" instead of round-tripping for a 403.
 *
 * `include_granted_scopes=true` means Google may legitimately return a *subset*
 * of what we asked for, so "any of them" rather than "all of them": asking for
 * five Fitness scopes and being granted three is a normal consent-screen outcome.
 *
 * `drive` gates the Notes page. It's one scope covering both reads and writes, so
 * unlike the old Keep pair there's no read-only middle state to represent.
 *
 * `keep`/`keepWrite` are vestigial — nothing asks for those scopes any more.
 */
export function grantedApis(granted: string | null | undefined) {
  const held = grantedSet(granted);
  const keepWrite = held.has(KEEP_SCOPES[0]);
  return {
    fit: FITNESS_SCOPES.some((s) => held.has(s)),
    healthApi: HEALTH_API_SCOPES.some((s) => held.has(s)),
    drive: held.has(DRIVE_SCOPE),
    keep: keepWrite || held.has(KEEP_READONLY_SCOPE),
    keepWrite,
  };
}

/** Thrown when Google has permanently rejected our tokens — user must reconnect. */
export class GoogleAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GoogleAuthError";
  }
}

function buildConsentUrl(state: string, scopes: readonly string[]): string {
  const e = env();
  const params = new URLSearchParams({
    client_id: e.GOOGLE_CLIENT_ID,
    redirect_uri: e.GOOGLE_REDIRECT_URI,
    response_type: "code",
    // Deduped: identity scopes appear in every list we assemble.
    scope: [...new Set(scopes)].join(" "),
    // `offline` is what gets us a refresh token at all.
    access_type: "offline",
    // `consent` forces Google to re-issue a refresh token. Without it, a repeat
    // sign-in returns only an access token and we'd have nothing to refresh with.
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  });
  return `${AUTH_ENDPOINT}?${params.toString()}`;
}

/**
 * `minimal` drops the optional integrations, leaving only what the dashboard
 * can't run without. It exists for exactly one situation: Google refusing the
 * full request outright, which would otherwise leave no way to sign in at all.
 */
export function consentUrl(state: string, { minimal = false } = {}): string {
  return buildConsentUrl(state, minimal ? CORE_SCOPES : GOOGLE_SCOPES);
}

/**
 * Incremental authorization for the health APIs.
 *
 * `include_granted_scopes=true` is what makes this additive rather than
 * destructive: the resulting token carries the health scopes *plus* everything
 * already granted, so consenting here doesn't cost us Calendar or Tasks.
 */
export function healthConsentUrl(state: string, which: HealthConsent = "both"): string {
  return buildConsentUrl(state, [...IDENTITY_SCOPES, ...healthScopesFor(which)]);
}

/**
 * Incremental authorization for Keep, asked for on its own.
 *
 * Same additive property as `healthConsentUrl` — `include_granted_scopes=true`
 * returns a grant covering Keep *plus* everything already held. Isolated because
 * this is the scope most likely to be refused outright (the Keep API not being
 * enabled for the project), and a refusal here must not be able to take sign-in
 * down with it.
 */
export function keepConsentUrl(state: string): string {
  return buildConsentUrl(state, [...IDENTITY_SCOPES, ...KEEP_SCOPES]);
}

export type TokenResponse = {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: Date;
  scope: string;
  idToken: string | null;
};

function parseTokenPayload(raw: {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  scope?: string;
  id_token?: string;
}): TokenResponse {
  return {
    accessToken: raw.access_token,
    refreshToken: raw.refresh_token ?? null,
    expiresAt: new Date(Date.now() + raw.expires_in * 1000),
    scope: raw.scope ?? "",
    idToken: raw.id_token ?? null,
  };
}

export async function exchangeCode(code: string): Promise<TokenResponse> {
  const e = env();
  const res = await fetch(TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: e.GOOGLE_CLIENT_ID,
      client_secret: e.GOOGLE_CLIENT_SECRET,
      redirect_uri: e.GOOGLE_REDIRECT_URI,
      grant_type: "authorization_code",
    }),
    cache: "no-store",
  });

  if (!res.ok) {
    throw new GoogleAuthError(`Code exchange failed (${res.status}): ${await res.text()}`);
  }
  return parseTokenPayload(await res.json());
}

export async function refreshAccessToken(refreshToken: string): Promise<TokenResponse> {
  const e = env();
  const res = await fetch(TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      refresh_token: refreshToken,
      client_id: e.GOOGLE_CLIENT_ID,
      client_secret: e.GOOGLE_CLIENT_SECRET,
      grant_type: "refresh_token",
    }),
    cache: "no-store",
  });

  const body = await res.text();

  if (!res.ok) {
    // `invalid_grant` means the refresh token is dead: revoked, or expired
    // because the OAuth consent screen is still in "Testing" mode (7-day limit).
    if (body.includes("invalid_grant")) {
      throw new GoogleAuthError(
        "Google refresh token is no longer valid — please reconnect your account. " +
          "If this keeps happening weekly, set your OAuth consent screen to " +
          '"In production" (see README).',
      );
    }
    throw new Error(`Token refresh failed (${res.status}): ${body}`);
  }

  const parsed = parseTokenPayload(JSON.parse(body));
  // A refresh response never includes a new refresh token — keep the old one.
  return { ...parsed, refreshToken: parsed.refreshToken ?? refreshToken };
}

export type GoogleProfile = {
  sub: string;
  email: string;
  name: string | null;
  picture: string | null;
};

/**
 * Reads the profile out of the `id_token`.
 *
 * Signature verification is skipped deliberately: we received this token over
 * TLS directly from Google's token endpoint in response to our own request,
 * which is exactly the case where Google's docs say verification isn't required.
 */
export function profileFromIdToken(idToken: string): GoogleProfile {
  const claims = decodeJwt(idToken);
  if (typeof claims.sub !== "string" || typeof claims.email !== "string") {
    throw new GoogleAuthError("id_token missing sub/email claims");
  }
  return {
    sub: claims.sub,
    email: claims.email,
    name: typeof claims.name === "string" ? claims.name : null,
    picture: typeof claims.picture === "string" ? claims.picture : null,
  };
}

export async function revokeToken(token: string): Promise<void> {
  await fetch(REVOKE_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token }),
    cache: "no-store",
  }).catch(() => {
    // Best effort — a failed revoke shouldn't block sign-out.
  });
}
