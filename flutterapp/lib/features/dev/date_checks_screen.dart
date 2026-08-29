/// On-device assertion screen for `core/date.dart`.
///
/// `date.dart` is the single riskiest port in the app — every "today" boundary,
/// day-rail position and "journaled today?" check flows through it, and the bugs
/// it can hide (DST edges, +14 zones, west-of-UTC due dates, month rollovers)
/// don't show up in a quick eyeball. These checks run the real functions against
/// hand-computed expected instants so a regression is one red row away, on the
/// actual device where the `timezone` database is loaded.
///
/// Reachable from Settings. Pure reads — safe to open any time.
library;

import 'package:flutter/material.dart';

import '../../core/date.dart';
import '../../core/theme/colors.dart';
import '../../core/theme/typography.dart';

class _Check {
  _Check(this.name, this.run);
  final String name;
  final bool Function() run;
}

class DateChecksScreen extends StatelessWidget {
  const DateChecksScreen({super.key});

  static DateTime _utc(int y, int mo, int d, [int h = 0, int mi = 0]) =>
      DateTime.utc(y, mo, d, h, mi);

  List<_Check> get _checks => [
        // ── isoDate east of UTC: 20:00Z on the 26th is already the 27th in IST.
        _Check('isoDate rolls forward in Asia/Kolkata (UTC+5:30)', () {
          return isoDate('Asia/Kolkata', _utc(2026, 8, 26, 20, 0)) == '2026-08-27';
        }),
        // ── startOfDay maps local midnight back to the correct UTC instant.
        _Check('startOfDay(Asia/Kolkata) = 18:30Z prior day', () {
          final s = startOfDay('Asia/Kolkata', _utc(2026, 8, 26, 20, 0)).toUtc();
          return s == _utc(2026, 8, 26, 18, 30);
        }),
        // ── Spring-forward: 2026-03-08 in New York is only 23 hours long.
        _Check('DST spring-forward day is 23h (America/New_York)', () {
          final at = _utc(2026, 3, 8, 17, 0);
          final span = endOfDay('America/New_York', at)
              .difference(startOfDay('America/New_York', at));
          return span == const Duration(hours: 23);
        }),
        // ── Fall-back: 2026-11-01 in New York is 25 hours long.
        _Check('DST fall-back day is 25h (America/New_York)', () {
          final at = _utc(2026, 11, 1, 12, 0);
          final span = endOfDay('America/New_York', at)
              .difference(startOfDay('America/New_York', at));
          return span == const Duration(hours: 25);
        }),
        // ── +14 zone: local noon must land inside the requested local day.
        _Check('noonOnDate sits inside the day at UTC+14 (Kiritimati)', () {
          final noon = noonOnDate('Pacific/Kiritimati', '2026-08-27');
          if (noon == null) return false;
          final r = dayRangeForISODate('Pacific/Kiritimati', '2026-08-27');
          final inside = !noon.isBefore(r.start) && noon.isBefore(r.end);
          return inside && isoDate('Pacific/Kiritimati', noon) == '2026-08-27';
        }),
        // ── Exclusive all-day end + month rollover in one.
        _Check('nextISODate crosses month + year boundaries', () {
          return nextISODate('2026-08-31') == '2026-09-01' &&
              nextISODate('2026-12-31') == '2027-01-01';
        }),
        _Check('shiftISODate(-1) crosses back over a month', () {
          return shiftISODate('2026-03-01', -1) == '2026-02-28';
        }),
        // ── Leap-year validation via round-trip.
        _Check('isValidISODate accepts 2028-02-29, rejects 2026-02-29', () {
          return isValidISODate('2028-02-29') &&
              !isValidISODate('2026-02-29') &&
              !isValidISODate('2026-02-30') &&
              !isValidISODate('2026-13-01') &&
              !isValidISODate('nonsense');
        }),
        // ── Task due dates are read in UTC, identically across zones.
        _Check('taskDueLabel is timezone-independent for a fixed due', () {
          const due = '2026-01-05T00:00:00.000Z';
          final a = taskDueLabel(due, 'America/Los_Angeles');
          final b = taskDueLabel(due, 'Pacific/Kiritimati');
          return a == b && a.contains('5 Jan');
        }),
        // ── minutesOfDay is the day-rail coordinate; 09:30 → 570.
        _Check('minutesOfDay(09:30 UTC) = 570', () {
          return minutesOfDay('UTC', _utc(2026, 8, 27, 9, 30)) == 570;
        }),
        // ── recentRange(7) spans a week and stays half-open.
        _Check('recentRange(7) is ordered and ~7 days wide', () {
          final r = recentRange('Asia/Kolkata', 7, _utc(2026, 8, 27, 6, 0));
          final hours = r.end.difference(r.start).inHours;
          return r.start.isBefore(r.end) && hours >= 165 && hours <= 171;
        }),
        // ── Journal heading shape is exactly what parseHeadingDate reads back.
        _Check('journalHeadingDate matches "d MMMM yyyy"', () {
          final h = journalHeadingDate('Asia/Kolkata', _utc(2026, 8, 27, 6, 0));
          return RegExp(r'^\d{1,2} [A-Z][a-z]+ \d{4}$').hasMatch(h) &&
              h == '27 August 2026';
        }),
        // ── safeTimezone degrades an unknown zone to UTC rather than throwing.
        _Check('safeTimezone falls back to UTC', () {
          return safeTimezone('Not/AZone') == 'UTC' &&
              safeTimezone('Asia/Kolkata') == 'Asia/Kolkata';
        }),
      ];

  @override
  Widget build(BuildContext context) {
    final colors = context.lifeColors;
    final results = _checks.map((c) {
      bool ok;
      try {
        ok = c.run();
      } catch (_) {
        ok = false;
      }
      return (c.name, ok);
    }).toList();
    final passed = results.where((r) => r.$2).length;

    return Scaffold(
      appBar: AppBar(title: const Text('date.dart checks')),
      body: ListView(
        padding: const EdgeInsets.symmetric(vertical: 8),
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
            child: Text(
              '$passed / ${results.length} passing',
              style: LifeText.mono(
                Theme.of(context).textTheme.titleMedium?.copyWith(
                      color: passed == results.length ? colors.success : colors.destructive,
                    ),
              ),
            ),
          ),
          for (final r in results)
            ListTile(
              dense: true,
              leading: Icon(
                r.$2 ? Icons.check_circle_outline : Icons.error_outline,
                color: r.$2 ? colors.success : colors.destructive,
              ),
              title: Text(r.$1, style: Theme.of(context).textTheme.bodyMedium),
            ),
        ],
      ),
    );
  }
}
