/// Google Calendar REST wrapper. PORT of `src/lib/google/calendar.ts`.
///
/// The web module threaded a `userId` into the module-level `googleFetch`; here
/// every call goes through an injected [GoogleClient], which owns the token and
/// the refresh, so the `userId` parameter is dropped throughout. All timezone
/// math stays in `core/date.dart` — this file only passes naive `YYYY-MM-DD` /
/// `HH:MM` strings plus an explicit `timeZone`, exactly as the source did, so
/// Google does the offset arithmetic and this codebase never reasons about zones.
library;

import '../core/constants.dart';
import '../core/date.dart';
import 'client.dart';

class CalendarEvent {
  const CalendarEvent({
    required this.id,
    required this.calendarId,
    required this.calendarName,
    required this.title,
    required this.start,
    required this.end,
    required this.allDay,
    required this.date,
    required this.endDate,
    required this.location,
    required this.description,
    required this.recurringEventId,
    required this.writable,
  });

  final String id;

  /// Required to address the event on write — a name can't identify a calendar.
  final String calendarId;
  final String calendarName;
  final String title;

  /// ISO instant, or null for an all-day event.
  final String? start;
  final String? end;
  final bool allDay;

  /// All-day events carry a plain `YYYY-MM-DD`.
  final String? date;

  /// All-day end date, **exclusive**, exactly as Google stores it.
  final String? endDate;
  final String? location;
  final String? description;

  /// Set when this is one occurrence of a recurring event.
  final String? recurringEventId;

  /// False for calendars shared read-only (holidays, someone else's diary).
  final bool writable;
}

class CalendarInfo {
  const CalendarInfo({
    required this.id,
    required this.name,
    required this.primary,
    required this.accessRole,
    required this.writable,
  });

  final String id;
  final String name;
  final bool primary;
  final String accessRole;

  /// Only owner/writer calendars accept event writes; the rest 403.
  final bool writable;
}

class EventDay {
  const EventDay({required this.date, required this.events});
  final String date;
  final List<CalendarEvent> events;
}

class EventInput {
  const EventInput({
    required this.calendarId,
    required this.title,
    required this.location,
    required this.description,
    required this.allDay,
    required this.date,
    required this.endDate,
    required this.startTime,
    required this.endTime,
    required this.timeZone,
  });

  final String calendarId;
  final String title;
  final String location;
  final String description;
  final bool allDay;

  /// `YYYY-MM-DD` start date.
  final String date;

  /// `YYYY-MM-DD` end date, **inclusive** as the user thinks of it.
  final String endDate;

  /// `HH:MM`, ignored when `allDay`.
  final String startTime;
  final String endTime;

  /// IANA name the naive times should be interpreted in.
  final String timeZone;
}

/// Exactly the fields the edit form needs, all as text-ready strings.
class EventFormValues {
  const EventFormValues({
    required this.calendarId,
    required this.title,
    required this.location,
    required this.description,
    required this.allDay,
    required this.date,
    required this.endDate,
    required this.startTime,
    required this.endTime,
  });

  final String calendarId;
  final String title;
  final String location;
  final String description;
  final bool allDay;
  final String date;
  final String endDate;
  final String startTime;
  final String endTime;
}

/// A calendar resolved just enough to fetch and label its events.
typedef _Cal = ({String id, String name, bool writable});

class CalendarApi {
  CalendarApi(this._client);
  final GoogleClient _client;

  Future<List<CalendarInfo>> calendarList() async {
    final res = await _client.getJson(
      Uri.parse('$kCalendarApiBase/users/me/calendarList').replace(
        queryParameters: {
          'fields': 'items(id,summary,primary,accessRole)',
          'maxResults': '50',
        },
      ),
    );
    final items = _items(res);
    return items.map((raw) {
      final m = raw as Map<String, dynamic>;
      final role = (m['accessRole'] as String?) ?? 'reader';
      return CalendarInfo(
        id: m['id'] as String,
        name: (m['summary'] as String?) ?? m['id'] as String,
        primary: m['primary'] == true,
        accessRole: role,
        writable: role == 'owner' || role == 'writer',
      );
    }).toList();
  }

  /// Human-readable names for the calendar IDs we're reading.
  Future<Map<String, String>> calendarNames() async {
    final calendars = await calendarList();
    final names = <String, String>{};
    for (final item in calendars) {
      names[item.id] = item.name;
      // `primary` is also a usable calendar ID, so it earns its own entry.
      if (item.primary) names['primary'] = item.name;
    }
    return names;
  }

  CalendarEvent? _normalise(Map<String, dynamic> raw, _Cal calendar) {
    if (raw['status'] == 'cancelled') return null;

    final start = raw['start'] as Map<String, dynamic>?;
    final end = raw['end'] as Map<String, dynamic>?;
    final allDay = start?['date'] != null && start?['dateTime'] == null;

    final summary = (raw['summary'] as String?)?.trim();
    final description = (raw['description'] as String?)?.trim();

    return CalendarEvent(
      id: raw['id'] as String,
      calendarId: calendar.id,
      calendarName: calendar.name,
      title: (summary == null || summary.isEmpty) ? '(no title)' : summary,
      start: start?['dateTime'] as String?,
      end: end?['dateTime'] as String?,
      allDay: allDay,
      date: start?['date'] as String?,
      endDate: end?['date'] as String?,
      location: raw['location'] as String?,
      description: (description == null || description.isEmpty) ? null : description,
      recurringEventId: raw['recurringEventId'] as String?,
      writable: calendar.writable,
    );
  }

  Future<List<CalendarEvent>> _fetchWindow(
    _Cal calendar,
    DateTime timeMin,
    DateTime timeMax,
    int maxResults,
  ) async {
    final res = await _client.getJson(
      Uri.parse('$kCalendarApiBase/calendars/${Uri.encodeComponent(calendar.id)}/events')
          .replace(queryParameters: {
        'timeMin': rfc3339(timeMin),
        'timeMax': rfc3339(timeMax),
        // Without singleEvents the API returns recurrence *rules* rather than the
        // individual instances, so a daily standup would never appear.
        'singleEvents': 'true',
        'orderBy': 'startTime',
        'maxResults': '$maxResults',
        'fields': 'items(id,status,summary,description,location,recurringEventId,start,end)',
      }),
    );

    final out = <CalendarEvent>[];
    for (final raw in _items(res)) {
      final event = _normalise(raw as Map<String, dynamic>, calendar);
      if (event != null) out.add(event);
    }
    return out;
  }

  void _sortByStart(List<CalendarEvent> events) {
    events.sort((a, b) {
      // All-day events sort to the top of their day.
      if (a.allDay != b.allDay) return a.allDay ? -1 : 1;
      final at = a.start ?? a.date ?? '';
      final bt = b.start ?? b.date ?? '';
      return at.compareTo(bt);
    });
  }

  /// Parses the comma-separated `calendarIds` setting.
  List<String> _parseCalendarIds(String setting) {
    final ids = setting.split(',').map((s) => s.trim()).where((s) => s.isNotEmpty).toList();
    return ids.isNotEmpty ? ids : ['primary'];
  }

  /// The selected calendars, resolved to names and access roles. Falls back to a
  /// bare id when the calendar list can't be read, so a calendarList outage
  /// degrades the labels rather than the events.
  Future<List<_Cal>> _selectedCalendars(String calendarIdSetting) async {
    final ids = _parseCalendarIds(calendarIdSetting);
    List<CalendarInfo> all;
    try {
      all = await calendarList();
    } catch (_) {
      all = const [];
    }
    final byId = {for (final c in all) c.id: c};
    CalendarInfo? primary;
    for (final c in all) {
      if (c.primary) {
        primary = c;
        break;
      }
    }

    return ids.map((id) {
      final match = byId[id] ?? (id == 'primary' ? primary : null);
      return (
        id: id,
        name: match?.name ?? id,
        // Assume writable when unknown: a wrong "read-only" would hide the edit
        // controls entirely, while a wrong "writable" surfaces a clear 403.
        writable: match?.writable ?? true,
      );
    }).toList();
  }

  Future<List<CalendarEvent>> _eventsBetween(
    String calendarIdSetting,
    DateTime start,
    DateTime end, [
    int maxResults = 50,
  ]) async {
    final calendars = await _selectedCalendars(calendarIdSetting);

    final perCalendar = await Future.wait(calendars.map((calendar) async {
      try {
        return await _fetchWindow(calendar, start, end, maxResults);
      } catch (_) {
        return <CalendarEvent>[];
      }
    }));

    final all = perCalendar.expand((e) => e).toList();
    _sortByStart(all);
    return all;
  }

  /// Events on an arbitrary local day, named as `YYYY-MM-DD`.
  Future<List<CalendarEvent>> eventsOnDay(String tz, String calendarIdSetting, String dateISO) {
    final range = dayRangeForISODate(tz, dateISO);
    return _eventsBetween(calendarIdSetting, range.start, range.end);
  }

  Future<List<CalendarEvent>> todayEvents(String tz, String calendarIdSetting) {
    final range = dayRange(tz);
    return _eventsBetween(calendarIdSetting, range.start, range.end);
  }

  Future<List<CalendarEvent>> upcomingEvents(String tz, String calendarIdSetting, [int days = 7]) {
    final tomorrow = dayRange(tz).end;
    final horizon = tomorrow.add(Duration(days: days));
    return _eventsBetween(calendarIdSetting, tomorrow, horizon);
  }

  /// `days` consecutive local days starting the day after `fromISO`, each with
  /// its own events. Empty days are kept, so it reads as a calendar not a feed.
  Future<List<EventDay>> agenda(String tz, String calendarIdSetting, String fromISO, [int days = 7]) async {
    final dates = [for (var i = 0; i < days; i++) shiftISODate(fromISO, i + 1)];

    final start = dayRangeForISODate(tz, dates.first).start;
    final end = dayRangeForISODate(tz, dates.last).end;

    // One request per calendar for the whole window, then bucketed locally.
    final events = await _eventsBetween(calendarIdSetting, start, end, 250);

    final buckets = {for (final d in dates) d: <CalendarEvent>[]};
    for (final event in events) {
      final key = event.allDay ? event.date : _localDateOf(event.start, tz);
      if (key != null && buckets.containsKey(key)) buckets[key]!.add(event);
    }

    return [for (final date in dates) EventDay(date: date, events: buckets[date] ?? const [])];
  }

  /// The local calendar date an ISO instant falls on.
  String? _localDateOf(String? instant, String tz) {
    if (instant == null) return null;
    final at = DateTime.tryParse(instant);
    if (at == null) return null;
    return isoDate(tz, at);
  }

  /// Builds the `start`/`end` pair Google expects. Timed events send a naive
  /// local datetime plus an explicit `timeZone`; all-day events send bare dates,
  /// with `end.date` pushed one day past the last day because Google treats it as
  /// exclusive.
  Map<String, dynamic> _eventTimes(EventInput input) {
    final endDate = input.endDate.isEmpty ? input.date : input.endDate;

    if (input.allDay) {
      return {
        'start': {'date': input.date},
        'end': {'date': nextISODate(endDate)},
      };
    }

    return {
      'start': {'dateTime': '${input.date}T${input.startTime}:00', 'timeZone': input.timeZone},
      'end': {'dateTime': '${endDate}T${input.endTime}:00', 'timeZone': input.timeZone},
    };
  }

  Map<String, dynamic> _eventBody(EventInput input) {
    return {
      'summary': input.title,
      'location': input.location.isEmpty ? null : input.location,
      'description': input.description.isEmpty ? null : input.description,
      ..._eventTimes(input),
    };
  }

  Future<void> createEvent(EventInput input) async {
    await _client.postJson(
      Uri.parse('$kCalendarApiBase/calendars/${Uri.encodeComponent(input.calendarId)}/events'),
      body: _eventBody(input),
    );
  }

  /// Updates one event. For a recurring event `eventId` is a single instance (we
  /// always read with `singleEvents=true`), so the change lands on that
  /// occurrence alone. PATCH replaces object-valued fields wholesale, so sending
  /// `start` as date-only or dateTime-only is what flips all-day ⇄ timed.
  Future<void> updateEvent(String eventId, EventInput input) async {
    await _client.patchJson(
      Uri.parse(
          '$kCalendarApiBase/calendars/${Uri.encodeComponent(input.calendarId)}/events/${Uri.encodeComponent(eventId)}'),
      body: _eventBody(input),
    );
  }

  Future<void> deleteEvent(String calendarId, String eventId) async {
    await _client.delete(
      Uri.parse(
          '$kCalendarApiBase/calendars/${Uri.encodeComponent(calendarId)}/events/${Uri.encodeComponent(eventId)}'),
    );
  }
}

/// Turns a stored event back into form values. The all-day `end.date` is
/// converted back from Google's **exclusive** form to the inclusive last-day a
/// person expects to see in a date picker.
EventFormValues eventFormValues(CalendarEvent event, String tz) {
  final title = event.title == '(no title)' ? '' : event.title;
  final location = event.location ?? '';
  final description = event.description ?? '';

  if (event.allDay) {
    final date = event.date ?? isoDate(tz);
    return EventFormValues(
      calendarId: event.calendarId,
      title: title,
      location: location,
      description: description,
      allDay: true,
      date: date,
      endDate: event.endDate != null ? shiftISODate(event.endDate!, -1) : date,
      startTime: '09:00',
      endTime: '10:00',
    );
  }

  final start = event.start != null ? DateTime.tryParse(event.start!) : null;
  final resolvedStart = start ?? DateTime.now();
  final end = event.end != null ? DateTime.tryParse(event.end!) : null;
  final resolvedEnd = end ?? resolvedStart;

  return EventFormValues(
    calendarId: event.calendarId,
    title: title,
    location: location,
    description: description,
    allDay: false,
    date: isoDate(tz, resolvedStart),
    endDate: isoDate(tz, resolvedEnd),
    startTime: formatTime(resolvedStart, tz),
    endTime: formatTime(resolvedEnd, tz),
  );
}

/// The `items` array of a Google list response, or empty when absent.
List<dynamic> _items(dynamic res) {
  if (res is Map && res['items'] is List) return res['items'] as List<dynamic>;
  return const [];
}
