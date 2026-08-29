import "server-only";
import { db } from "@/lib/db";
import { cacheKey, cached, invalidate, TTL } from "@/lib/cache";
import { GoogleApiError, googleFetch, googleFetchText } from "@/lib/google/client";
import { GoogleAuthError, grantedApis } from "@/lib/google/oauth";

/**
 * Notes, stored in Google Drive — read, create, edit and delete.
 *
 * Notes are where quick thoughts land: the ones too small for a journal entry and
 * too vague for a task. Surfacing them here means the dashboard shows what you
 * actually wrote down, and the AI page can use them as context.
 *
 * ## How a note is stored
 *
 * One **Google Doc per note**, in a folder this app creates
 * (`Settings.notesFolderId`). The Doc's filename is the note's title and its text
 * is the body, so every note is a real document you can open, read and edit in the
 * Docs app on any device — edits there flow straight back here.
 *
 * Content moves as `text/plain` in both directions, via Drive rather than the Docs
 * API: a multipart upload to create and replace, `files.export` to read. That's a
 * deliberate choice over `lib/google/docs.ts`-style `batchUpdate` calls, which
 * address content by character index and make even "replace the whole body" an
 * exercise in range arithmetic (see the warning in that file about
 * `deleteContentRange` and the last paragraph's newline). Whole-file replacement
 * has no index to get wrong.
 *
 * Uploading `text/plain` and never `text/markdown` matters: markdown would run
 * Google's converter over the body and could turn checklist lines into real Doc
 * checkboxes, which a plain-text export can't round-trip back. Plain text stays
 * literal.
 *
 * ## What this can and can't do
 *
 * Everything the UI offers: list, create, **edit in place** (same file, same id,
 * same link), and delete to **Drive's trash**, where it can be recovered. This is
 * the reason Notes moved off Google Keep, whose API has no update method and no
 * trash — see `lib/google/keep.ts` for the full story.
 *
 * The one limit is the scope. `drive.file` grants access to files *this app
 * created*, which is what makes it non-sensitive and grantable on a personal
 * Google account. A Doc you create by hand inside the notes folder is therefore
 * invisible here; editing one the app made works normally.
 */

const DRIVE = "https://www.googleapis.com/drive/v3";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3";

const DOC_MIME = "application/vnd.google-apps.document";
const FOLDER_MIME = "application/vnd.google-apps.folder";
const FOLDER_NAME = "Personal OS — Notes";

/** Metadata we need off every note file. */
const FIELDS = "id,name,createdTime,modifiedTime,webViewLink,appProperties";
const LIST_FIELDS = `nextPageToken,files(${FIELDS})`;

/**
 * Whether a note is prose or a checklist, recorded on the file itself.
 *
 * `appProperties` are private to this OAuth client and come back with the listing,
 * so the kind is *stored* rather than inferred. Guessing from the text would
 * misread a prose note whose lines happen to open with `[ ]`.
 */
const KIND_PROP = "osNoteKind";

// Limits. Enforced here so an over-long note fails with a sentence you can act on
// rather than a 400 from Google. A Doc could hold far more text than this; 20 000
// is a note, not a manuscript, and matches the textarea and the Zod schema.
const MAX_TITLE = 1000;
const MAX_TEXT = 20_000;
const MAX_ITEM_TEXT = 1000;
const MAX_ITEMS = 999;
/** Title derived from the body when you don't give one. */
const DERIVED_TITLE = 80;

/** One line of a checklist note. One level of nesting, as Keep had. */
export type NoteItem = { text: string; checked: boolean; nested: boolean };

export type Note = {
  /** The Drive file id. Stable across edits. */
  id: string;
  title: string;
  /** Body text for a prose note; `""` for a checklist. */
  text: string;
  /** Checklist lines; `[]` for a prose note. */
  items: NoteItem[];
  createdAt: string;
  updatedAt: string;
  /** Opens the note in Google Docs. */
  url: string;
};

/** What the composer and the editor send back. */
export type NoteInput =
  | { kind: "text"; title: string; text: string }
  | { kind: "list"; title: string; items: NoteItem[] };

export type NotesResult = {
  notes: Note[];
  error?: string;
  /** True when the grant has no Drive scope, so the page offers a reconnect. */
  needsConsent?: boolean;
  /** True when Drive is granted but the notes folder was never created. */
  needsFolder?: boolean;
};

// ─── Wire types ──────────────────────────────────────────────────────────────

type DriveFile = {
  id?: string;
  name?: string;
  createdTime?: string;
  modifiedTime?: string;
  webViewLink?: string;
  appProperties?: Record<string, string>;
};

// ─── Checklist ⇄ text ────────────────────────────────────────────────────────

/**
 * Parses the textarea format the editor uses:
 *
 *     [x] milk
 *     [ ] bread
 *       [ ] sourdough        ← indented = nested under the line above
 *
 * A line with no `[ ]` marker is treated as unchecked, so pasting a plain list
 * does the obvious thing. Blank lines are dropped.
 *
 * This is also exactly how a checklist is stored in its Doc, which is why it
 * survives the round trip through Drive untouched — and why a checklist stays
 * legible if you open it in the Docs app.
 */
export function parseChecklist(source: string): NoteItem[] {
  const items: NoteItem[] = [];

  for (const raw of source.split("\n")) {
    if (!raw.trim()) continue;
    if (items.length >= MAX_ITEMS) break;

    const nested = /^[ \t]/.test(raw);
    const line = raw.trim();
    const marked = /^\[([ xX]?)\]\s*(.*)$/.exec(line);
    const text = (marked ? (marked[2] ?? "") : line).trim();
    if (!text) continue;

    items.push({
      text: text.slice(0, MAX_ITEM_TEXT),
      checked: /[xX]/.test(marked?.[1] ?? ""),
      nested,
    });
  }

  return items;
}

/** The inverse of `parseChecklist` — the editor's initial value, and what we store. */
export function formatChecklist(items: NoteItem[]): string {
  return items
    .map((item) => `${item.nested ? "  " : ""}[${item.checked ? "x" : " "}] ${item.text}`)
    .join("\n");
}

/** A checklist only if every line carries a marker — the fallback when the file has no kind. */
const CHECKLIST_LINE = /^\s*\[[ xX]?\]/;

// ─── Note ⇄ file ─────────────────────────────────────────────────────────────

/** The text that goes into the Doc. */
function noteText(input: NoteInput): string {
  return input.kind === "list" ? formatChecklist(input.items) : input.text.slice(0, MAX_TEXT);
}

/**
 * The Drive filename.
 *
 * Drive rejects an empty `name`, but the composer lets you skip the title — so an
 * untitled note is named after its first line, with any checklist marker stripped.
 * That line then shows up as the note's title here, which is the least surprising
 * of the available options.
 */
function driveName(input: NoteInput): string {
  const title = input.title.trim();
  if (title) return title.slice(0, MAX_TITLE);

  const first = noteText(input)
    .split("\n")
    .map((line) => line.trim().replace(/^\[[ xX]?\]\s*/, ""))
    .find(Boolean);

  return first ? first.slice(0, DERIVED_TITLE) : "Untitled note";
}

/**
 * Cleans up what `files.export` hands back.
 *
 * Docs' plain-text export opens with a UTF-8 BOM and closes with a newline we
 * never wrote, and uses CRLF line endings. Left alone, all three would leak into
 * the editor and into the checklist parser.
 */
function normaliseBody(raw: string): string {
  return raw
    .replace(/^﻿/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\n+$/, "");
}

function noteKind(file: DriveFile, body: string): "text" | "list" {
  const stored = file.appProperties?.[KIND_PROP];
  if (stored === "list" || stored === "text") return stored;

  // No stored kind: a note from before this property, or a file we didn't write.
  const lines = body.split("\n").filter((line) => line.trim());
  return lines.length > 0 && lines.every((line) => CHECKLIST_LINE.test(line)) ? "list" : "text";
}

function toNote(file: DriveFile, body: string): Note | null {
  if (!file.id) return null;
  const kind = noteKind(file, body);

  return {
    id: file.id,
    title: file.name ?? "",
    text: kind === "list" ? "" : body,
    items: kind === "list" ? parseChecklist(body) : [],
    createdAt: file.createdTime ?? "",
    updatedAt: file.modifiedTime ?? file.createdTime ?? "",
    // `webViewLink` is requested, but build the canonical Docs URL if it's missing
    // rather than rendering a dead link.
    url: file.webViewLink || `https://docs.google.com/document/d/${file.id}/edit`,
  };
}

// ─── Multipart upload ────────────────────────────────────────────────────────

/**
 * Fixed boundary rather than a random one: `Math.random` in a request path buys
 * nothing here, and a constant is easy to assert against the payload.
 */
const BOUNDARY = "personal-os-note-3f9c2a71d4e84b06";

/**
 * A `multipart/related` body: JSON metadata, then the note text.
 *
 * One request sets the filename *and* replaces the content, which is what makes
 * editing a true in-place update instead of Keep's create-then-delete.
 */
function multipart(metadata: object, text: string): { headers: HeadersInit; body: string } {
  const meta = JSON.stringify(metadata);

  if (meta.includes(BOUNDARY) || text.includes(BOUNDARY)) {
    throw new Error("This note contains a reserved marker string — reword it slightly.");
  }

  return {
    headers: { "Content-Type": `multipart/related; boundary=${BOUNDARY}` },
    body:
      `--${BOUNDARY}\r\n` +
      "Content-Type: application/json; charset=UTF-8\r\n\r\n" +
      `${meta}\r\n` +
      `--${BOUNDARY}\r\n` +
      "Content-Type: text/plain; charset=UTF-8\r\n\r\n" +
      `${text}\r\n` +
      `--${BOUNDARY}--`,
  };
}

// ─── The folder ──────────────────────────────────────────────────────────────

/**
 * Creates the notes folder and returns its id. Does not persist it — callers do,
 * because `provisionGoogleResources` writes several ids in one update.
 */
export async function createNotesFolder(userId: string): Promise<string> {
  const folder = await googleFetch<DriveFile>(userId, `${DRIVE}/files?fields=id`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: FOLDER_NAME, mimeType: FOLDER_MIME }),
  });

  if (!folder.id) throw new Error("Drive created the notes folder but returned no id.");
  return folder.id;
}

/**
 * The folder id, creating and storing it on the way if it's missing.
 *
 * Provisioning runs at sign-in and is allowed to fail quietly, so this is the
 * retry — the same shape as `createJournalDocument` in `actions/journal.ts`.
 */
export async function ensureNotesFolder(userId: string): Promise<string> {
  const settings = await db.settings.findUnique({
    where: { userId },
    select: { notesFolderId: true },
  });
  if (settings?.notesFolderId) return settings.notesFolderId;

  const notesFolderId = await createNotesFolder(userId);
  await db.settings.update({ where: { userId }, data: { notesFolderId } });
  return notesFolderId;
}

// ─── Reads ───────────────────────────────────────────────────────────────────

/** Guardrails: enough notes to be useful, few enough to render and cache sanely. */
const PAGE_SIZE = 100;
const MAX_PAGES = 4;
/**
 * Listing returns metadata only, so each body is a separate export request. Past
 * this many, notes render with their title alone rather than making a page load
 * cost hundreds of round trips.
 */
const MAX_BODIES = 80;
const BODY_CONCURRENCY = 6;

async function listFiles(userId: string, folderId: string): Promise<DriveFile[]> {
  const files: DriveFile[] = [];
  let pageToken: string | undefined;
  let pages = 0;

  do {
    const params = new URLSearchParams({
      // `folderId` is a Drive id we wrote to our own database, so it can't carry
      // a quote into this expression.
      q: `'${folderId}' in parents and trashed = false and mimeType = '${DOC_MIME}'`,
      orderBy: "modifiedTime desc",
      pageSize: String(PAGE_SIZE),
      fields: LIST_FIELDS,
    });
    if (pageToken) params.set("pageToken", pageToken);

    const res = await googleFetch<{ files?: DriveFile[]; nextPageToken?: string }>(
      userId,
      `${DRIVE}/files?${params.toString()}`,
    );

    files.push(...(res.files ?? []));
    pageToken = res.nextPageToken || undefined;
  } while (pageToken && ++pages < MAX_PAGES);

  return files;
}

/**
 * One note's text, cached against its `modifiedTime`.
 *
 * That key is what keeps this cheap: an edit changes `modifiedTime` and therefore
 * the key, so a hit can never be stale and there's nothing to invalidate. In the
 * steady state a page load re-lists the folder and reads every body from cache.
 */
async function fetchBody(userId: string, file: DriveFile): Promise<string> {
  const id = file.id ?? "";
  const params = new URLSearchParams({ mimeType: "text/plain" });

  try {
    return await cached(
      cacheKey.noteBody(userId, id, file.modifiedTime ?? ""),
      TTL.noteBody,
      async () =>
        normaliseBody(
          await googleFetchText(
            userId,
            `${DRIVE}/files/${encodeURIComponent(id)}/export?${params.toString()}`,
            { headers: { Accept: "text/plain" } },
          ),
        ),
    );
  } catch (err) {
    // A note deleted or unshared between the listing and this export shouldn't
    // take the whole page down — show it with its title and move on. Not cached,
    // so a transient failure resolves itself on the next load.
    if (err instanceof GoogleApiError && (err.status === 404 || err.status === 403)) {
      return "";
    }
    throw err;
  }
}

async function listNotes(userId: string, folderId: string): Promise<Note[]> {
  const files = (await listFiles(userId, folderId)).filter((file) => file.id);
  const notes: Note[] = [];

  const withText = files.slice(0, MAX_BODIES);
  const titlesOnly = files.slice(MAX_BODIES);

  if (titlesOnly.length > 0 && process.env.NODE_ENV === "development") {
    console.warn(
      `[drive notes] ${titlesOnly.length} note(s) beyond MAX_BODIES render title-only.`,
    );
  }

  for (let i = 0; i < withText.length; i += BODY_CONCURRENCY) {
    const chunk = withText.slice(i, i + BODY_CONCURRENCY);
    const bodies = await Promise.all(chunk.map((file) => fetchBody(userId, file)));

    chunk.forEach((file, j) => {
      const note = toNote(file, bodies[j] ?? "");
      if (note) notes.push(note);
    });
  }

  for (const file of titlesOnly) {
    const note = toNote(file, "");
    if (note) notes.push(note);
  }

  // `orderBy=modifiedTime desc` already did this; asserting it survives the
  // chunked body pass costs nothing.
  return notes.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

function describe(err: unknown): string {
  if (err instanceof GoogleAuthError) return err.message;

  if (err instanceof GoogleApiError) {
    if (err.code === "SERVICE_DISABLED") {
      return "Enable the Google Drive API under APIs & Services → Library in your Cloud project, then reload.";
    }
    if (err.status === 401 || err.status === 403) {
      return "Google refused access to Drive. Reconnect Google to grant permission for Notes.";
    }
    return `Drive returned ${err.status}: ${err.message}`;
  }

  return err instanceof Error ? err.message : "Couldn't reach Google Drive.";
}

/** Whether the stored grant includes the Drive scope Notes needs. */
export async function notesConnection(userId: string): Promise<boolean> {
  const account = await db.account.findUnique({ where: { userId }, select: { scope: true } });
  return grantedApis(account?.scope).drive;
}

/**
 * Notes for the Notes page and the dashboard, cached for `TTL.notes`.
 *
 * Failures are returned, not thrown: "Drive isn't connected" is a state the page
 * needs to render, not an exception. Errors are deliberately *not* cached, so
 * fixing the cause (reconnecting, creating the folder) shows up on the next reload
 * instead of five minutes later.
 */
export async function driveNotes(userId: string): Promise<NotesResult> {
  if (!(await notesConnection(userId))) {
    return { notes: [], needsConsent: true };
  }

  const settings = await db.settings.findUnique({
    where: { userId },
    select: { notesFolderId: true },
  });
  const folderId = settings?.notesFolderId;
  if (!folderId) return { notes: [], needsFolder: true };

  try {
    const notes = await cached(cacheKey.notes(userId), TTL.notes, () =>
      listNotes(userId, folderId),
    );
    return { notes };
  } catch (err) {
    if (process.env.NODE_ENV === "development") {
      console.error("[drive notes]", err);
    }
    return { notes: [], error: describe(err) };
  }
}

// ─── Writes ──────────────────────────────────────────────────────────────────

/**
 * Guards every write. Checked before the request so a grant predating Notes gets a
 * sentence naming the fix, not a 403 after you've typed a note out.
 */
async function requireDrive(userId: string): Promise<void> {
  if (await notesConnection(userId)) return;
  throw new GoogleAuthError(
    "Notes needs permission for Google Drive. Reconnect Google to grant it.",
  );
}

/** Rejects input Google would only reject more cryptically. */
function validate(input: NoteInput): void {
  if (input.title.length > MAX_TITLE) {
    throw new Error(`Title is too long — ${MAX_TITLE} characters maximum.`);
  }

  if (input.kind === "text") {
    if (!input.title.trim() && !input.text.trim()) {
      throw new Error("Give the note a title or some text.");
    }
    if (input.text.length > MAX_TEXT) {
      throw new Error(`Note is too long — ${MAX_TEXT} characters maximum.`);
    }
    return;
  }

  if (!input.title.trim() && input.items.length === 0) {
    throw new Error("Give the checklist a title or at least one item.");
  }
  if (input.items.length > MAX_ITEMS) {
    throw new Error(`Too many items — ${MAX_ITEMS} per note maximum.`);
  }
}

export async function createNote(userId: string, input: NoteInput): Promise<Note> {
  await requireDrive(userId);
  validate(input);

  const folderId = await ensureNotesFolder(userId);
  const text = noteText(input);

  const { headers, body } = multipart(
    {
      name: driveName(input),
      parents: [folderId],
      // Google converts the uploaded text into a real Doc.
      mimeType: DOC_MIME,
      appProperties: { [KIND_PROP]: input.kind },
    },
    text,
  );

  const file = await googleFetch<DriveFile>(
    userId,
    `${UPLOAD}/files?uploadType=multipart&fields=${FIELDS}`,
    { method: "POST", headers, body },
  );

  await invalidate(cacheKey.notes(userId));

  const note = toNote(file, text);
  if (!note) throw new Error("Drive created the note but returned no id for it.");
  return note;
}

/**
 * Saves an existing note — a genuine in-place update.
 *
 * The file id, the Docs link, the creation date and anything else about the file
 * all survive, because this replaces the content of the note you already have
 * rather than making a new one. (Keep's API had no update method, which is why
 * the old implementation had to warn about losing labels and colours; there is
 * nothing to lose here.)
 */
export async function updateNote(userId: string, id: string, input: NoteInput): Promise<Note> {
  await requireDrive(userId);
  validate(input);

  const text = noteText(input);

  // No `parents` — a metadata update can't reassign them, and the note is already
  // filed in the right folder.
  const { headers, body } = multipart(
    {
      name: driveName(input),
      mimeType: DOC_MIME,
      appProperties: { [KIND_PROP]: input.kind },
    },
    text,
  );

  const file = await googleFetch<DriveFile>(
    userId,
    `${UPLOAD}/files/${encodeURIComponent(id)}?uploadType=multipart&fields=${FIELDS}`,
    { method: "PATCH", headers, body },
  );

  await invalidate(cacheKey.notes(userId));

  const note = toNote(file, text);
  if (!note) throw new Error("Drive saved the note but returned no id for it.");
  return note;
}

/**
 * Moves a note to Drive's trash, where it stays recoverable for 30 days.
 *
 * Deliberately a trash rather than `files.delete`, which is permanent.
 */
export async function trashNote(userId: string, id: string): Promise<void> {
  await requireDrive(userId);

  await googleFetch(userId, `${DRIVE}/files/${encodeURIComponent(id)}?fields=id`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ trashed: true }),
  });

  await invalidate(cacheKey.notes(userId));
}

/** Drops the cached list so the next read hits Google. */
export async function refreshNotes(userId: string): Promise<void> {
  await invalidate(cacheKey.notes(userId));
}

/**
 * Substring search across title, body and checklist lines.
 *
 * Done here rather than in the query because Drive's `q` can only match a file's
 * *name*, not the text inside a Doc — and the bodies are already in hand.
 */
export function searchNotes(notes: Note[], query: string): Note[] {
  const q = query.trim().toLowerCase();
  if (!q) return notes;

  return notes.filter((note) => {
    if (note.title.toLowerCase().includes(q)) return true;
    if (note.text.toLowerCase().includes(q)) return true;
    return note.items.some((item) => item.text.toLowerCase().includes(q));
  });
}

/** A short digest of recent notes, for the AI page's context block. */
export function notesDigest(notes: Note[], limit = 8): string {
  return notes
    .slice(0, limit)
    .map((note) => {
      const heading = note.title || "(untitled)";
      const body = note.items.length
        ? note.items
            .slice(0, 8)
            .map((i) => `${i.checked ? "[x]" : "[ ]"} ${i.text}`)
            .join("; ")
        : note.text.replace(/\s+/g, " ").slice(0, 200);
      return `- ${heading}: ${body}`;
    })
    .join("\n");
}
