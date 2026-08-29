import { NextResponse, type NextRequest } from "next/server";
import { currentUser } from "@/lib/auth";
import { keepConsentUrl } from "@/lib/google/oauth";
import { setOAuthState } from "@/lib/session";

/**
 * Opt-in consent for Google Keep. **Nothing links here any more** — Notes is
 * backed by Drive, and Drive's scope comes with sign-in.
 *
 * The route survives only because a Workspace deployment could use it. On a
 * personal account Google won't even render the Keep scope: it fails the whole
 * authorization with `Error 400: invalid_scope — Some requested scopes cannot be
 * shown`, on its own page, before our callback runs. Enabling the Keep API in the
 * Cloud project doesn't change that, which is why Notes moved to Drive. See
 * `src/lib/google/keep.ts`.
 */
export async function GET(request: NextRequest) {
  // Widening an existing grant only makes sense for someone who has one.
  if (!(await currentUser())) {
    return NextResponse.redirect(new URL("/signin", request.url));
  }

  const state = await setOAuthState("/notes");
  return NextResponse.redirect(keepConsentUrl(state));
}
