/// The dashboard's parallel data loader. PORT of `src/lib/dashboard.ts`.
///
/// Loads every dashboard source at once, isolating failures so one broken
/// integration degrades a single card rather than the whole page (risk rule #7):
/// each Google read is wrapped in [GoogleClient.safeSource], which folds any
/// failure into a [Source] instead of throwing, so the `await`s below never
/// reject as a group.
///
/// Two web-only paths are dropped: the Google-Fit auto-sync and the legacy
/// Sheets import. On device, health lives in SQLite (fed by Health Connect in
/// P2b + manual logging), so [loadDashboard] just reads what's stored.
///
/// TTL caching (the web wrapped each read in `cached(...)`) is deferred to P6;
/// these reads are live, matching the P4 Google screens.
library;

import '../../core/date.dart';
import '../../core/result.dart';
import '../../data/db/models/goal.dart';
import '../../data/services.dart';
import '../../google/calendar.dart';
import '../../google/docs.dart';
import '../../google/notes.dart';
import '../../google/tasks.dart';
import '../auth/session.dart';
import '../health/health_aggregate.dart';
import '../health/health_repository.dart';
import '../notes/notes_repository.dart';

/// A compact view of the journal Doc for the dashboard + chat context.
class JournalStatus {
  const JournalStatus({
    required this.title,
    required this.latest,
    required this.hasToday,
    required this.entryCount,
  });

  final String title;
  final JournalEntry? latest;
  final bool hasToday;
  final int entryCount;
}

/// Everything the dashboard (and the chat context builder) needs, with each
/// Google-backed field carrying its own success/failure state.
class DashboardData {
  const DashboardData({
    required this.calendar,
    required this.calendarDate,
    required this.todayEvents,
    required this.calendars,
    required this.tasks,
    required this.goals,
    required this.health,
    required this.stepsWeek,
    required this.journal,
    required this.notes,
  });

  final Source<List<CalendarEvent>> calendar;

  /// The day the Calendar card's date switcher is showing.
  final String calendarDate;

  /// Today's events, whatever day the Calendar card is showing — the day rail is
  /// always today. Same object as [calendar] on the common path.
  final Source<List<CalendarEvent>> todayEvents;

  /// For the inline "new event" form. Empty when the list can't be read.
  final List<CalendarInfo> calendars;
  final Source<List<TaskItem>> tasks;
  final List<GoalRow> goals;
  final List<HealthSummary> health;

  /// Seven days of steps, oldest first, for the health panel's sparkline. Gap
  /// days are present as [DayPoint]s flagged `missing`.
  final List<DayPoint> stepsWeek;
  final Source<JournalStatus> journal;

  /// Recent notes. Empty when Drive isn't granted or isn't available.
  final List<Note> notes;
}

/// Loads every dashboard source in parallel. [dateISO] is the day the Calendar
/// card should show (its own switcher), defaulting to today.
Future<DashboardData> loadDashboard(
  Services services,
  SessionController session, {
  String? dateISO,
}) async {
  final tz = session.timezone;
  final userId = session.user!.id;
  final settings = session.settings!;
  final today = isoDate(tz);
  final calendarDate = dateISO ?? today;

  final google = services.google;
  final calendarApi = CalendarApi(google);
  final tasksApi = TasksApi(google);
  final docsApi = DocsApi(google);
  final notesRepo = NotesRepository(services, session);

  // Fire everything, then await — this is the parallelism.
  final calendarFuture = google.safeSource<List<CalendarEvent>>(
    'calendar',
    () => calendarApi.eventsOnDay(tz, settings.calendarIds, calendarDate),
  );

  // Null on the common path: the card is on today, so the rail shares its events
  // instead of paying for a second read.
  final Future<Source<List<CalendarEvent>>>? todayFuture = calendarDate == today
      ? null
      : google.safeSource<List<CalendarEvent>>(
          'calendar',
          () => calendarApi.eventsOnDay(tz, settings.calendarIds, today),
        );

  // Degrades to an empty list, which just hides the inline "new event" form.
  final calendarsFuture = _calendars(calendarApi);

  final tasksFuture = google.safeSource<List<TaskItem>>(
    'tasks',
    () => tasksApi.incompleteTasks(settings.taskListId),
  );

  final goalsFuture = services.goals.active(userId, limit: 5);
  final healthFuture = _health(services, userId, tz);
  final journalFuture = _journal(google, docsApi, settings, today);
  final notesFuture = _notes(notesRepo);

  final calendar = await calendarFuture;
  final todayEvents = todayFuture == null ? calendar : await todayFuture;
  final calendars = await calendarsFuture;
  final tasks = await tasksFuture;
  final goals = await goalsFuture;
  final health = await healthFuture;
  final journal = await journalFuture;
  final notes = await notesFuture;

  return DashboardData(
    calendar: calendar,
    calendarDate: calendarDate,
    todayEvents: todayEvents,
    calendars: calendars,
    tasks: tasks,
    goals: goals,
    health: health.summary,
    stepsWeek: health.stepsWeek,
    journal: journal,
    notes: notes,
  );
}

Future<List<CalendarInfo>> _calendars(CalendarApi api) async {
  try {
    return await api.calendarList();
  } catch (_) {
    return const [];
  }
}

/// Health for the dashboard: today's summary plus the week of steps behind it,
/// both read from SQLite. Nothing here fails loudly — whatever was last stored is
/// still worth showing.
Future<({List<HealthSummary> summary, List<DayPoint> stepsWeek})> _health(
  Services services,
  String userId,
  String tz,
) async {
  final repo = HealthRepository(services);

  List<HealthSummary> summary;
  try {
    summary = await repo.todaySummary(userId, tz);
  } catch (_) {
    summary = const [];
  }

  List<DayPoint> stepsWeek;
  try {
    final window = await repo.metricWindow(userId, tz, days: 7);
    final steps = window.stats.where((s) => s.metric == 'steps');
    // Built from the window's day axis, so days the phone wasn't carried stay
    // visible as gaps instead of collapsing the sparkline.
    stepsWeek = steps.isEmpty ? const [] : steps.first.points;
  } catch (_) {
    stepsWeek = const [];
  }

  return (summary: summary, stepsWeek: stepsWeek);
}

Future<Source<JournalStatus>> _journal(
  dynamic google,
  DocsApi docs,
  dynamic settings,
  String today,
) async {
  final String? docId = settings.journalDocId;
  if (docId == null || docId.isEmpty) {
    return SourceNotConfigured<JournalStatus>();
  }
  return google.safeSource<JournalStatus>('journal', () async {
    final journal = await docs.fetchJournal(docId);
    return JournalStatus(
      title: journal.title,
      latest: journal.entries.isNotEmpty ? journal.entries.first : null,
      hasToday: journal.entries.any((e) => e.date == today),
      entryCount: journal.entries.length,
    );
  });
}

Future<List<Note>> _notes(NotesRepository repo) async {
  try {
    final load = await repo.load();
    return load.notes;
  } catch (_) {
    return const [];
  }
}
