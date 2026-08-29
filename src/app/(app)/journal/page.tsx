import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { cached, cacheKey, TTL } from "@/lib/cache";
import { safeSource } from "@/lib/google/client";
import { fetchJournal, hasEntry, searchJournal } from "@/lib/google/docs";
import { isoDate, journalHeadingDate } from "@/lib/date";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, CardError, EmptyState } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RefreshButton } from "@/components/refresh-button";
import { ReconnectNotice } from "@/components/reconnect-notice";
import { JournalForm } from "@/components/journal/journal-form";
import { CreateJournalDocButton } from "@/components/journal/create-doc-button";

export const metadata = { title: "Journal · Personal OS" };
export const dynamic = "force-dynamic";

/** Entries shown before the "show more" link. */
const PAGE = 5;
/** How much of an entry to show before it needs expanding. */
const PREVIEW = 600;

export default async function JournalPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; n?: string }>;
}) {
  const user = await requireUser();
  const { q = "", n } = await searchParams;
  const docId = user.settings.journalDocId;

  if (!docId) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-semibold tracking-tight">Journal</h1>
        <div className="space-y-3 rounded-lg border border-border bg-card p-4">
          <p className="text-sm text-muted-foreground">
            Your journal document hasn&apos;t been created yet. Sign-in usually handles this — one
            click does it now, and it lands in your Google Drive as “Personal OS — Journal”.
          </p>
          <CreateJournalDocButton />
          <p className="text-xs text-muted-foreground">
            Already keep a journal in a Doc?{" "}
            <Link href="/settings" className="underline underline-offset-4">
              Paste its ID in Settings
            </Link>{" "}
            instead.
          </p>
        </div>
      </div>
    );
  }

  const source = await safeSource("journal", () =>
    cached(cacheKey.journal(user.id), TTL.journal, () => fetchJournal(user.id, docId)),
  );

  if (!source.ok) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-semibold tracking-tight">Journal</h1>
        <ReconnectNotice />
        <CardError message={source.error} needsReconnect={source.needsReconnect} />
      </div>
    );
  }

  const journal = source.data;
  const today = isoDate(user.timezone);
  const results = q ? searchJournal(journal, q) : [];

  // How many entries to render. Clamped so a hand-edited `?n=` can't ask the
  // server to render an unbounded page.
  const shown = Math.min(Math.max(Number(n) || PAGE, PAGE), 200);
  const recent = journal.entries.slice(0, shown);
  const more = journal.entries.length - recent.length;

  // Writing today twice would create two entries with the same heading, which
  // would then be ambiguous to append to — so once today exists, the top form
  // becomes an append instead.
  const todayHeading = journalHeadingDate(user.timezone);
  const writtenToday = journal.entries.some((e) => e.date === today);
  const headingTaken = hasEntry(journal, todayHeading);

  return (
    <div className="space-y-5">
      <header className="space-y-1">
        <div className="flex items-baseline justify-between gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">Journal</h1>
          <RefreshButton />
        </div>
        <p className="text-sm text-muted-foreground">
          {journal.title} · {journal.entries.length} entries
        </p>
        {writtenToday ? (
          <Badge tone="success">✓ Written today</Badge>
        ) : (
          <Badge tone="outline">Not written today</Badge>
        )}
      </header>

      <ReconnectNotice />

      <details className="rounded-lg border border-border bg-card" open={!writtenToday}>
        <summary className="cursor-pointer list-none px-4 py-3 text-sm font-medium select-none">
          {headingTaken ? `+ Add to “${todayHeading}”` : "+ New entry"}
        </summary>
        <div className="border-t border-border p-4">
          <JournalForm mode={headingTaken ? "append" : "new"} heading={todayHeading} />
        </div>
      </details>

      {/* GET form — search state lives in the URL, so no client JS needed. */}
      <form className="flex gap-2">
        <Input name="q" defaultValue={q} placeholder="Search the journal…" className="flex-1" />
        <Button type="submit" variant="outline">
          Search
        </Button>
      </form>

      {q ? (
        <section className="space-y-3">
          <p className="text-sm text-muted-foreground">
            {results.length} {results.length === 1 ? "match" : "matches"} for “{q}”
            {" · "}
            <Link href="/journal" className="underline underline-offset-4">
              clear
            </Link>
          </p>
          {results.map(({ entry, snippet }, i) => (
            <Card key={`${entry.heading}-${i}`}>
              <CardHeader>
                <CardTitle>{entry.heading}</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm leading-relaxed text-muted-foreground">{snippet}</p>
              </CardContent>
            </Card>
          ))}
        </section>
      ) : (
        <section className="space-y-3">
          {recent.length === 0 ? (
            <EmptyState>
              No entries found. The parser splits on headings — make sure each entry starts with a
              Heading 1 or Heading 2 containing its date.
            </EmptyState>
          ) : (
            recent.map((entry, i) => (
              <Card key={`${entry.heading}-${i}`}>
                <CardHeader>
                  <CardTitle>{entry.heading}</CardTitle>
                  {entry.date === today && <Badge tone="success">Today</Badge>}
                </CardHeader>
                <CardContent className="space-y-3">
                  <EntryBody body={entry.body} />

                  <details>
                    <summary className="cursor-pointer text-xs font-medium text-muted-foreground select-none">
                      Append to this entry
                    </summary>
                    <div className="pt-3">
                      <JournalForm mode="append" heading={entry.heading} />
                    </div>
                  </details>
                </CardContent>
              </Card>
            ))
          )}

          {more > 0 && (
            <Link
              href={`/journal?n=${shown + 10}`}
              className="inline-block text-sm font-medium underline underline-offset-4"
            >
              Show {Math.min(more, 10)} more
            </Link>
          )}
        </section>
      )}

      <p className="text-xs text-muted-foreground">
        The Google Doc stays the source of truth. This app only ever adds text to it — never
        rewrites or deletes — so your formatting is safe. To change or remove something,{" "}
        <a
          href={`https://docs.google.com/document/d/${docId}/edit`}
          target="_blank"
          rel="noreferrer"
          className="underline underline-offset-4"
        >
          open it in Google Docs
        </a>
        .
      </p>
    </div>
  );
}

/**
 * Shows a preview and expands to the whole entry. `<details>` rather than a
 * character cap: nothing in the document is unreachable from the app any more.
 */
function EntryBody({ body }: { body: string }) {
  if (!body) return <p className="text-sm text-muted-foreground">(empty)</p>;

  if (body.length <= PREVIEW) {
    return <p className="text-sm leading-relaxed whitespace-pre-line">{body}</p>;
  }

  return (
    <details className="group">
      <summary className="cursor-pointer list-none select-none">
        <span className="text-sm leading-relaxed whitespace-pre-line group-open:hidden">
          {body.slice(0, PREVIEW)}…
        </span>
        <span className="mt-1 block text-xs font-medium text-muted-foreground underline underline-offset-4">
          <span className="group-open:hidden">Read all {body.length} characters</span>
          <span className="hidden group-open:inline">Collapse</span>
        </span>
      </summary>
      <p className="text-sm leading-relaxed whitespace-pre-line">{body}</p>
    </details>
  );
}
