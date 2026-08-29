import { db } from "@/lib/db";
import { currentUser } from "@/lib/auth";
import { missingScopes } from "@/lib/google/oauth";

/**
 * Warns once, up front, that the stored Google grant predates write support.
 *
 * Google will not add scopes to an existing refresh token, so adding write
 * access means re-running the consent screen. Without this banner the first sign
 * of trouble would be a 403 *after* typing out a journal entry — `googleFetch`
 * maps that to a reconnect prompt too, but only after the work is lost.
 *
 * Renders nothing once the grant is current, which is the normal case.
 */
export async function ReconnectNotice() {
  const user = await currentUser();
  if (!user) return null;

  // Narrow select: the account row also holds access and refresh tokens, which
  // have no business travelling anywhere near a component tree.
  const account = await db.account.findUnique({
    where: { userId: user.id },
    select: { scope: true },
  });

  if (!account) return null;

  const missing = missingScopes(account.scope);
  if (missing.length === 0) return null;

  return (
    <div className="rounded-lg border border-warning/40 bg-warning/10 px-4 py-3">
      <p className="text-sm font-medium">New Google permissions needed</p>
      <p className="mt-0.5 text-sm text-muted-foreground">
        Reading works, but adding and editing tasks, events and journal entries needs permission
        this connection was never granted.
      </p>
      <a
        href="/api/auth/google"
        className="mt-2 inline-block text-sm font-medium underline underline-offset-4"
      >
        Reconnect Google
      </a>
    </div>
  );
}
