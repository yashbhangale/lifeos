import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { ensureSettings, isAllowedEmail } from "@/lib/auth";
import { exchangeCode, profileFromIdToken } from "@/lib/google/oauth";
import { provisionGoogleResources } from "@/lib/provision";
import { consumeOAuthState, createSession, nextFromState } from "@/lib/session";

/**
 * Errors land back where the flow started: `/signin` for sign-in, or the page
 * that asked for extra scopes. Sending an already-signed-in user to `/signin`
 * because a health consent failed would read like being logged out.
 */
function fail(request: NextRequest, next: string, reason: string) {
  const url = new URL(next === "/" ? "/signin" : next, request.url);
  url.searchParams.set("error", reason);
  return NextResponse.redirect(url);
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;

  // Read from our own cookie, not the echoed parameter — the redirect target
  // shouldn't be attacker-controlled even though it's path-validated.
  const expectedState = await consumeOAuthState();
  const next = nextFromState(expectedState);

  // User clicked "Cancel" on the consent screen.
  if (params.get("error")) {
    return fail(request, next, params.get("error") ?? "access_denied");
  }

  const code = params.get("code");
  const returnedState = params.get("state");

  if (!code) return fail(request, next, "missing_code");
  if (!returnedState || !expectedState || returnedState !== expectedState) {
    return fail(request, next, "state_mismatch");
  }

  try {
    const tokens = await exchangeCode(code);

    if (!tokens.idToken) return fail(request, next, "missing_id_token");
    if (!tokens.refreshToken) {
      // Only happens if `prompt=consent` was dropped from the consent URL.
      return fail(request, next, "no_refresh_token");
    }

    const profile = profileFromIdToken(tokens.idToken);

    if (!isAllowedEmail(profile.email)) {
      return fail(request, next, "email_not_allowed");
    }

    const user = await db.user.upsert({
      where: { googleSub: profile.sub },
      create: {
        googleSub: profile.sub,
        email: profile.email,
        name: profile.name,
        image: profile.picture,
      },
      update: {
        email: profile.email,
        name: profile.name,
        image: profile.picture,
      },
    });

    await db.account.upsert({
      where: { userId: user.id },
      create: {
        userId: user.id,
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        expiresAt: tokens.expiresAt,
        scope: tokens.scope,
      },
      update: {
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        expiresAt: tokens.expiresAt,
        // `include_granted_scopes=true` means this is the union of everything
        // granted so far, so an incremental consent widens it rather than
        // replacing it.
        scope: tokens.scope,
      },
    });

    await ensureSettings(user.id);
    await createSession(user.id);

    // Creates the journal document if this account doesn't have one yet. Runs
    // after the token is stored, because it authenticates as the user we just
    // connected. Never throws.
    await provisionGoogleResources(user.id);

    return NextResponse.redirect(new URL(next, request.url));
  } catch (err) {
    if (process.env.NODE_ENV === "development") {
      console.error("[oauth callback]", err);
    }
    return fail(request, next, "exchange_failed");
  }
}
