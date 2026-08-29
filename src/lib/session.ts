import "server-only";
import { cookies } from "next/headers";
import { SignJWT, jwtVerify } from "jose";
import { env } from "@/lib/env";

/**
 * Session = a signed, HTTP-only JWT cookie holding just the user id.
 *
 * Stateless on purpose: single-user app, so there's no reason to spend a
 * database read on every request, and no Session table to maintain.
 */

export const SESSION_COOKIE = "pos_session";
const MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 days

function key() {
  return new TextEncoder().encode(env().SESSION_SECRET);
}

export async function createSession(userId: string): Promise<void> {
  const token = await new SignJWT({ userId })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${MAX_AGE_SECONDS}s`)
    .sign(key());

  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: MAX_AGE_SECONDS,
  });
}

export async function readSession(): Promise<{ userId: string } | null> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token) return null;

  try {
    const { payload } = await jwtVerify(token, key());
    return typeof payload.userId === "string" ? { userId: payload.userId } : null;
  } catch {
    return null; // expired or tampered
  }
}

export async function destroySession(): Promise<void> {
  const jar = await cookies();
  jar.delete(SESSION_COOKIE);
}

// ─── OAuth CSRF state ────────────────────────────────────────────────────────

export const STATE_COOKIE = "pos_oauth_state";

/**
 * `next` rides along inside the state value rather than in a second cookie, so
 * there's only one thing to set, read and expire. The CSRF check still compares
 * the whole string for equality, so smuggling a path in here doesn't weaken it.
 */
export async function setOAuthState(next?: string): Promise<string> {
  const state = next ? `${crypto.randomUUID()}|${next}` : crypto.randomUUID();
  const jar = await cookies();
  jar.set(STATE_COOKIE, state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 600, // 10 minutes to complete the consent flow
  });
  return state;
}

/**
 * Where to land after the callback. Only same-origin absolute paths — `//host`
 * is rejected because browsers read it as protocol-relative, which would turn
 * our own redirect into an open one.
 */
export function nextFromState(state: string | null | undefined): string {
  const next = (state ?? "").split("|")[1];
  return next?.startsWith("/") && !next.startsWith("//") ? next : "/";
}

export async function consumeOAuthState(): Promise<string | null> {
  const jar = await cookies();
  const state = jar.get(STATE_COOKIE)?.value ?? null;
  jar.delete(STATE_COOKIE);
  return state;
}
