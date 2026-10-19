/// Pure aggregation for the Health feature — an IO-free PORT of
/// `src/lib/health.ts`. It takes rows already fetched from SQLite and returns the
/// shapes the Health screen renders, so it can be reasoned about (and seeded in a
/// test) without a database.
///
/// Two deliberate rules carried over verbatim (see [computeMetricWindow]):
///   - **Averages ignore gap days** — a day with no reading is the phone left at
///     home, not a day of zero steps, so it never dilutes an average.
///   - **Sources don't add up** — when two sources report the same cumulative
///     day, the larger value wins; a sum would double-count the same steps.
///
/// One intentional divergence from the web query (plan risk-rule #6): the
/// same-day source tie-break is an explicit [sourceRank] map, not a lexicographic
/// `source DESC`. Adding `health_connect` to a string sort would silently reorder
/// precedence; the map makes it deliberate.
library;

import 'dart:math' as math;

import '../../core/date.dart';
import '../../core/metrics.dart';
import '../../data/db/models/health_metric.dart';

/// Metrics that accumulate through the day: a day's figure is a total (the max of
/// the running readings) and the window's figure is a sum. The rest — heart rate,
/// sleep, weight — are point readings where only a mean says anything.
const Set<String> kCumulative = {'steps', 'distance', 'active_minutes', 'calories'};

/// For trend colouring: up is an improvement for these; for the rest (resting
/// heart rate, weight) down is the improvement.
const Set<String> kHigherIsBetter = {'steps', 'distance', 'active_minutes', 'sleep'};

/// Explicit source precedence — higher wins a same-day tie. Replaces the web
/// query's lexicographic `source DESC` (plan risk-rule #6): a string sort would
/// place `health_connect` between `google_fit` and `google_health`, silently
/// changing which reading a given day shows.
int sourceRank(String source) {
  switch (source) {
    case 'manual':
      return 5;
    case 'health_connect':
      return 4;
    case 'google_health':
      return 3;
    case 'google_sheets':
      return 2;
    case 'google_fit':
      return 1;
    default:
      return 0;
  }
}

/// How a stored `source` value is written on screen (PORT of `sourceLabel`).
String sourceLabel(String source) {
  switch (source) {
    case 'google_fit':
      return 'Google Fit';
    case 'google_health':
      return 'Google Health';
    case 'health_connect':
      return 'Health Connect';
    case 'google_sheets':
      return 'Sheet import';
    case 'manual':
      return 'Typed here';
    default:
      return source.replaceAll('_', ' ');
  }
}

/// The latest value for one metric on a given day.
class HealthSummary {
  const HealthSummary({
    required this.metric,
    required this.label,
    required this.value,
    required this.unit,
    required this.recordedAt,
  });

  final String metric;
  final String label;
  final double value;
  final String unit;
  final DateTime recordedAt;
}

/// One day in a metric's window. [missing] is true when nothing was recorded —
/// a real gap, not a measured zero.
class DayPoint {
  const DayPoint({required this.date, required this.value, required this.missing});

  final String date; // YYYY-MM-DD (the user's local day)
  final double value;
  final bool missing;
}

/// A seven-day block. [index] `1` is the most recent seven days.
class WeekBlock {
  const WeekBlock({
    required this.index,
    required this.from,
    required this.to,
    required this.days,
    required this.total,
    required this.average,
  });

  final int index;
  final String from;
  final String to;
  final int days;
  final double total;
  final double average;
}

/// Everything the Health page shows about one metric over the window.
class MetricStats {
  const MetricStats({
    required this.metric,
    required this.label,
    required this.unit,
    required this.today,
    required this.latest,
    required this.daysWithData,
    required this.total,
    required this.average,
    required this.best,
    required this.worst,
    required this.trend,
    required this.points,
    required this.weeks,
    required this.sources,
  });

  final String metric;
  final String label;
  final String unit;

  /// Today's figure, or null if nothing has come in yet today.
  final double? today;

  /// Most recent day in the window that has data.
  final DayPoint? latest;
  final int daysWithData;

  /// Sum across the window — null for metrics where a sum is meaningless.
  final double? total;
  final double average;
  final DayPoint best;
  final DayPoint worst;

  /// Last 7 days vs the 7 before, as a percentage. Null if either half is empty.
  final double? trend;

  /// One entry per day in the window, oldest first, gaps included.
  final List<DayPoint> points;

  /// Seven-day blocks, most recent first.
  final List<WeekBlock> weeks;
  final List<String> sources;
}

/// A source and how many readings it contributed to the window.
class SourceCount {
  const SourceCount({required this.source, required this.label, required this.readings});

  final String source;
  final String label;
  final int readings;
}

/// The full window: metadata plus one [MetricStats] per metric that has data.
class HealthWindow {
  const HealthWindow({
    required this.days,
    required this.from,
    required this.to,
    required this.activeDays,
    required this.sources,
    required this.stats,
  });

  final int days;
  final String from;
  final String to;
  final int activeDays;
  final List<SourceCount> sources;
  final List<MetricStats> stats;
}

// ─── today ───────────────────────────────────────────────────────────────────

/// Newest first; on the same instant, the higher-ranked source first. Every
/// source stamps readings at local noon, so the source tie-break is what usually
/// decides — `manual` beats an imported reading for the same day.
int _recencyThenSource(HealthMetricRow a, HealthMetricRow b) {
  final byTime = b.recordedAt.compareTo(a.recordedAt);
  if (byTime != 0) return byTime;
  return sourceRank(b.source).compareTo(sourceRank(a.source));
}

/// Latest value per metric for today, falling back to the most recent readings
/// when nothing has been logged today yet (PORT of `todaySummary`). Pass today's
/// rows and, separately, the recent-fallback rows — the caller does the queries.
List<HealthSummary> computeTodaySummary(
  List<HealthMetricRow> todayRows,
  List<HealthMetricRow> fallbackRows,
) {
  final latest = <String, HealthSummary>{};

  void consume(List<HealthMetricRow> rows) {
    final sorted = [...rows]..sort(_recencyThenSource);
    for (final row in sorted) {
      latest.putIfAbsent(
        row.metric,
        () => HealthSummary(
          metric: row.metric,
          label: labelFor(row.metric),
          value: row.value,
          unit: row.unit,
          recordedAt: row.recordedAt,
        ),
      );
    }
  }

  consume(todayRows);
  // Nothing today — show the most recent reading instead of an empty card.
  if (latest.isEmpty) consume(fallbackRows);

  return latest.values.toList()..sort((a, b) => rank(a.metric).compareTo(rank(b.metric)));
}

// ─── window ──────────────────────────────────────────────────────────────────

double _sum(List<double> v) => v.fold(0, (a, b) => a + b);
double _mean(List<double> v) => v.isEmpty ? 0 : _sum(v) / v.length;

/// Mean of the days in [slice] that actually have a reading, or null if none do.
double? _meanOver(List<String> slice, Map<String, double> byDay) {
  final values = <double>[];
  for (final d in slice) {
    final v = byDay[d];
    if (v != null) values.add(v);
  }
  return values.isEmpty ? null : _mean(values);
}

/// `list.slice(-n)` — the last [n] entries.
List<String> _tail(List<String> list, int n) => list.sublist(math.max(0, list.length - n));

/// `list.slice(-fromEnd, -toEnd)` — a window measured from the end.
List<String> _slice(List<String> list, int fromEnd, int toEnd) {
  final start = math.max(0, list.length - fromEnd);
  final end = math.max(0, list.length - toEnd);
  return end <= start ? const [] : list.sublist(start, end);
}

List<WeekBlock> _weekBlocks(List<String> dayList, Map<String, double> byDay) {
  final blocks = <WeekBlock>[];
  var index = 1;
  // Walk backwards from today in sevens, so block 1 is "this week so far" rather
  // than a calendar week that happens to be two days old.
  for (var offset = 0; offset < dayList.length; offset += 7) {
    final start = math.max(0, dayList.length - offset - 7);
    final end = dayList.length - offset;
    final slice = dayList.sublist(start, end);
    if (slice.isEmpty) break;

    final values = [for (final d in slice) if (byDay[d] != null) byDay[d]!];
    if (values.isEmpty) {
      index++; // an empty week still consumes an index, matching the source loop
      continue;
    }

    blocks.add(WeekBlock(
      index: index,
      from: slice.first,
      to: slice.last,
      days: values.length,
      total: _sum(values),
      average: _mean(values),
    ));
    index++;
  }
  return blocks;
}

class _Bucket {
  _Bucket(this.unit);
  final List<double> values = [];
  final Set<String> sources = {};
  final String unit;
}

/// Everything the Health page shows about the last [days] days, from the rows in
/// that window (PORT of `metricWindow`).
HealthWindow computeMetricWindow(
  List<HealthMetricRow> rows,
  String tz, {
  int days = 30,
}) {
  final today = isoDate(tz);
  // Oldest → newest, every day present whether or not it has data.
  final dayList = List<String>.generate(days, (i) => shiftISODate(today, i - days + 1));

  final grouped = <String, Map<String, _Bucket>>{};
  final readingsBySource = <String, int>{};
  final activeDays = <String>{};

  for (final row in rows) {
    // The user's local day, not UTC — otherwise a late-evening reading west of
    // UTC lands on tomorrow.
    final day = isoDate(tz, row.recordedAt);
    activeDays.add(day);
    readingsBySource.update(row.source, (n) => n + 1, ifAbsent: () => 1);

    final byDay = grouped.putIfAbsent(row.metric, () => {});
    final bucket = byDay.putIfAbsent(day, () => _Bucket(row.unit));
    bucket.values.add(row.value);
    bucket.sources.add(row.source);
  }

  final stats = <MetricStats>[];

  grouped.forEach((metric, buckets) {
    final cumulative = kCumulative.contains(metric);
    final byDay = <String, double>{};
    final sources = <String>{};
    var unit = metricUnits[metric] ?? '';

    buckets.forEach((day, bucket) {
      byDay[day] = cumulative ? bucket.values.reduce(math.max) : _mean(bucket.values);
      sources.addAll(bucket.sources);
      if (bucket.unit.isNotEmpty) unit = bucket.unit;
    });

    final points = [
      for (final date in dayList)
        DayPoint(date: date, value: byDay[date] ?? 0, missing: !byDay.containsKey(date)),
    ];

    final present = points.where((p) => !p.missing).toList();
    if (present.isEmpty) return; // `continue`

    final values = [for (final p in present) p.value];
    final recent = _meanOver(_tail(dayList, 7), byDay);
    final prior = _meanOver(_slice(dayList, 14, 7), byDay);

    stats.add(MetricStats(
      metric: metric,
      label: labelFor(metric),
      unit: unit,
      today: byDay[today],
      latest: present.last,
      daysWithData: present.length,
      total: cumulative ? _sum(values) : null,
      average: _mean(values),
      best: present.reduce((a, b) => b.value > a.value ? b : a),
      worst: present.reduce((a, b) => b.value < a.value ? b : a),
      trend: recent != null && prior != null && prior > 0
          ? ((recent - prior) / prior) * 100
          : null,
      points: points,
      weeks: _weekBlocks(dayList, byDay),
      sources: sources.toList()..sort(),
    ));
  });

  stats.sort((a, b) => rank(a.metric).compareTo(rank(b.metric)));

  final sourceCounts = readingsBySource.entries
      .map((e) => SourceCount(source: e.key, label: sourceLabel(e.key), readings: e.value))
      .toList()
    ..sort((a, b) => b.readings.compareTo(a.readings));

  return HealthWindow(
    days: days,
    from: dayList.first,
    to: dayList.last,
    activeDays: activeDays.length,
    sources: sourceCounts,
    stats: stats,
  );
}

// ─── manual-log validation ───────────────────────────────────────────────────

/// PORT of `readingSchema`: a plain number, no separators, capped at a million.
/// Returns the parsed value or a message — never throws.
({double? value, String? error}) parseReading(String raw) {
  final trimmed = raw.trim();
  if (!RegExp(r'^\d+(\.\d+)?$').hasMatch(trimmed)) {
    return (value: null, error: 'enter a plain number.');
  }
  final n = double.parse(trimmed);
  if (n > 1000000) return (value: null, error: 'that number looks wrong.');
  return (value: n, error: null);
}
