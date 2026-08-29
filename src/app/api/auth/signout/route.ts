import { NextResponse, type NextRequest } from "next/server";
import { destroySession } from "@/lib/session";

export async function POST(request: NextRequest) {
  // Only the browser session goes away. The Account row (and its refresh token)
  // stays, so signing back in doesn't need a fresh consent screen. Use
  // "Disconnect Google" in Settings to revoke the grant properly.
  await destroySession();
  return NextResponse.redirect(new URL("/signin", request.url));
}
