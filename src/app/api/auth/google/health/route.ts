import { NextResponse, type NextRequest } from "next/server";
import { currentUser } from "@/lib/auth";
import { healthConsentUrl, type HealthConsent } from "@/lib/google/oauth";
import { setOAuthState } from "@/lib/session";

/**
 * Re-grant, or narrow, the health scopes.
 *
 * Sign-in already asks for Fitness and Google Health, so most people never come
 * here. It exists for two cases: an account connected before health support
 * shipped (Google never adds scopes to a refresh token that already exists), and
 * a project where one of the two families is refused.
 *
 * `?api=fit` or `?api=health` narrows the request, which is the recovery path for
 * that second case — Google rejects an entire authorization if any one scope in it
 * is ungrantable, so asking for the half that works is better than neither.
 */
export async function GET(request: NextRequest) {
  // Widening an existing grant only makes sense for someone who has one.
  if (!(await currentUser())) {
    return NextResponse.redirect(new URL("/signin", request.url));
  }

  const requested = request.nextUrl.searchParams.get("api");
  const which: HealthConsent =
    requested === "fit" || requested === "health" ? requested : "both";

  const state = await setOAuthState("/health");
  return NextResponse.redirect(healthConsentUrl(state, which));
}
