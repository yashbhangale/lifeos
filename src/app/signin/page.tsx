import Link from "next/link";
import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";

const messages: Record<string, string> = {
  access_denied: "Sign-in was cancelled.",
  state_mismatch: "Security check failed. Please try again.",
  missing_code: "Google didn't return an authorisation code.",
  missing_id_token: "Google didn't return an identity token.",
  no_refresh_token:
    "Google didn't return a refresh token. Revoke this app's access at " +
    "myaccount.google.com/permissions, then try again.",
  email_not_allowed: "That Google account isn't permitted to sign in.",
  exchange_failed: "Couldn't complete sign-in. Check the server logs.",
};

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  if (await currentUser()) redirect("/");

  const { error } = await searchParams;
  const message = error ? (messages[error] ?? "Sign-in failed.") : null;

  return (
    <main className="grid min-h-dvh place-items-center px-6">
      <div className="w-full max-w-sm space-y-6">
        <div className="space-y-1.5">
          <h1 className="text-2xl font-semibold tracking-tight">Personal OS</h1>
          <p className="text-sm text-muted-foreground">
            Your schedule, tasks, goals, journal and health — in one place.
          </p>
        </div>

        {message && (
          <p className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {message}
          </p>
        )}

        {/* Plain link, not a form: this is a GET redirect to Google. */}
        <Link
          href="/api/auth/google"
          className="flex h-11 w-full items-center justify-center gap-2.5 rounded-md bg-primary text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          prefetch={false}
        >
            Continue with Google
        </Link>

        <p className="text-xs leading-relaxed text-muted-foreground">
          One consent screen sets up Calendar, Tasks, Docs, Notes and your Fit / Health
          history. Your journal document and notes folder are created for you on first
          sign-in — there&apos;s nothing to configure afterwards. Drive access is limited
          to the files this app creates, never the rest of your Drive. Tokens are stored
          on your own server.
        </p>

        <p className="text-xs leading-relaxed text-muted-foreground">
          Seeing <span className="font-mono">invalid_scope</span> from Google?{" "}
          <Link
            href="/api/auth/google?minimal=1"
            className="underline underline-offset-4"
            prefetch={false}
          >
            Sign in with core permissions only
          </Link>{" "}
          — Fit and Health aren&apos;t available to every Cloud project, and one refused
          permission makes Google reject the whole request.
        </p>
      </div>
    </main>
  );
}
