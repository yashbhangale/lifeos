import { WifiOff } from "lucide-react";

export const metadata = { title: "Offline · Personal OS" };

/**
 * Precached by the service worker and shown when a navigation fails.
 * Static on purpose — it has to render with no network and no database.
 */
export default function OfflinePage() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-3 px-6 text-center">
      <WifiOff className="size-8 text-muted-foreground" />
      <h1 className="text-lg font-semibold">You&apos;re offline</h1>
      <p className="max-w-sm text-sm text-muted-foreground">
        Personal OS shows live data from Google, so it needs a connection. Reconnect and
        reload.
      </p>
      <a
        href="/"
        className="mt-2 inline-flex h-9 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground"
      >
        Try again
      </a>
    </main>
  );
}
