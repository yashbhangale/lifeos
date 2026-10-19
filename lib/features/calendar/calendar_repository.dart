/// The read/write half of Calendar for the current user. The pure REST lives in
/// `google/calendar.dart`; this layer supplies the per-user orchestration the web
/// app kept in its server actions — the timezone and `calendarIds` setting, and
/// cache invalidation after each mutation. The token is owned by the injected
/// [GoogleClient], so no `userId` is threaded into the API.
library;

import '../../core/constants.dart';
import '../../data/cache.dart';
import '../../data/services.dart';
import '../../google/calendar.dart';
import '../auth/session.dart';

class CalendarRepository {
  CalendarRepository(this._services, this._session);

  final Services _services;
  final SessionController _session;
  late final CalendarApi _api = CalendarApi(_services.google);

  String get _tz => _session.timezone;
  String get _calendarIds => _session.settings?.calendarIds ?? kDefaultCalendarIds;

  /// Events on one local day, named `YYYY-MM-DD`.
  Future<List<CalendarEvent>> eventsOnDay(String dateISO) =>
      _api.eventsOnDay(_tz, _calendarIds, dateISO);

  /// The rolling agenda: `days` local days starting the day after `fromISO`.
  Future<List<EventDay>> agenda(String fromISO, [int days = 7]) =>
      _api.agenda(_tz, _calendarIds, fromISO, days);

  /// Only calendars that accept event writes — the form's target dropdown.
  Future<List<CalendarInfo>> writableCalendars() async {
    final all = await _api.calendarList();
    return all.where((c) => c.writable).toList();
  }

  Future<void> createEvent(EventInput input) async {
    await _api.createEvent(input);
    await _invalidate();
  }

  Future<void> updateEvent(String eventId, EventInput input) async {
    await _api.updateEvent(eventId, input);
    await _invalidate();
  }

  Future<void> deleteEvent(String calendarId, String eventId) async {
    await _api.deleteEvent(calendarId, eventId);
    await _invalidate();
  }

  /// Drops every cached calendar day (the `calendar:<user>` prefix) and the
  /// upcoming-events key, matching the web action. A no-op until P6 adds caching,
  /// but keeps a later cached read from serving a stale day after an edit.
  Future<void> _invalidate() async {
    final userId = _session.user?.id;
    if (userId == null) return;
    await _services.cache.invalidate('calendar:$userId');
    await _services.cache.invalidate(CacheKey.upcoming(userId));
  }
}
