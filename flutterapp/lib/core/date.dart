/// Every day-boundary and date-formatting calculation in the app goes through
/// this file.
///
/// PORT of `src/lib/date.ts`. The web app computed timezone wall-clock math by
/// hand with `Intl.DateTimeFormat` because the server clock is UTC. On device we
/// have the same problem — the phone's clock is the *device's* zone, but the
/// user's data lives in `Settings.timezone` (an IANA name like "Asia/Kolkata").
///
/// The `timezone` package is mandatory: Dart's built-in `DateTime` only knows
/// "UTC" and "device local", and `intl` can format but not compute wall-clock in
/// an arbitrary zone. `tz.TZDateTime(loc, y, m, d, ...)` builds an instant from
/// a wall-clock time in `loc`, DST-correct *by construction* — which collapses
/// the guess-then-correct dance the TS version needed into one constructor call.
library;

import 'package:intl/intl.dart';
import 'package:timezone/timezone.dart' as tz;

const int _msPerHour = 3600000;

/// Resolves an IANA name to a location, falling back to UTC if the database
/// doesn't know it (mirrors `safeTimezone`).
tz.Location _location(String tzName) {
  try {
    return tz.getLocation(tzName);
  } catch (_) {
    return tz.getLocation('UTC');
  }
}

/// The instant `at` (or now) expressed as wall-clock in `tzName`.
tz.TZDateTime _localOf(String tzName, [DateTime? at]) {
  final loc = _location(tzName);
  return at == null ? tz.TZDateTime.now(loc) : tz.TZDateTime.from(at, loc);
}

String _pad(int n) => n.toString().padLeft(2, '0');

/// A half-open `[start, end)` instant range.
class DayRange {
  const DayRange(this.start, this.end);
  final DateTime start;
  final DateTime end;
}

/// The UTC instant of local midnight for the day containing `at`.
DateTime startOfDay(String tzName, [DateTime? at]) {
  final loc = _location(tzName);
  final l = _localOf(tzName, at);
  // Midnight wall-clock in `loc` → the exact instant, DST handled by the ctor.
  return tz.TZDateTime(loc, l.year, l.month, l.day);
}

/// Next local midnight — an *exclusive* upper bound for "today".
DateTime endOfDay(String tzName, [DateTime? at]) {
  final start = startOfDay(tzName, at);
  // +36h then snap back, so DST-shortened/lengthened days still land correctly.
  return startOfDay(tzName, start.add(const Duration(hours: 36)));
}

/// Half-open `[start, end)` range covering the local day containing `at`.
DayRange dayRange(String tzName, [DateTime? at]) {
  return DayRange(startOfDay(tzName, at), endOfDay(tzName, at));
}

/// Half-open range covering the local day named by a `YYYY-MM-DD` string.
DayRange dayRangeForISODate(String tzName, String dateISO) {
  // Local noon is guaranteed to sit inside the requested local day, which naive
  // UTC-noon isn't for zones at +13/+14. Falls back to today on a bad date.
  return dayRange(tzName, noonOnDate(tzName, dateISO));
}

/// Half-open range covering the last `days` local days, ending tomorrow midnight.
DayRange recentRange(String tzName, int days, [DateTime? at]) {
  final end = endOfDay(tzName, at);
  var start = startOfDay(tzName, at);
  for (var i = 1; i < days; i++) {
    start = startOfDay(tzName, start.subtract(const Duration(hours: 12)));
  }
  return DayRange(start, end);
}

/// Local calendar date as `YYYY-MM-DD`. Use for cache keys and day comparisons.
String isoDate(String tzName, [DateTime? at]) {
  final l = _localOf(tzName, at);
  return '${l.year.toString().padLeft(4, '0')}-${_pad(l.month)}-${_pad(l.day)}';
}

/// Minutes since local midnight, `0`–`1439` — the day-rail coordinate system.
int minutesOfDay(String tzName, [DateTime? at]) {
  final l = _localOf(tzName, at);
  return l.hour * 60 + l.minute;
}

/// True for a well-formed, real `YYYY-MM-DD`.
bool isValidISODate(String? value) {
  if (value == null || !RegExp(r'^\d{4}-\d{2}-\d{2}$').hasMatch(value)) {
    return false;
  }
  final parts = value.split('-').map(int.parse).toList();
  final y = parts[0], m = parts[1], d = parts[2];
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  // Rejects 2026-02-30 and friends by round-tripping through a real date.
  final at = DateTime.utc(y, m, d);
  return at.month == m && at.day == d;
}

/// The UTC instant of local **noon** on `dateISO`, or null if that isn't a real
/// calendar date.
///
/// Health readings are stamped at local noon rather than at the moment of entry,
/// so the `HealthMetric` unique key overwrites instead of duplicating, and noon
/// sits 12 hours from either day boundary so nothing drifts onto the wrong day.
DateTime? noonOnDate(String tzName, String dateISO) {
  if (!isValidISODate(dateISO)) return null;
  final parts = dateISO.split('-').map(int.parse).toList();
  final loc = _location(tzName);
  // Local noon wall-clock → exact instant. DST handled by the constructor.
  return tz.TZDateTime(loc, parts[0], parts[1], parts[2], 12);
}

/// Calendar-date arithmetic on a `YYYY-MM-DD` string, done in UTC on purpose:
/// an ISO date is a calendar date with no timezone, so "the day after" is the
/// same everywhere. Routing this through a timezone would only add DST bugs.
String shiftISODate(String dateISO, int days) {
  final parts = dateISO.split('-').map(int.parse).toList();
  final at = DateTime.utc(parts[0], parts[1], parts[2]).add(Duration(days: days));
  return '${at.year.toString().padLeft(4, '0')}-${_pad(at.month)}-${_pad(at.day)}';
}

/// The day after `dateISO`. The Calendar API treats an all-day event's `end.date`
/// as **exclusive**, so a one-day event on the 23rd is start 23rd, end 24th.
String nextISODate(String dateISO) => shiftISODate(dateISO, 1);

// ─── Formatters for a bare YYYY-MM-DD ────────────────────────────────────────
// Rendered in UTC deliberately: the string is already the calendar date we mean,
// so converting it into a timezone would shift it a day for anyone west of UTC.

String _formatISODate(String dateISO, String pattern) {
  final parts = dateISO.split('-');
  if (parts.length != 3) return dateISO;
  final y = int.tryParse(parts[0]);
  final m = int.tryParse(parts[1]);
  final d = int.tryParse(parts[2]);
  if (y == null || m == null || d == null) return dateISO;
  // UTC noon, formatted from its own (UTC) fields — no zone conversion.
  return DateFormat(pattern, 'en_GB').format(DateTime.utc(y, m, d, 12));
}

/// `Sunday, 23 August` — the calendar day-navigation heading.
String formatISODateLong(String dateISO) => _formatISODate(dateISO, 'EEEE, d MMMM');

/// `Sun 23 Aug` — compact, for the agenda's day rows.
String formatISODateShort(String dateISO) => _formatISODate(dateISO, 'EEE d MMM');

/// `23 Aug` — for chart axes, where the weekday is noise.
String formatISODateCompact(String dateISO) => _formatISODate(dateISO, 'd MMM');

/// `23 Aug 2026` — full date for a bare ISO string (goal targets, task due dates).
String formatISODateFull(String dateISO) => _formatISODate(dateISO, 'd MMM yyyy');

/// `M` / `T` — a single letter, for the seven-day sparkline axis.
String isoWeekdayInitial(String dateISO) => _formatISODate(dateISO, 'EEEEE');

/// `23 August 2026` — the heading for a new journal entry. This exact shape is
/// what `parseHeadingDate()` reads back, so entries the app writes stay parseable.
String journalHeadingDate(String tzName, [DateTime? at]) {
  return DateFormat('d MMMM yyyy', 'en_GB').format(_localOf(tzName, at));
}

/// `09:30` in the user's timezone.
String formatTime(DateTime at, String tzName) {
  return DateFormat('HH:mm', 'en_GB').format(_localOf(tzName, at));
}

/// `Saturday, 23 August` — the dashboard header.
String formatDateLong(DateTime at, String tzName) {
  return DateFormat('EEEE, d MMMM', 'en_GB').format(_localOf(tzName, at));
}

/// `23 Aug 2026` — compact, for goal target dates.
String formatDateShort(DateTime at, String tzName) {
  return DateFormat('d MMM yyyy', 'en_GB').format(_localOf(tzName, at));
}

/// `Today 14:32` / `Yesterday 09:10` / `23 Aug 2026`.
String relativeDayTime(DateTime at, String tzName) {
  final day = isoDate(tzName, at);
  final today = isoDate(tzName);
  if (day == today) return 'Today ${formatTime(at, tzName)}';
  if (day == shiftISODate(today, -1)) return 'Yesterday ${formatTime(at, tzName)}';
  return formatDateShort(at, tzName);
}

/// `October 2026` — goal target months.
String formatMonthYear(DateTime at, String tzName) {
  return DateFormat('MMMM yyyy', 'en_GB').format(_localOf(tzName, at));
}

String greeting(String tzName, [DateTime? at]) {
  final hour = _localOf(tzName, at).hour;
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

/// Google Tasks stores `due` as a **date only** — the API discards the time and
/// always returns `00:00:00.000Z`. So we read the UTC calendar components
/// directly and never timezone-convert them, otherwise a due date shows up a day
/// early for anyone west of UTC.
String taskDueLabel(String due, String tzName) {
  final d = DateTime.tryParse(due)?.toUtc();
  if (d == null) return '';

  final dueISO = '${d.year.toString().padLeft(4, '0')}-${_pad(d.month)}-${_pad(d.day)}';
  final today = isoDate(tzName);
  final tomorrow = isoDate(tzName, endOfDay(tzName).add(const Duration(hours: 1)));

  if (dueISO == today) return 'Today';
  if (dueISO == tomorrow) return 'Tomorrow';

  // Deliberate: the stored date is already the intended one, format it in UTC.
  final label = DateFormat('d MMM', 'en_GB').format(DateTime.utc(d.year, d.month, d.day));
  return dueISO.compareTo(today) < 0 ? 'Overdue · $label' : label;
}

/// The calendar date inside a Google Tasks `due` string, read in UTC on purpose.
String? _dueISODate(String due) {
  final d = DateTime.tryParse(due)?.toUtc();
  if (d == null) return null;
  return '${d.year.toString().padLeft(4, '0')}-${_pad(d.month)}-${_pad(d.day)}';
}

/// True if a Google Tasks `due` string is before today (local).
bool isOverdue(String due, String tzName) {
  final dueISO = _dueISODate(due);
  return dueISO != null && dueISO.compareTo(isoDate(tzName)) < 0;
}

/// True if a Google Tasks `due` string lands on today (local).
bool isDueToday(String due, String tzName) => _dueISODate(due) == isoDate(tzName);

/// Whole local days from today until `target`. Negative if in the past.
int daysUntil(DateTime target, String tzName) {
  final a = startOfDay(tzName).millisecondsSinceEpoch;
  final b = startOfDay(tzName, target).millisecondsSinceEpoch;
  return ((b - a) / (24 * _msPerHour)).round();
}

/// RFC3339 for Google API query params (`timeMin` / `timeMax`).
String rfc3339(DateTime at) => at.toUtc().toIso8601String();

/// Falls back to UTC if a stored timezone string isn't valid on this platform.
String safeTimezone(String? tzName) {
  if (tzName == null || tzName.isEmpty) return 'UTC';
  try {
    tz.getLocation(tzName);
    return tzName;
  } catch (_) {
    return 'UTC';
  }
}
