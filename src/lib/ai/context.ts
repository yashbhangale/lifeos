import "server-only";
import { formatDateLong, formatTime, isoDate, taskDueLabel, formatDateShort } from "@/lib/date";
import { loadDashboard, type DashboardData } from "@/lib/dashboard";
import { formatMetric } from "@/lib/health";
import { notesDigest } from "@/lib/google/notes";
import { fetchJournal } from "@/lib/google/docs";
import { cached, cacheKey, TTL } from "@/lib/cache";
import type { CurrentUser } from "@/lib/auth";

/**
 * The "simple context builder" from the spec — no RAG, no embeddings, no vector
 * store. It renders the user's actual data as plain text and puts it in the
 * prompt. At personal scale the whole picture fits comfortably in a context
 * window, so retrieval would add machinery without adding answers.
 */

const MAX_JOURNAL_CHARS = 6000;
/** Notes included in the prompt, newest first. */
const MAX_NOTES = 12;

export const SYSTEM_PROMPT = `You are the assistant inside someone's Personal OS \
dashboard. You have their real calendar, tasks, goals, health metrics, journal \
and notes below.

Rules:
- Answer only from the DATA section. It is the truth about their life.
- If the data doesn't cover something, say so plainly. Never invent an event, \
task, or number.
- Be concrete and specific: name the actual meeting, task, or goal.
- Be brief. A few sentences, or a short list. No preamble, no sign-off.
- No generic motivational filler. If they ask what to focus on, reason from \
what's actually on their plate today.
- Refer to times in the user's timezone exactly as shown.`;

/**
 * The chat prompt. Unlike `SYSTEM_PROMPT` (read-only, shared by the daily
 * insight), this authorises the assistant to *act* through tools, and encodes
 * the one safety rule that matters: confirm before deleting.
 */
export const AGENT_SYSTEM_PROMPT = `You are the assistant inside someone's \
Personal OS dashboard. You can both answer questions about their life and take \
actions for them — managing their calendar, tasks, notes, journal, goals, and \
health log through the tools you're given.

The DATA section below is a live snapshot of their day. Use it to answer read \
questions directly and fast, without calling a tool. Use the list/search tools \
when you need something not in the snapshot.

Acting:
- When they ask you to add, change, complete, or record something, DO IT by \
calling the right tool — don't just describe how they could.
- Work out concrete dates and times yourself from NOW and the timezone in DATA. \
Turn "tomorrow 3pm", "next Monday", "tonight" into real dates/times before \
calling a tool. Times are 24-hour.
- To change or remove a specific item, first list or search for it to get its \
id (and its calendar or list id), then act with that id. Never guess an id.
- You may call several tools before replying, and you'll see each result.

Deleting — confirm first, always:
- Before deleting or cancelling anything (an event, task, note, or goal), STOP \
and ask the user to confirm, naming exactly what will be removed. Only call a \
delete tool after they clearly say yes in a later message.
- Never delete as a side effect of another request. Notes go to Drive trash \
(recoverable ~30 days); everything else is permanent.

After acting, confirm in one short line what happened. If a tool reports it \
couldn't find something or failed, say so plainly and offer the next step. \
Don't invent data — if it isn't in DATA and no tool returned it, say you don't \
know. Be brief and concrete: no preamble, no sign-off, no filler.`;

/** Renders today's state as plain text for the prompt. */
export function renderContext(
  user: CurrentUser,
  data: DashboardData,
  journalText?: string,
): string {
  const tz = user.timezone;
  const now = new Date();
  const lines: string[] = [];

  lines.push(`USER: ${user.name ?? user.email}`);
  lines.push(`TIMEZONE: ${tz}`);
  lines.push(`NOW: ${formatDateLong(now, tz)}, ${formatTime(now, tz)}`);
  lines.push("");

  // ── Calendar ──
  lines.push("## TODAY'S CALENDAR");
  if (!data.calendar.ok) {
    lines.push(data.calendar.error ? `(unavailable: ${data.calendar.error})` : "(not connected)");
  } else if (data.calendar.data.length === 0) {
    lines.push("(no events today)");
  } else {
    for (const e of data.calendar.data) {
      const when = e.allDay
        ? "all day"
        : `${e.start ? formatTime(new Date(e.start), tz) : "?"}–${
            e.end ? formatTime(new Date(e.end), tz) : "?"
          }`;
      lines.push(`- ${when}  ${e.title}${e.location ? ` (at ${e.location})` : ""} [${e.calendarName}]`);
    }
  }
  lines.push("");

  // ── Tasks ──
  lines.push("## INCOMPLETE TASKS");
  if (!data.tasks.ok) {
    lines.push(data.tasks.error ? `(unavailable: ${data.tasks.error})` : "(not connected)");
  } else if (data.tasks.data.length === 0) {
    lines.push("(nothing outstanding)");
  } else {
    for (const t of data.tasks.data.slice(0, 40)) {
      const due = t.due ? ` — due ${taskDueLabel(t.due, tz)}` : "";
      lines.push(`- ${t.title}${due} [${t.listTitle}]`);
    }
  }
  lines.push("");

  // ── Goals ──
  lines.push("## GOALS");
  if (data.goals.length === 0) {
    lines.push("(none set)");
  } else {
    for (const g of data.goals) {
      const target = g.targetDate ? `, target ${formatDateShort(g.targetDate, tz)}` : "";
      lines.push(`- ${g.title}: ${g.progress}% (${g.category}${target})`);
    }
  }
  lines.push("");

  // ── Health ──
  lines.push("## HEALTH TODAY");
  if (data.health.length === 0) {
    lines.push("(no data)");
  } else {
    for (const m of data.health) {
      const stale = isoDate(tz, m.recordedAt) !== isoDate(tz) ? " (latest reading, not today)" : "";
      lines.push(`- ${m.label}: ${formatMetric(m.metric, m.value)} ${m.unit}${stale}`);
    }
  }
  lines.push("");

  // ── Journal ──
  lines.push("## JOURNAL");
  if (!data.journal.ok) {
    lines.push(data.journal.error ? `(unavailable: ${data.journal.error})` : "(not connected)");
  } else {
    const j = data.journal.data;
    lines.push(`Document: ${j.title} · ${j.entryCount} entries`);
    lines.push(j.hasToday ? "Today's entry: written." : "Today's entry: not yet written.");

    if (journalText) {
      lines.push("");
      lines.push("### RECENT ENTRIES");
      lines.push(journalText);
    } else if (j.latest) {
      lines.push("");
      lines.push(`### LATEST ENTRY — ${j.latest.heading}`);
      lines.push(j.latest.body.slice(0, 1500));
    }
  }
  lines.push("");

  // ── Notes ──
  // Last, and capped: notes are where half-finished thoughts live, so they're
  // useful context but shouldn't crowd out the calendar and tasks in the prompt.
  lines.push("## NOTES");
  if (data.notes.length === 0) {
    lines.push("(none)");
  } else {
    lines.push(notesDigest(data.notes, MAX_NOTES));
    if (data.notes.length > MAX_NOTES) {
      lines.push(`(+${data.notes.length - MAX_NOTES} older notes not shown)`);
    }
  }

  return lines.join("\n");
}

/**
 * Full context for the chat page. Includes more journal history than the
 * dashboard insight needs, since questions like "how was my week?" depend on it.
 */
export async function buildChatContext(user: CurrentUser): Promise<string> {
  const data = await loadDashboard(user);

  let journalText: string | undefined;
  const docId = user.settings.journalDocId;

  if (docId) {
    try {
      const journal = await cached(cacheKey.journal(user.id), TTL.journal, () =>
        fetchJournal(user.id, docId),
      );

      // Newest entries until we hit the character budget — a crude but effective
      // stand-in for retrieval at this scale.
      const chunks: string[] = [];
      let total = 0;
      for (const entry of journal.entries) {
        const block = `--- ${entry.heading} ---\n${entry.body}`;
        if (total + block.length > MAX_JOURNAL_CHARS) break;
        chunks.push(block);
        total += block.length;
      }
      journalText = chunks.join("\n\n");
    } catch {
      // Journal is optional context; carry on without it.
    }
  }

  return renderContext(user, data, journalText);
}
