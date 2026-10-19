/// The app's health-metric vocabulary: names, units, display order, formatting,
/// and the alias table that normalises whatever a source happens to call things.
///
/// PORT of `src/lib/metrics.ts`. A shared leaf module so the manual log form,
/// the Health Connect reader and the aggregation all agree on one definition of
/// the seven metrics without an import cycle.
library;

import 'package:intl/intl.dart';

class MetricField {
  const MetricField({
    required this.metric,
    required this.label,
    required this.unit,
    required this.step,
    required this.placeholder,
  });

  final String metric;
  final String label;
  final String unit;

  /// `step` for a number input — sleep, weight and distance need decimals.
  final String step;
  final String placeholder;
}

/// Every metric the dashboard understands, in the order it renders them.
/// This list is the authority: anything outside it is dropped on import.
const List<MetricField> metricFields = [
  MetricField(metric: 'steps', label: 'Steps', unit: 'count', step: '1', placeholder: '8421'),
  MetricField(metric: 'heart_rate', label: 'Heart Rate', unit: 'bpm', step: '1', placeholder: '68'),
  MetricField(metric: 'distance', label: 'Distance', unit: 'km', step: '0.01', placeholder: '6.2'),
  MetricField(metric: 'active_minutes', label: 'Activity', unit: 'min', step: '1', placeholder: '41'),
  MetricField(metric: 'calories', label: 'Calories', unit: 'kcal', step: '1', placeholder: '2100'),
  MetricField(metric: 'sleep', label: 'Sleep', unit: 'h', step: '0.1', placeholder: '7.2'),
  MetricField(metric: 'weight', label: 'Weight', unit: 'kg', step: '0.1', placeholder: '71.8'),
];

final List<String> _order = metricFields.map((f) => f.metric).toList();

final Map<String, String> _labels = {
  for (final f in metricFields) f.metric: f.label,
};

/// Canonical unit per metric, used when a source doesn't supply one.
final Map<String, String> metricUnits = {
  for (final f in metricFields) f.metric: f.unit,
};

/// Spellings we accept and fold into a canonical name.
const Map<String, String> _metricAliases = {
  'steps': 'steps',
  'step': 'steps',
  'stepcount': 'steps',
  'heartrate': 'heart_rate',
  'hr': 'heart_rate',
  'bpm': 'heart_rate',
  'distance': 'distance',
  'distancekm': 'distance',
  'activeminutes': 'active_minutes',
  'activity': 'active_minutes',
  'calories': 'calories',
  'sleep': 'sleep',
  'sleephours': 'sleep',
  'weight': 'weight',
};

/// Lowercase, strip spaces/underscores/hyphens. Also used on sheet headers.
String normalizeKey(String s) =>
    s.trim().toLowerCase().replaceAll(RegExp(r'[\s_-]+'), '');

/// Folds any accepted spelling to a canonical metric name, or null.
String? canonicalMetric(String raw) {
  final key = normalizeKey(raw);
  return _metricAliases[key] ?? _metricAliases[key.replaceFirst(RegExp(r's$'), '')];
}

/// Sort key for a metric name. Unknown metrics sort last, never first.
int rank(String metric) {
  final i = _order.indexOf(metric);
  return i < 0 ? _order.length : i;
}

String labelFor(String metric) => _labels[metric] ?? metric.replaceAll('_', ' ');

final NumberFormat _grouped = NumberFormat('#,##0', 'en_GB');

String formatMetric(String metric, double value) {
  if (metric == 'steps' || metric == 'calories') return _grouped.format(value.round());
  if (metric == 'heart_rate' || metric == 'active_minutes') return value.round().toString();
  return value.toStringAsFixed(1);
}
