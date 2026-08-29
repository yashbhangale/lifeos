import { NextResponse, type NextRequest } from "next/server";
import { consentUrl } from "@/lib/google/oauth";
import { setOAuthState } from "@/lib/session";

/**
 * Kicks off the Google consent flow.
 *
 * `?minimal=1` asks only for the core scopes. Keep is intentionally not part of
 * normal sign-in because Google may reject keep.readonly for personal Gmail
 * accounts; eligible Workspace users grant it later from the Notes page.
 */
export async function GET(request: NextRequest) {
  const minimal = request.nextUrl.searchParams.get("minimal") === "1";
  const state = await setOAuthState();
  return NextResponse.redirect(consentUrl(state, { minimal }));
}
