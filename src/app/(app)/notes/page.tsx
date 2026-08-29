import Link from "next/link";
import { CheckSquare, Square } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { driveNotes, formatChecklist, searchNotes, type Note } from "@/lib/google/notes";
import { relativeDayTime } from "@/lib/date";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, EmptyState } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RefreshNotesButton } from "@/components/notes/refresh-notes-button";
import { NoteComposer } from "@/components/notes/note-composer";
import { CreateNotesFolderButton } from "@/components/notes/create-folder-button";
import { NoteActions, type NoteMeta } from "@/components/notes/note-actions";

export const metadata = { title: "Notes · Personal OS" };
export const dynamic = "force-dynamic";

/** Body text shown before a note needs expanding. */
const PREVIEW = 400;
/** Checklist lines shown before a note needs expanding. */
const ITEM_PREVIEW = 6;

export default async function NotesPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const user = await requireUser();
  const [{ q = "" }, result] = await Promise.all([searchParams, driveNotes(user.id)]);

  const visible = searchNotes(result.notes, q);
  const checklists = result.notes.filter((n) => n.items.length > 0).length;
  // Drive is one scope covering reads and writes, so there's no read-only state:
  // either notes are available and editable, or the page is asking for something.
  const ready = !result.needsConsent && !result.needsFolder && !result.error;

  return (
    <div className="space-y-5">
      <header className="space-y-1">
        <div className="flex items-baseline justify-between gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">Notes</h1>
          <RefreshNotesButton />
        </div>
        <p className="text-sm text-muted-foreground">
          Synced with Google Drive. {result.notes.length}{" "}
          {result.notes.length === 1 ? "note" : "notes"}
          {checklists > 0 && ` · ${checklists} ${checklists === 1 ? "checklist" : "checklists"}`}
        </p>
      </header>

      {result.needsConsent && (
        <div className="space-y-2 rounded-lg border border-border bg-card p-4">
          <p className="text-sm">Notes needs permission for Google Drive.</p>
          <p className="text-sm text-muted-foreground">
            Google never adds permissions to a grant you already gave, so this needs one new
            consent screen. It only covers the notes this app creates — never the rest of your
            Drive.
          </p>
          <Link
            href="/api/auth/google"
            className="inline-flex h-9 items-center rounded-md bg-primary px-3.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
            prefetch={false}
          >
            Reconnect Google
          </Link>
        </div>
      )}

      {result.needsFolder && (
        <div className="space-y-3 rounded-lg border border-border bg-card p-4">
          <p className="text-sm">Your notes folder hasn&apos;t been created yet.</p>
          <p className="text-sm text-muted-foreground">
            Sign-in usually handles this — one click does it now, and it lands in your Google Drive
            as “Personal OS — Notes”.
          </p>
          <CreateNotesFolderButton />
        </div>
      )}

      {result.error && (
        <div className="space-y-2 rounded-lg border border-destructive/30 bg-destructive/10 p-4">
          <p className="text-sm text-destructive">{result.error}</p>
          <p className="text-xs text-muted-foreground">
            Everything else in Personal OS keeps working — Notes is the only page that needs Drive.
          </p>
          {/* A fresh consent is the remedy for the permission-shaped failures and
              is harmless otherwise. */}
          <Link
            href="/api/auth/google"
            className="inline-flex h-8 items-center rounded-md border border-input bg-background px-3 text-xs font-medium transition-colors hover:bg-accent"
            prefetch={false}
          >
            Reconnect Google
          </Link>
        </div>
      )}

      {ready && <NoteComposer />}

      {result.notes.length > 0 && (
        /* GET form — search state lives in the URL, so no client JS needed. */
        <form className="flex gap-2">
          <Input name="q" defaultValue={q} placeholder="Search your notes…" className="flex-1" />
          <Button type="submit" variant="outline">
            Search
          </Button>
        </form>
      )}

      {q && (
        <p className="text-sm text-muted-foreground">
          {visible.length} {visible.length === 1 ? "match" : "matches"} for “{q}”
          {" · "}
          <Link href="/notes" className="underline underline-offset-4">
            clear
          </Link>
        </p>
      )}

      <section className="space-y-3">
        {visible.length === 0 ? (
          <EmptyState>
            {!ready
              ? "Nothing to show yet."
              : q
                ? "No note matches that search."
                : "No notes yet. Anything you write here lands in your Drive as a Google Doc — and anything you write in Docs shows up here."}
          </EmptyState>
        ) : (
          visible.map((note) => <NoteCard key={note.id} note={note} tz={user.timezone} />)
        )}
      </section>

      <p className="text-xs leading-relaxed text-muted-foreground">
        Drive stays the source of truth — every change here writes straight through. Each note is a
        Google Doc in a folder called “Personal OS — Notes”, so you can open and edit any of them
        in Docs on any device and the changes come back. Editing here replaces the note&apos;s text
        in place, keeping its link; deleting moves it to Drive&apos;s bin, where it can be
        recovered.
      </p>
    </div>
  );
}

function NoteCard({ note, tz }: { note: Note; tz: string }) {
  const updatedAt = note.updatedAt ? new Date(note.updatedAt) : null;
  const stamp = updatedAt && !Number.isNaN(updatedAt.getTime()) ? relativeDayTime(updatedAt, tz) : "";
  const done = note.items.filter((i) => i.checked).length;

  // Serialised here rather than in the client component: `formatChecklist` lives
  // in a `server-only` module, and this keeps the Drive client out of the bundle.
  const meta: NoteMeta = {
    id: note.id,
    title: note.title,
    text: note.text,
    source: formatChecklist(note.items),
    kind: note.items.length > 0 ? "list" : "text",
    url: note.url,
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="truncate normal-case tracking-normal text-sm font-medium text-card-foreground">
          {note.title || "(untitled)"}
        </CardTitle>
        <div className="flex shrink-0 items-center gap-2">
          {note.items.length > 0 && (
            <Badge tone={done === note.items.length ? "success" : "outline"}>
              {done}/{note.items.length}
            </Badge>
          )}
        </div>
      </CardHeader>

      <CardContent className="space-y-3">
        <NoteActions note={meta} stamp={stamp}>
          {note.items.length > 0 ? (
            <Checklist items={note.items} />
          ) : (
            <NoteText text={note.text} />
          )}
        </NoteActions>
      </CardContent>
    </Card>
  );
}

function Checklist({ items }: { items: Note["items"] }) {
  const head = items.slice(0, ITEM_PREVIEW);
  const rest = items.slice(ITEM_PREVIEW);

  return (
    <div className="space-y-1">
      {head.map((item, i) => (
        <Line key={i} item={item} />
      ))}

      {rest.length > 0 && (
        <details className="group">
          <summary className="cursor-pointer text-xs font-medium text-muted-foreground underline underline-offset-4 select-none">
            <span className="group-open:hidden">{rest.length} more</span>
            <span className="hidden group-open:inline">Collapse</span>
          </summary>
          <div className="space-y-1 pt-1">
            {rest.map((item, i) => (
              <Line key={i} item={item} />
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

function Line({ item }: { item: Note["items"][number] }) {
  const Icon = item.checked ? CheckSquare : Square;
  return (
    <div className={`flex items-start gap-2 text-sm ${item.nested ? "pl-5" : ""}`}>
      <Icon
        className={`mt-0.5 size-3.5 shrink-0 ${item.checked ? "text-success" : "text-muted-foreground"}`}
      />
      <span className={item.checked ? "text-muted-foreground line-through" : ""}>{item.text}</span>
    </div>
  );
}

function NoteText({ text }: { text: string }) {
  if (!text) return <p className="text-sm text-muted-foreground">(empty)</p>;

  if (text.length <= PREVIEW) {
    return <p className="text-sm leading-relaxed whitespace-pre-line">{text}</p>;
  }

  return (
    <details className="group">
      <summary className="cursor-pointer list-none select-none">
        <span className="text-sm leading-relaxed whitespace-pre-line group-open:hidden">
          {text.slice(0, PREVIEW)}…
        </span>
        <span className="mt-1 block text-xs font-medium text-muted-foreground underline underline-offset-4">
          <span className="group-open:hidden">Read all {text.length} characters</span>
          <span className="hidden group-open:inline">Collapse</span>
        </span>
      </summary>
      <p className="text-sm leading-relaxed whitespace-pre-line">{text}</p>
    </details>
  );
}
