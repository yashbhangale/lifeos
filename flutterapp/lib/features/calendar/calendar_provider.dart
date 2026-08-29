/// Screen state for the Calendar: the focused day's events plus a rolling 7-day
/// agenda, with day navigation and event mutations. One load fires the day read
/// and the agenda read in parallel; a failure becomes a message, with
/// [needsReconnect] set when the Google grant must be renewed.
library;

import 'package:flutter/foundation.dart';

import '../../core/date.dart';
import '../../data/services.dart';
import '../../google/calendar.dart';
import '../../google/client.dart';
import '../auth/session.dart';
import 'calendar_repository.dart';

class CalendarProvider extends ChangeNotifier {
  CalendarProvider(Services services, this._session)
      : _repo = CalendarRepository(services, _session);

  final CalendarRepository _repo;
  final SessionController _session;

  String _dayISO = '';
  List<CalendarEvent> _dayEvents = const [];
  List<EventDay> _agenda = const [];
  bool _loading = true;
  String? _error;
  bool _needsReconnect = false;

  /// The focused day, `YYYY-MM-DD`.
  String get dayISO => _dayISO;
  List<CalendarEvent> get dayEvents => _dayEvents;
  List<EventDay> get agenda => _agenda;
  bool get loading => _loading;
  String? get error => _error;
  bool get needsReconnect => _needsReconnect;

  /// The IANA zone every day boundary is computed in.
  String get timezone => _session.timezone;

  Future<void> load() async {
    if (_session.user == null) return;
    if (_dayISO.isEmpty) _dayISO = isoDate(timezone);

    _loading = true;
    _error = null;
    _needsReconnect = false;
    notifyListeners();

    try {
      final dayFuture = _repo.eventsOnDay(_dayISO);
      final agendaFuture = _repo.agenda(_dayISO);
      _dayEvents = await dayFuture;
      _agenda = await agendaFuture;
    } on GoogleApiException catch (e) {
      _error = e.message;
      _needsReconnect = e.needsReconnect;
    } catch (e) {
      _error = '$e';
    } finally {
      _loading = false;
      notifyListeners();
    }
  }

  Future<void> goToDay(String iso) async {
    _dayISO = iso;
    await load();
  }

  Future<void> previousDay() => goToDay(shiftISODate(_dayISO, -1));
  Future<void> nextDay() => goToDay(shiftISODate(_dayISO, 1));
  Future<void> goToToday() => goToDay(isoDate(timezone));

  /// The writable calendars for the form's dropdown. Swallows failure to an empty
  /// list — the form falls back to the `primary` alias.
  Future<List<CalendarInfo>> writableCalendars() async {
    try {
      return await _repo.writableCalendars();
    } catch (_) {
      return const [];
    }
  }

  Future<String?> createEvent(EventInput input) => _mutate(() => _repo.createEvent(input));

  Future<String?> updateEvent(String eventId, EventInput input) =>
      _mutate(() => _repo.updateEvent(eventId, input));

  Future<String?> deleteEvent(String calendarId, String eventId) =>
      _mutate(() => _repo.deleteEvent(calendarId, eventId));

  /// Runs a mutation: null on success (after reloading the day), else the error
  /// message so the form can show it and stay open.
  Future<String?> _mutate(Future<void> Function() run) async {
    try {
      await run();
    } on GoogleApiException catch (e) {
      return e.message;
    } catch (e) {
      return '$e';
    }
    await load();
    return null;
  }
}
