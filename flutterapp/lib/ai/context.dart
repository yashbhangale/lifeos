/// Turns the user's real data into the plain-text block the model reads. PORT of
/// `src/lib/ai/context.ts`.
///
/// The "simple context builder" from the spec — no RAG, no embeddings, no vector
/// store. At personal scale the whole picture fits in a context window, so
/// retrieval would add machinery without adding answers: [renderContext] just
/// renders the dashboard snapshot as text, and [buildChatContext] fronts it with
/// a slice of recent journal history for the chat page.
///
/// The two system prompts are ported **verbatim** — [AGENT_SYSTEM_PROMPT] in
/// particular encodes the confirm-before-deleting rule that is enforced by prose,
/// not code (plan risk-rule #11), so its wording must not drift.
library;

import '../core/date.dart';
import '../core/metrics.dart';
import '../core/result.dart';
import '../data/services.dart';
import '../features/auth/session.dart';
import '../features/dashboard/dashboard_repository.dart';
import '../google/docs.dart';
import '../google/notes.dart';

/// Newest-first journal characters allowed into the chat context.
const int _maxJournalChars = 6000;

/// Notes included in the prompt, newest first.
const int _maxNotes = 12;

// ignore: constant_identifier_names
const String SYSTEM_PROMPT =
    "You are the assistant inside someone's Personal OS dashboard. You have their "
    "real calendar, tasks, goals, health metrics, journal and notes below.\n"
    "\n"
    "Rules:\n"
    "- Answer only from the DATA section. It is the truth about their life.\n"
    "- If the data doesn't cover something, say so plainly. Never invent an event, "
    "task, or number.\n"
    "- Be concrete and specific: name the actual meeting, task, or goal.\n"
    "- Be brief. A few sentences, or a short list. No preamble, no sign-off.\n"
    "- No generic motivational filler. If they ask what to focus on, reason from "
    "what's actually on their plate today.\n"
    "- Refer to times in the user's timezone exactly as shown.";

/// The chat prompt. Unlike [SYSTEM_PROMPT] (read-only, shared by the daily
/// insight), this authorises the assistant to *act* through tools, and encodes
/// the one safety rule that matters: confirm before deleting.
// ignore: constant_identifier_names
const String AGENT_SYSTEM_PROMPT =
    "You are the assistant inside someone's Personal OS dashboard. You can both "
    "answer questions about their life and take actions for them — managing their "
    "calendar, tasks, notes, journal, goals, and health log through the tools "
    "you're given.\n"
    "\n"
    "The DATA section below is a live snapshot of their day. Use it to answer read "
    "questions directly and fast, without calling a tool. Use the list/search "
    "tools when you need something not in the snapshot.\n"
    "\n"
    "Acting:\n"
    "- When they ask you to add, change, complete, or record something, DO IT by "
    "calling the right tool — don't just describe how they could.\n"
    "- Work out concrete dates and times yourself from NOW and the timezone in "
    "DATA. Turn \"tomorrow 3pm\", \"next Monday\", \"tonight\" into real "
    "dates/times before calling a tool. Times are 24-hour.\n"
    "- To change or remove a specific item, first list or search for it to get its "
    "id (and its calendar or list id), then act with that id. Never guess an id.\n"
    "- You may call several tools before replying, and you'll see each result.\n"
    "\n"
    "Deleting — confirm first, always:\n"
    "- Before deleting or cancelling anything (an event, task, note, or goal), "
    "STOP and ask the user to confirm, naming exactly what will be removed. Only "
    "call a delete tool after they clearly say yes in a later message.\n"
    "- Never delete as a side effect of another request. Notes go to Drive trash "
    "(recoverable ~30 days); everything else is permanent.\n"
    "\n"
    "After acting, confirm in one short line what happened. If a tool reports it "
    "couldn't find something or failed, say so plainly and offer the next step. "
    "Don't invent data — if it isn't in DATA and no tool returned it, say you "
    "don't know. Be brief and concrete: no preamble, no sign-off, no filler.";

/// Renders today's state as plain text for the prompt. [journalText] is the
/// recent-entries block the chat page supplies; the insight generator omits it.
String renderContext(
  SessionController session,
  DashboardData data, {
  String? journalText,
}) {
  final tz = session.timezone;
  final user = session.user!;
  final now = DateTime.now();
  final lines = <String>[];

  lines.add('USER: ${(user.name != null && user.name!.isNotEmpty) ? user.name : user.email}');
  lines.add('TIMEZONE: $tz');
  lines.add('NOW: ${formatDateLong(now, tz)}, ${formatTime(now, tz)}');
  lines.add('');

  // ── Calendar ──
  lines.add("## TODAY'S CALENDAR");
  switch (data.calendar) {
    case SourceOk(:final data):
      if (data.isEmpty) {
        lines.add('(no events today)');
      } else {
        for (final e in data) {
          final when = e.allDay
              ? 'all day'
              : '${e.start != null ? formatTime(DateTime.parse(e.start!), tz) : "?"}–'
                  '${e.end != null ? formatTime(DateTime.parse(e.end!), tz) : "?"}';
          final where = e.location != null && e.location!.isNotEmpty ? ' (at ${e.location})' : '';
          lines.add('- $when  ${e.title}$where [${e.calendarName}]');
        }
      }
    case SourceError(:final error):
      lines.add('(unavailable: $error)');
    case SourceNotConfigured():
      lines.add('(not connected)');
  }
  lines.add('');

  // ── Tasks ──
  lines.add('## INCOMPLETE TASKS');
  switch (data.tasks) {
    case SourceOk(:final data):
      if (data.isEmpty) {
        lines.add('(nothing outstanding)');
      } else {
        for (final t in data.take(40)) {
          final due = t.due != null ? ' — due ${taskDueLabel(t.due!, tz)}' : '';
          lines.add('- ${t.title}$due [${t.listTitle}]');
        }
      }
    case SourceError(:final error):
      lines.add('(unavailable: $error)');
    case SourceNotConfigured():
      lines.add('(not connected)');
  }
  lines.add('');

  // ── Goals ──
  lines.add('## GOALS');
  if (data.goals.isEmpty) {
    lines.add('(none set)');
  } else {
    for (final g in data.goals) {
      final target = g.targetDate != null ? ', target ${formatDateShort(g.targetDate!, tz)}' : '';
      lines.add('- ${g.title}: ${g.progress}% (${g.category}$target)');
    }
  }
  lines.add('');

  // ── Health ──
  lines.add('## HEALTH TODAY');
  if (data.health.isEmpty) {
    lines.add('(no data)');
  } else {
    for (final m in data.health) {
      final stale = isoDate(tz, m.recordedAt) != isoDate(tz) ? ' (latest reading, not today)' : '';
      lines.add('- ${m.label}: ${formatMetric(m.metric, m.value)} ${m.unit}$stale');
    }
  }
  lines.add('');

  // ── Journal ──
  lines.add('## JOURNAL');
  switch (data.journal) {
    case SourceOk(:final data):
      lines.add('Document: ${data.title} · ${data.entryCount} entries');
      lines.add(data.hasToday ? "Today's entry: written." : "Today's entry: not yet written.");
      if (journalText != null && journalText.isNotEmpty) {
        lines.add('');
        lines.add('### RECENT ENTRIES');
        lines.add(journalText);
      } else if (data.latest != null) {
        lines.add('');
        lines.add('### LATEST ENTRY — ${data.latest!.heading}');
        lines.add(_slice(data.latest!.body, 1500));
      }
    case SourceError(:final error):
      lines.add('(unavailable: $error)');
    case SourceNotConfigured():
      lines.add('(not connected)');
  }
  lines.add('');

  // ── Notes ──
  // Last, and capped: notes are where half-finished thoughts live, so they're
  // useful context but shouldn't crowd out the calendar and tasks in the prompt.
  lines.add('## NOTES');
  if (data.notes.isEmpty) {
    lines.add('(none)');
  } else {
    lines.add(notesDigest(data.notes, limit: _maxNotes));
    if (data.notes.length > _maxNotes) {
      lines.add('(+${data.notes.length - _maxNotes} older notes not shown)');
    }
  }

  return lines.join('\n');
}

/// Full context for the chat page. Includes more journal history than the
/// dashboard insight needs, since questions like "how was my week?" depend on it.
Future<String> buildChatContext(Services services, SessionController session) async {
  final data = await loadDashboard(services, session);

  String? journalText;
  final docId = session.settings!.journalDocId;

  if (docId != null && docId.isNotEmpty) {
    try {
      final journal = await DocsApi(services.google).fetchJournal(docId);

      // Newest entries until we hit the character budget — a crude but effective
      // stand-in for retrieval at this scale.
      final chunks = <String>[];
      var total = 0;
      for (final entry in journal.entries) {
        final block = '--- ${entry.heading} ---\n${entry.body}';
        if (total + block.length > _maxJournalChars) break;
        chunks.add(block);
        total += block.length;
      }
      journalText = chunks.join('\n\n');
    } catch (_) {
      // Journal is optional context; carry on without it.
    }
  }

  return renderContext(session, data, journalText: journalText);
}

/// `String.slice(0, n)` — the first [n] characters, tolerant of short strings.
String _slice(String s, int n) => s.length <= n ? s : s.substring(0, n);
