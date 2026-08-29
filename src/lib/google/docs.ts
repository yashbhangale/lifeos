import "server-only";
import { googleFetch } from "@/lib/google/client";

const BASE = "https://docs.googleapis.com/v1";

/**
 * The Docs API returns a deeply nested structure, not text:
 *   body.content[] → paragraph → elements[] → textRun.content
 * So we walk it once into plain lines, keeping heading level so the journal can
 * be split into entries.
 *
 * Each line also carries its document indices, because writing to a Doc means
 * naming a position: `batchUpdate` takes indices, not text anchors.
 */

type TextRun = { content?: string };
type ParagraphElement = { textRun?: TextRun };
type Paragraph = {
  elements?: ParagraphElement[];
  paragraphStyle?: { namedStyleType?: string };
};
type StructuralElement = {
  startIndex?: number;
  endIndex?: number;
  paragraph?: Paragraph;
  table?: { tableRows?: { tableCells?: { content?: StructuralElement[] }[] }[] };
};
type DocsResponse = {
  title?: string;
  body?: { content?: StructuralElement[] };
};

export type Line = {
  text: string;
  headingLevel: number;
  /**
   * Document indices in **UTF-16 code units** — the same unit JavaScript's
   * `String.length` counts in, so index arithmetic against our own strings needs
   * no conversion.
   */
  startIndex: number;
  endIndex: number;
  /**
   * True for paragraphs inside a table cell. Their indices are nested inside the
   * table's own range, so they must never be used as an insertion anchor —
   * inserting there would drop text into a cell.
   */
  inTable: boolean;
};

function headingLevelOf(style: string | undefined): number {
  if (!style) return 0;
  const match = /^HEADING_([1-6])$/.exec(style);
  return match ? Number(match[1]) : 0;
}

function paragraphText(paragraph: Paragraph): string {
  return (paragraph.elements ?? [])
    .map((el) => el.textRun?.content ?? "")
    .join("")
    .replace(/\v/g, " ") // vertical tabs come from soft line breaks
    .trimEnd();
}

function walk(elements: StructuralElement[], out: Line[], inTable = false): void {
  for (const element of elements) {
    const startIndex = element.startIndex ?? 0;
    const endIndex = element.endIndex ?? startIndex;

    if (element.paragraph) {
      out.push({
        text: paragraphText(element.paragraph),
        headingLevel: headingLevelOf(element.paragraph.paragraphStyle?.namedStyleType),
        startIndex,
        endIndex,
        inTable,
      });
    }

    // Tables are rare in a journal but cheap to support. The table itself gets a
    // line so its outer indices stay visible to the append-position logic, then
    // its cells are walked as nested content.
    if (element.table) {
      out.push({ text: "", headingLevel: 0, startIndex, endIndex, inTable });

      for (const row of element.table.tableRows ?? []) {
        for (const cell of row.tableCells ?? []) {
          walk(cell.content ?? [], out, true);
        }
      }
    }
  }
}

export type JournalEntry = {
  /** The heading text, used as the entry title (usually a date). */
  heading: string;
  /** Parsed date if the heading looks like one, else null. */
  date: string | null;
  body: string;
  /** Where the heading paragraph starts — the insert point for a newer entry. */
  headingStartIndex: number;
  /** Just past this entry's last paragraph — the insert point for an append. */
  bodyEndIndex: number;
  /** Position in *document* order, unaffected by how `entries` is sorted. */
  docOrder: number;
};

export type Journal = {
  title: string;
  entries: JournalEntry[];
  /** Everything before the first heading. */
  preamble: string;
  /** Whole document as plain text — what the AI context builder trims from. */
  plainText: string;
  /** Heading level this doc uses per entry (1 or 2), or 0 if it has no headings. */
  splitLevel: number;
  /** The document body's end index. Not itself a writable position. */
  endIndex: number;
  /** True when the document stores newest entries at the top. */
  newestFirst: boolean;
  /** True when the final paragraph is blank, which changes how we append. */
  endsBlank: boolean;
};

/**
 * Very deliberately simple date detection. Recognises the shapes people actually
 * write journal headings in; anything unrecognised still becomes an entry, just
 * without a sortable date.
 */
function parseHeadingDate(heading: string): string | null {
  const s = heading.trim();

  // 2026-08-23  /  2026/08/23
  const iso = /(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(s);
  if (iso) {
    const [, y, m, d] = iso;
    return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  }

  // 23/08/2026  /  23-08-2026. Day-first by default, matching the en-GB
  // formatting the rest of the app uses, but a value above 12 in either slot
  // settles it unambiguously.
  const numeric = /\b(\d{1,2})[-/](\d{1,2})[-/](\d{4})\b/.exec(s);
  if (numeric) {
    const [, a, b, y] = numeric;
    const first = Number(a);
    const second = Number(b);
    const [day, month] = first > 12 ? [a, b] : second > 12 ? [b, a] : [a, b];
    if (Number(month) >= 1 && Number(month) <= 12 && Number(day) >= 1 && Number(day) <= 31) {
      return `${y}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
    }
    return null;
  }

  // 23 August 2026  /  23 Aug 2026  /  August 23, 2026  /  Aug 23 2026
  const months =
    "january|february|march|april|may|june|july|august|september|october|november|december";
  const dayFirst = new RegExp(`\\b(\\d{1,2})\\s+(${months})\\w*\\s+(\\d{4})`, "i").exec(s);
  const monthFirst = new RegExp(`\\b(${months})\\w*\\s+(\\d{1,2}),?\\s+(\\d{4})`, "i").exec(s);

  const match = dayFirst
    ? { day: dayFirst[1], month: dayFirst[2], year: dayFirst[3] }
    : monthFirst
      ? { day: monthFirst[2], month: monthFirst[1], year: monthFirst[3] }
      : null;

  if (!match) return null;

  const index = months.split("|").findIndex((m) => m.startsWith(match.month.toLowerCase()));
  if (index < 0) return null;

  return `${match.year}-${String(index + 1).padStart(2, "0")}-${match.day.padStart(2, "0")}`;
}

/**
 * Splits the document on its highest-level headings actually in use, so a doc
 * using H1 per day and one using H2 per day both work.
 */
export function parseJournal(title: string, lines: Line[]): Journal {
  const usedLevels = lines.filter((l) => l.headingLevel > 0 && !l.inTable).map((l) => l.headingLevel);
  const splitLevel = usedLevels.length > 0 ? Math.min(...usedLevels) : 0;

  const endIndex = lines.reduce((max, l) => Math.max(max, l.endIndex), 1);
  const lastLine = lines.filter((l) => !l.inTable).at(-1);
  const endsBlank = !lastLine || lastLine.text.trim() === "";

  const entries: JournalEntry[] = [];
  const preamble: string[] = [];
  let current: { heading: Line; body: Line[] } | null = null;

  const flush = (): void => {
    if (!current) return;

    // Anchor on the widest end index among this entry's own paragraphs, ignoring
    // table interiors. Their indices sit inside the table's range, so a max over
    // everything else still lands past the table.
    const anchors = current.body.filter((l) => !l.inTable);
    const bodyEndIndex = anchors.reduce((max, l) => Math.max(max, l.endIndex), current.heading.endIndex);

    entries.push({
      heading: current.heading.text.trim(),
      date: parseHeadingDate(current.heading.text),
      body: current.body
        .map((l) => l.text)
        .join("\n")
        .trim(),
      headingStartIndex: current.heading.startIndex,
      bodyEndIndex,
      docOrder: entries.length,
    });
  };

  for (const line of lines) {
    const isSplit =
      splitLevel > 0 && !line.inTable && line.headingLevel === splitLevel && line.text.trim();

    if (isSplit) {
      flush();
      current = { heading: line, body: [] };
      continue;
    }

    if (current) current.body.push(line);
    else if (line.text.trim()) preamble.push(line.text);
  }

  flush();

  const plainText = lines
    .map((l) => l.text)
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  // Which end new entries belong at. Comparing only the first and last dated
  // entry is deliberate: it's cheap, deterministic, and a journal that isn't
  // monotonically ordered has no "correct" answer anyway. Fewer than two dated
  // entries means we can't tell, and appending is the safer default.
  const datedInDocOrder = entries.filter((e) => e.date);
  const newestFirst =
    datedInDocOrder.length >= 2 &&
    datedInDocOrder[0].date! > datedInDocOrder[datedInDocOrder.length - 1].date!;

  // Newest first when we could read dates; otherwise trust document order,
  // reversed on the assumption that new entries get appended.
  const dated = entries.filter((e) => e.date);
  if (dated.length >= entries.length / 2) {
    entries.sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
  } else {
    entries.reverse();
  }

  return {
    title,
    entries,
    preamble: preamble.join("\n").trim(),
    plainText,
    splitLevel,
    endIndex,
    newestFirst,
    endsBlank,
  };
}

const DOC_FIELDS =
  `title,body(content(startIndex,endIndex` +
  `,paragraph(elements(textRun(content)),paragraphStyle(namedStyleType))` +
  `,table(tableRows(tableCells(content)))))`;

export async function fetchJournal(userId: string, documentId: string): Promise<Journal> {
  const doc = await googleFetch<DocsResponse>(
    userId,
    `${BASE}/documents/${encodeURIComponent(documentId)}?fields=${DOC_FIELDS}`,
  );

  const lines: Line[] = [];
  walk(doc.body?.content ?? [], lines);

  return parseJournal(doc.title ?? "Journal", lines);
}

/** Case-insensitive substring search across entries, with a short snippet. */
export function searchJournal(
  journal: Journal,
  query: string,
  limit = 20,
): { entry: JournalEntry; snippet: string }[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];

  const results: { entry: JournalEntry; snippet: string }[] = [];

  for (const entry of journal.entries) {
    const haystack = `${entry.heading}\n${entry.body}`;
    const at = haystack.toLowerCase().indexOf(q);
    if (at < 0) continue;

    const from = Math.max(0, at - 60);
    const snippet =
      (from > 0 ? "…" : "") +
      haystack.slice(from, at + q.length + 120).replace(/\s+/g, " ").trim() +
      "…";

    results.push({ entry, snippet });
    if (results.length >= limit) break;
  }

  return results;
}

/* ------------------------------------------------------------------------- *
 * Writes
 *
 * Every write here is a pure **insert**. Nothing is replaced and nothing is
 * deleted, which means the app cannot flatten the Doc's existing formatting or
 * lose text, and it never has to touch `deleteContentRange` (whose "cannot
 * delete the last paragraph's newline" rule is a classic source of 400s).
 *
 * Two rules make this safe:
 *
 * 1. **Never trust an index that came from the browser.** Doc indices shift on
 *    every edit — including edits made in Google Docs itself while a page sits
 *    open. Each write re-reads the document and recomputes positions, matching
 *    the target entry by its heading text.
 * 2. **Always state the paragraph style explicitly.** Text inserted at a
 *    heading boundary inherits the *heading* style, so a new entry's body would
 *    silently become a giant H1 unless we set NORMAL_TEXT ourselves.
 * ------------------------------------------------------------------------- */

type NewParagraph = { text: string; style: "heading" | "body" };

type PlannedInsert = {
  index: number;
  text: string;
  styles: { startIndex: number; endIndex: number; style: "heading" | "body" }[];
};

/**
 * Works out the exact `insertText` payload and the ranges to restyle afterwards.
 *
 * The fiddly part is the document's final newline. It always exists and is not
 * a writable position, so appending means inserting *before* it and supplying a
 * leading newline to close off the previous paragraph — unless that last
 * paragraph is already blank, in which case it can host our first line.
 */
function planInsert(journal: Journal, at: number, paragraphs: NewParagraph[]): PlannedInsert {
  // Index 0 is the document itself, not a position in the body.
  const index = Math.max(1, Math.min(at, journal.endIndex - 1));
  const atEnd = index >= journal.endIndex - 1;

  const lead = atEnd && !journal.endsBlank ? "\n" : "";
  // Mid-document inserts need a newline to separate them from what follows.
  // At the end, the document's own final newline already does that job.
  const trail = atEnd ? "" : "\n";

  const text = lead + paragraphs.map((p) => p.text).join("\n") + trail;

  const styles: PlannedInsert["styles"] = [];
  let cursor = index + lead.length;

  for (const paragraph of paragraphs) {
    // +1 for the newline terminating the paragraph. For the last paragraph of an
    // append that newline is the document's pre-existing one, which sits
    // immediately after our text either way.
    const length = paragraph.text.length + 1;
    styles.push({ startIndex: cursor, endIndex: cursor + length, style: paragraph.style });
    cursor += length;
  }

  return { index, text, styles };
}

function buildRequests(journal: Journal, plan: PlannedInsert): unknown[] {
  const headingStyle = journal.splitLevel === 2 ? "HEADING_2" : "HEADING_1";

  const requests: unknown[] = [
    { insertText: { location: { index: plan.index }, text: plan.text } },
  ];

  for (const range of plan.styles) {
    const namedStyleType = range.style === "heading" ? headingStyle : "NORMAL_TEXT";

    requests.push({
      updateParagraphStyle: {
        range: { startIndex: range.startIndex, endIndex: range.endIndex },
        paragraphStyle: { namedStyleType },
        fields: "namedStyleType",
      },
    });

    // Inserted runs also inherit *character* formatting from the insertion
    // point, which the named style alone won't undo. Clearing these four means
    // appending under a bold line doesn't produce bold body text. Font and
    // colour are left alone so the document's theme still applies.
    if (range.style === "body") {
      requests.push({
        updateTextStyle: {
          range: { startIndex: range.startIndex, endIndex: range.endIndex },
          textStyle: {},
          fields: "bold,italic,underline,strikethrough",
        },
      });
    }
  }

  return requests;
}

async function batchUpdate(userId: string, documentId: string, requests: unknown[]): Promise<void> {
  if (requests.length === 0) return;

  await googleFetch(
    userId,
    `${BASE}/documents/${encodeURIComponent(documentId)}:batchUpdate`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requests }),
    },
  );
}

/** Splits a textarea's contents into Doc paragraphs, dropping blank runs. */
function bodyParagraphs(body: string): NewParagraph[] {
  return body
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((text) => text.trimEnd())
    .filter((text, i, all) => text !== "" || (i > 0 && all[i - 1] !== ""))
    .map((text) => ({ text, style: "body" as const }));
}

export class JournalWriteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "JournalWriteError";
  }
}

/**
 * Adds a whole new entry, at whichever end of the document matches its existing
 * ordering. Returns the heading that was written.
 */
export async function appendJournalEntry(
  userId: string,
  documentId: string,
  heading: string,
  body: string,
): Promise<void> {
  const journal = await fetchJournal(userId, documentId);

  const paragraphs: NewParagraph[] = [
    { text: heading, style: "heading" },
    ...bodyParagraphs(body),
  ];

  // Newest-first documents get the entry above the current top one; everything
  // else is appended, which is also the fallback when the order is unreadable.
  const top = journal.entries.find((e) => e.docOrder === 0);
  const at = journal.newestFirst && top ? top.headingStartIndex : journal.endIndex - 1;

  await batchUpdate(userId, documentId, buildRequests(journal, planInsert(journal, at, paragraphs)));
}

/**
 * Adds text to the end of an existing entry, found by exact heading match. If a
 * document somehow contains the same heading twice, the first in document order
 * wins — arbitrary, but stable across calls.
 */
export async function appendToJournalEntry(
  userId: string,
  documentId: string,
  heading: string,
  text: string,
): Promise<void> {
  const journal = await fetchJournal(userId, documentId);

  const wanted = heading.trim();
  const matches = journal.entries.filter((e) => e.heading === wanted);
  const entry = matches.sort((a, b) => a.docOrder - b.docOrder)[0];

  if (!entry) {
    throw new JournalWriteError(
      `No entry titled “${wanted}” in this document any more — it may have been ` +
        `renamed in Google Docs. Reload the page and try again.`,
    );
  }

  await batchUpdate(
    userId,
    documentId,
    buildRequests(journal, planInsert(journal, entry.bodyEndIndex, bodyParagraphs(text))),
  );
}

/** True when the document already has an entry under this heading. */
export function hasEntry(journal: Journal, heading: string): boolean {
  const wanted = heading.trim();
  return journal.entries.some((e) => e.heading === wanted);
}
