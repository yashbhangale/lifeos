import Link from "next/link";

export const metadata = { title: "Not found · Personal OS" };

/**
 * Renders outside the app shell (no nav), which is correct: a mistyped URL isn't
 * necessarily an authenticated one.
 */
export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-3 px-6">
      <h1 className="text-2xl font-semibold tracking-tight">Not found</h1>
      <p className="text-sm text-muted-foreground">
        There&apos;s no page at that address.
      </p>
      <Link href="/" className="text-sm underline underline-offset-4">
        Back to today
      </Link>
    </main>
  );
}
