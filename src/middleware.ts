import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE } from "@/lib/session";

/**
 * Optimistic auth gate: checks only that a session cookie *exists*.
 *
 * Cryptographic verification happens in `requireUser()` on the page itself.
 * Middleware runs on the edge runtime, so keeping `jose`, Prisma and env
 * validation out of it avoids a whole class of bundling problems — and a
 * forged cookie gets rejected by the page a moment later anyway.
 */
export function middleware(request: NextRequest) {
  const hasSession = request.cookies.has(SESSION_COOKIE);

  if (!hasSession) {
    const url = new URL("/signin", request.url);
    return NextResponse.redirect(url);
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    /*
     * Everything except:
     *  - /signin and the auth routes (would loop)
     *  - /offline (must be precacheable by the service worker, signed in or not)
     *  - /api/* (route handlers check auth themselves and return JSON, not redirects)
     *  - Next internals, the service worker, manifest and static assets
     */
    "/((?!signin|offline|api/|_next/static|_next/image|favicon.ico|sw.js|manifest.webmanifest|icons/).*)",
  ],
};
