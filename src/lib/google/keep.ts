import "server-only";
import { db } from "@/lib/db";
import { cacheKey, cached, invalidate, TTL } from "@/lib/cache";
import { GoogleApiError, googleFetch } from "@/lib/google/client";
import { GoogleAuthError, grantedApis } from "@/lib/google/oauth";

/**
 * Google Keep — read, create, replace and delete.
 *
 * ## UNREFERENCED — kept for reference only
 *
 * Nothing imports this module. Notes are backed by Google Drive instead, in
 * [`notes.ts`](./notes.ts).
 *
 * The reason is not a bug in here: the Keep API is **Workspace-only**. Google
 * documents two authorization paths — domain-wide delegation via a service
 * account, and admin-approved OAuth for a domain — and both need a Workspace
 * domain with an administrator. On a consumer `@gmail.com` account
 * `.../auth/keep` is never rendered on the consent screen, and because Google
 * fails a request wholesale when any one scope is ungrantable, the entire
 * sign-in dies with `Error 400: invalid_scope` on Google's own page. Enabling
 * `keep.googleapis.com` in Cloud Console is necessary but does not change this.
 *
 * If this app is ever run on a Workspace domain, the code below is complete and
 * works — rewire `src/actions/notes.ts` and the Notes page back to it. Drive is
 * still the better backend on two counts, both documented below as things Keep
 * cannot do: real in-place editing, and recoverable deletes.
 *
 * ---
 *
 * Keep is where quick thoughts land: the ones too small for a journal entry and
 * too vague for a task. Surfacing them here means the dashboard shows what you
 * actually wrote down, and the AI page can use them as context.
 *
 * ## What the API can and can't do
 *
 * The v1 API exposes exactly four note methods — `create`, `get`, `list` and
 * `delete`. **There is no `update` or `patch`.** Only `title` and `body` are
 * writable at all; `name`, `createTime`, `attachments` and `permissions` are all
 * marked output-only.
 *
 * So "edit a note" has to be create-then-delete, which mints a *new* note id and
 * cannot carry over anything the API won't let us write: attachments, labels,
 * colour, pinned state, reminders and collaborators. `replaceNote` does exactly
 * that, and refuses outright when the note holds something it would destroy —
 * see the comment on it. Silently losing a photo off a note is not a trade this
 * app makes on your behalf.
 *
 * `delete` is also **permanent**: there is no trash-it method, so a deleted note
 * does not land in Keep's bin and cannot be recovered. Callers confirm first.
 *
 * ## Access
 *
 * Writes need `.../auth/keep`; an older grant holding `.../auth/keep.readonly`
 * still lists notes and is reported as read-only rather than broken. Every call
 * reports Google's actual answer — including a 403 — so the Notes page can say
 * what happened instead of showing an empty list.
 */

const BASE = "https://keep.googleapis.com/v1";

// Google's documented limits. Enforced here so an over-long note fails with a
// sentence you can act on rather than a 400 from Google.
const MAX_TITLE = 1000;
const MAX_TEXT = 20_000;
const MAX_ITEM_TEXT = 1000;
const MAX_ITEMS = 999;

/** One line of a checklist note. Keep allows exactly one level of nesting. */
export type KeepListItem = { text: string; checked: boolean; nested: boolean };

export type KeepNote = {
  id: string;
  title: string;
  /** Body text for a text note; `""` for a checklist. */
  text: string;
  /** Checklist lines; `[]` for a text note. */
  items: KeepListItem[];
  attachments: number;
  /**
   * People the note is shared with, excluding you. Keep always reports at least
   * one permission (the owner), so this is `permissions.length - 1` floored at 0.
   */
  collaborators: number;
  createdAt: string;
  updatedAt: string;
  url: string;
};

/** What the composer and the editor send back. */
export type KeepNoteInput =
  | { kind: "text"; title: string; text: string }
  | { kind: "list"; title: string; items: KeepListItem[] };

export type NotesResult = {
  notes: KeepNote[];
  error?: string;
  /** True when the grant has no Keep scope at all, so the page offers consent. */
  needsConsent?: boolean;
  /**
   * True when the grant includes the read/write scope. Absent is treated as
   * read-only by callers, which is the safe default.
   */
  canWrite?: boolean;
};

// ─── Wire types ──────────────────────────────────────────────────────────────

type ApiTextContent = { text?: string };
type ApiListItem = {
  text?: ApiTextContent;
  checked?: boolean;
  childListItems?: ApiListItem[];
};

type ApiNote = {
  name?: string;
  title?: string;
  createTime?: string;
  updateTime?: string;
  trashed?: boolean;
  attachments?: unknown[];
  permissions?: unknown[];
  body?: {
    text?: ApiTextContent;
    list?: { listItems?: ApiListItem[] };
  };
};

function flattenItems(items: ApiListItem[] | undefined, nested = false): KeepListItem[] {
  const out: KeepListItem[] = [];
  for (const item of items ?? []) {
    const text = item.text?.text?.trim();
    if (text) out.push({ text, checked: item.checked === true, nested });
    // Keep only nests one level, so this recursion can't run away.
    if (!nested) out.push(...flattenItems(item.childListItems, true));
  }
  return out;
}

function normalise(note: ApiNote): KeepNote | null {
  // `notes/NOTE_ID` — the id after the slash is what the web UI addresses.
  const id = (note.name ?? "").split("/")[1];
  if (!id) return null;

  return {
    id,
    title: note.title?.trim() ?? "",
    text: note.body?.text?.text?.trim() ?? "",
    items: flattenItems(note.body?.list?.listItems),
    attachments: note.attachments?.length ?? 0,
    collaborators: Math.max(0, (note.permissions?.length ?? 1) - 1),
    createdAt: note.createTime ?? "",
    updatedAt: note.updateTime ?? note.createTime ?? "",
    // Deep link into Keep. If Google ever changes the fragment format this
    // lands on the Keep home page, which is a harmless place to land.
    url: `https://keep.google.com/#NOTE/${encodeURIComponent(id)}`,
  };
}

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
 * Editing a checklist through one textarea rather than per-item checkboxes is a
 * deliberate consequence of the API having no update method: every save is a
 * create-then-delete, so making each checkbox tick its own round trip would
 * churn a new note id per click.
 */
export function parseChecklist(source: string): KeepListItem[] {
  const items: KeepListItem[] = [];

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

/** The inverse of `parseChecklist`, for pre-filling the edit form. */
export function formatChecklist(items: KeepListItem[]): string {
  return items
    .map((item) => `${item.nested ? "  " : ""}[${item.checked ? "x" : " "}] ${item.text}`)
    .join("\n");
}

// ─── Request bodies ──────────────────────────────────────────────────────────

/**
 * Builds the `body` half of a Note.
 *
 * Nesting is reconstructed positionally: an indented line attaches to the most
 * recent top-level line. An indented line with nothing above it has no parent to
 * attach to, so it's promoted to top level rather than dropped.
 */
function toApiBody(input: KeepNoteInput): ApiNote["body"] {
  if (input.kind === "text") {
    return { text: { text: input.text.slice(0, MAX_TEXT) } };
  }

  const listItems: ApiListItem[] = [];

  for (const item of input.items.slice(0, MAX_ITEMS)) {
    const wire: ApiListItem = {
      text: { text: item.text.slice(0, MAX_ITEM_TEXT) },
      checked: item.checked,
    };
    const parent = listItems[listItems.length - 1];

    if (item.nested && parent) {
      parent.childListItems = [...(parent.childListItems ?? []), wire];
    } else {
      listItems.push(wire);
    }
  }

  return { list: { listItems } };
}

/** Rejects input Google would only reject more cryptically. */
function validate(input: KeepNoteInput): void {
  if (input.title.length > MAX_TITLE) {
    throw new Error(`Title is too long — Keep allows ${MAX_TITLE} characters.`);
  }

  if (input.kind === "text") {
    if (!input.title.trim() && !input.text.trim()) {
      throw new Error("Give the note a title or some text.");
    }
    if (input.text.length > MAX_TEXT) {
      throw new Error(`Note is too long — Keep allows ${MAX_TEXT} characters.`);
    }
    return;
  }

  if (!input.title.trim() && input.items.length === 0) {
    throw new Error("Give the checklist a title or at least one item.");
  }
  if (input.items.length > MAX_ITEMS) {
    throw new Error(`Too many items — Keep allows ${MAX_ITEMS} per note.`);
  }
}

// ─── Reads ───────────────────────────────────────────────────────────────────

/** Guardrail: enough notes to be useful, few enough to render and cache sanely. */
const PAGE_SIZE = 100;
const MAX_PAGES = 4;

async function listNotes(userId: string): Promise<KeepNote[]> {
  const notes: KeepNote[] = [];
  let pageToken: string | undefined;
  let pages = 0;

  do {
    const params = new URLSearchParams({
      pageSize: String(PAGE_SIZE),
      // `filter` accepts createTime, updateTime, trashTime and trashed. Only the
      // last is useful here: a delta read on updateTime can't report a note that
      // was *deleted* since, so it would leave stale rows in the cache forever.
      // At personal scale a full read of a few hundred notes is cheap enough that
      // correctness wins.
      filter: "trashed = false",
    });
    if (pageToken) params.set("pageToken", pageToken);

    const res = await googleFetch<{ notes?: ApiNote[]; nextPageToken?: string }>(
      userId,
      `${BASE}/notes?${params.toString()}`,
    );

    for (const raw of res.notes ?? []) {
      if (raw.trashed) continue;
      const note = normalise(raw);
      if (note) notes.push(note);
    }

    pageToken = res.nextPageToken || undefined;
  } while (pageToken && ++pages < MAX_PAGES);

  // Most recently touched first — Keep's own default, and the useful one.
  return notes.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

function describe(err: unknown): string {
  if (err instanceof GoogleAuthError) {
    return "Google wouldn't accept the Keep permission. Reconnect Keep to grant it again.";
  }

  if (err instanceof GoogleApiError) {
    if (err.code === "SERVICE_DISABLED") {
      return "Enable the Google Keep API under APIs & Services → Library in your Cloud project, then reload.";
    }
    if (err.status === 403) {
      // Two very different causes land on the same status, and the fix for the
      // first is a checkbox in Cloud Console, so lead with that.
      return `Google refused access to Keep for this account (403). Check that the Keep API is enabled for your Cloud project; if it is, this account may not be eligible — Google documents the Keep API for Workspace domains. Google's message: ${err.message}`;
    }
    if (err.status === 401) {
      // Keep is granted from the Notes page, not at sign-in, so signing out and
      // back in wouldn't add it.
      return "The Keep permission isn't in your current grant. Reconnect Keep to add it.";
    }
    return `Keep returned ${err.status}: ${err.message}`;
  }

  return err instanceof Error ? err.message : "Couldn't reach Google Keep.";
}

/** What the stored grant allows: nothing, reads only, or reads and writes. */
export async function keepAccess(userId: string): Promise<{ read: boolean; write: boolean }> {
  const account = await db.account.findUnique({ where: { userId }, select: { scope: true } });
  const granted = grantedApis(account?.scope);
  return { read: granted.keep, write: granted.keepWrite };
}

/** Whether the stored grant includes any Keep scope. */
export async function keepConnection(userId: string): Promise<boolean> {
  return (await keepAccess(userId)).read;
}

/**
 * Notes for the Notes page and the dashboard, cached for `TTL.notes`.
 *
 * Failures are returned, not thrown: "Keep isn't available for this account" is
 * a state the page needs to render, not an exception. Errors are deliberately
 * *not* cached, so fixing the cause (enabling the API, re-consenting) shows up
 * on the next reload instead of five minutes later.
 */
export async function keepNotes(userId: string): Promise<NotesResult> {
  const access = await keepAccess(userId);
  if (!access.read) {
    return { notes: [], needsConsent: true, canWrite: false };
  }

  try {
    const notes = await cached(cacheKey.notes(userId), TTL.notes, () => listNotes(userId));
    return { notes, canWrite: access.write };
  } catch (err) {
    if (process.env.NODE_ENV === "development") {
      console.error("[keep notes]", err);
    }
    return { notes: [], error: describe(err), canWrite: access.write };
  }
}

/** One note, straight from Google — no cache, because writes read it back. */
async function fetchNote(userId: string, id: string): Promise<KeepNote> {
  const res = await googleFetch<ApiNote>(userId, `${BASE}/notes/${encodeURIComponent(id)}`);
  const note = normalise(res);
  if (!note) throw new Error("Keep returned a note without an id.");
  return note;
}

// ─── Writes ──────────────────────────────────────────────────────────────────

/**
 * Guards every write. Checked before the request so an older read-only grant
 * gets a sentence naming the fix, not a 403 after you've typed a note out.
 */
async function requireWrite(userId: string): Promise<void> {
  const access = await keepAccess(userId);
  if (access.write) return;

  throw new GoogleAuthError(
    access.read
      ? "Your Keep permission is read-only. Reconnect Keep to grant editing."
      : "Keep isn't connected. Grant access to Keep first.",
  );
}

export async function createNote(userId: string, input: KeepNoteInput): Promise<KeepNote> {
  await requireWrite(userId);
  validate(input);

  const res = await googleFetch<ApiNote>(userId, `${BASE}/notes`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: input.title.trim(), body: toApiBody(input) }),
  });

  await invalidate(cacheKey.notes(userId));

  const note = normalise(res);
  if (!note) throw new Error("Keep created the note but returned no id for it.");
  return note;
}

/**
 * Permanently deletes a note.
 *
 * The API has no trash operation, so this does not put the note in Keep's bin —
 * it is gone. Callers confirm before calling.
 */
export async function deleteNote(userId: string, id: string): Promise<void> {
  await requireWrite(userId);
  await googleFetch(userId, `${BASE}/notes/${encodeURIComponent(id)}`, { method: "DELETE" });
  await invalidate(cacheKey.notes(userId));
}

/**
 * The closest thing to an edit the API allows: create the new version, then
 * delete the old one.
 *
 * **Create first, delete second.** If the delete fails you're left with a
 * duplicate, which is annoying and fixable. The other order risks losing the
 * note entirely, which isn't.
 *
 * **It refuses rather than destroys.** `notes.create` only accepts `title` and
 * `body`, so anything else on the note cannot be carried across. Attachments and
 * collaborators are the two the API lets us *detect*, and both are things you'd
 * be furious to lose silently, so a note holding either is rejected with a
 * pointer to Keep itself. Labels, colour, pinned state and reminders aren't
 * exposed by the API at all — they're lost by any replace, which is why the UI
 * says so before you commit to one.
 *
 * The returned note has a **new id**; the caller must not reuse the old one.
 */
export async function replaceNote(
  userId: string,
  id: string,
  input: KeepNoteInput,
): Promise<KeepNote> {
  await requireWrite(userId);
  validate(input);

  const existing = await fetchNote(userId, id);

  if (existing.attachments > 0) {
    throw new Error(
      `This note has ${existing.attachments} attachment${existing.attachments === 1 ? "" : "s"}. ` +
        "The Keep API can't copy attachments to a new note and editing here would " +
        "lose them, so edit this one in Keep instead.",
    );
  }

  if (existing.collaborators > 0) {
    throw new Error(
      "This note is shared with someone else. Editing here would replace it with a " +
        "new note that isn't shared, so edit it in Keep instead.",
    );
  }

  const created = await createNote(userId, input);

  try {
    await deleteNote(userId, id);
  } catch (err) {
    if (process.env.NODE_ENV === "development") {
      console.error("[keep replace: old note survived]", err);
    }
    throw new Error(
      "Saved as a new note, but couldn't delete the old one — you now have both. " +
        "Delete whichever you don't want.",
    );
  }

  return created;
}

/** Drops the cached list so the next read hits Google. */
export async function refreshNotes(userId: string): Promise<void> {
  await invalidate(cacheKey.notes(userId));
}

/**
 * Substring search across title, body and checklist lines.
 *
 * Done here rather than in the query because the Keep API's `filter` parameter
 * only understands timestamps and `trashed` — there is no server-side text
 * search to call.
 */
export function searchNotes(notes: KeepNote[], query: string): KeepNote[] {
  const q = query.trim().toLowerCase();
  if (!q) return notes;

  return notes.filter((note) => {
    if (note.title.toLowerCase().includes(q)) return true;
    if (note.text.toLowerCase().includes(q)) return true;
    return note.items.some((item) => item.text.toLowerCase().includes(q));
  });
}

/** A short digest of recent notes, for the AI page's context block. */
export function notesDigest(notes: KeepNote[], limit = 8): string {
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
