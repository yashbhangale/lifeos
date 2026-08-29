/// The tool-argument validator — a tiny, never-throwing stand-in for the web's
/// zod schemas. PORT of the validation intent in `src/lib/ai/tools/*`.
///
/// A model can hand us anything: missing fields, numbers as strings, an out-of-
/// range percentage, a nonsense date. Each tool's `parse` builds a [Schema] over
/// the raw args, calls a few field methods, and returns [result]. Validation
/// never throws — a bad field records a human-readable issue and [result] folds
/// all issues into a single `error` string the agent shows the model, so it can
/// correct itself on the next step. Successful fields are coerced into a clean
/// `data` map the tool's `run` reads from.
library;

import '../core/date.dart';

/// The outcome of a tool's `parse`: exactly one side is non-null. `data` is the
/// cleaned, coerced arguments; `error` is a `;`-joined list of problems.
typedef ParseResult = ({String? error, Map<String, dynamic>? data});

/// Raised by a tool's `run` for a condition that isn't an argument problem — a
/// missing Google scope, an unprovisioned resource, an entity that vanished. The
/// agent's `describe` turns it into the message shown to the model/user.
class ToolException implements Exception {
  const ToolException(this.message);
  final String message;
  @override
  String toString() => message;
}

/// Accumulates validated fields into `_out` and problems into `_issues`. Every
/// method both records the cleaned value (on success) and returns it, so a
/// `parse` can also branch on a value mid-build. Optional fields that are absent
/// leave no key in `_out` — a `run` distinguishes "absent" from "cleared" via
/// `data.containsKey(...)`.
class Schema {
  Schema(this._args);

  final Map<String, dynamic> _args;
  final List<String> _issues = [];
  final Map<String, dynamic> _out = {};

  static final RegExp _timeRe = RegExp(r'^([01]\d|2[0-3]):[0-5]\d$');

  void _fail(String message) => _issues.add(message);

  /// A required, trimmed string of length `[min, max]`.
  String? requireString(
    String key, {
    int min = 1,
    int? max,
    String? label,
    bool trim = true,
  }) {
    final name = label ?? key;
    final raw = _args[key];
    if (raw is! String) {
      _fail('$name is required.');
      return null;
    }
    final v = trim ? raw.trim() : raw;
    if (v.length < min) {
      _fail(min <= 1 ? '$name cannot be empty.' : '$name must be at least $min characters.');
      return null;
    }
    if (max != null && v.length > max) {
      _fail('$name must be $max characters or fewer.');
      return null;
    }
    _out[key] = v;
    return v;
  }

  /// An optional string. Absent → null, no key recorded. Present-but-wrong-type
  /// or too-long records an issue.
  String? optionalString(
    String key, {
    int? max,
    String? label,
    bool trim = true,
  }) {
    final name = label ?? key;
    final raw = _args[key];
    if (raw == null) return null;
    if (raw is! String) {
      _fail('$name must be text.');
      return null;
    }
    final v = trim ? raw.trim() : raw;
    if (max != null && v.length > max) {
      _fail('$name must be $max characters or fewer.');
      return null;
    }
    _out[key] = v;
    return v;
  }

  /// An optional boolean. Absent → null; a non-bool records an issue.
  bool? optionalBool(String key, {String? label}) {
    final raw = _args[key];
    if (raw == null) return null;
    if (raw is! bool) {
      _fail('${label ?? key} must be true or false.');
      return null;
    }
    _out[key] = raw;
    return raw;
  }

  /// An integer, coerced from `int`/`num`/numeric string and **clamped** into
  /// `[min, max]`. Absent → null unless [required].
  int? coerceInt(
    String key, {
    int? min,
    int? max,
    String? label,
    bool required = false,
  }) {
    final name = label ?? key;
    final raw = _args[key];
    if (raw == null) {
      if (required) _fail('$name is required.');
      return null;
    }
    int? v;
    if (raw is int) {
      v = raw;
    } else if (raw is num) {
      v = raw.round();
    } else if (raw is String) {
      v = int.tryParse(raw.trim());
    }
    if (v == null) {
      _fail('$name must be a whole number.');
      return null;
    }
    if (min != null && v < min) v = min;
    if (max != null && v > max) v = max;
    _out[key] = v;
    return v;
  }

  /// A non-negative-capable double, coerced from `num`/numeric string. Rejects a
  /// negative value when [nonnegative], and anything past [max]. Absent → null
  /// unless [required].
  double? coerceDouble(
    String key, {
    bool nonnegative = false,
    double? max,
    String? label,
    bool required = false,
  }) {
    final name = label ?? key;
    final raw = _args[key];
    if (raw == null) {
      if (required) _fail('$name is required.');
      return null;
    }
    double? v;
    if (raw is num) {
      v = raw.toDouble();
    } else if (raw is String) {
      v = double.tryParse(raw.trim());
    }
    if (v == null) {
      _fail('$name must be a number.');
      return null;
    }
    if (nonnegative && v < 0) {
      _fail("A reading can't be negative.");
      return null;
    }
    if (max != null && v > max) {
      _fail('That number looks wrong.');
      return null;
    }
    _out[key] = v;
    return v;
  }

  /// A `YYYY-MM-DD` date. Absent → null unless [required].
  String? isoDateField(String key, {String? label, bool required = false}) {
    final name = label ?? key;
    final raw = _args[key];
    if (raw == null || (raw is String && raw.trim().isEmpty)) {
      if (required) _fail('$name is required.');
      return null;
    }
    if (raw is! String || !isValidISODate(raw.trim())) {
      _fail('Use a real date as YYYY-MM-DD.');
      return null;
    }
    final v = raw.trim();
    _out[key] = v;
    return v;
  }

  /// A `YYYY-MM-DD` date where an **empty string means "clear this field"**.
  /// Absent → null (leave unchanged); `""` → records `""`; a real date → records
  /// it; anything else is an issue.
  String? isoDateOrEmpty(String key, {String? label}) {
    final raw = _args[key];
    if (raw == null) return null;
    if (raw is String && raw.trim().isEmpty) {
      _out[key] = '';
      return '';
    }
    if (raw is! String || !isValidISODate(raw.trim())) {
      _fail('Use a real date as YYYY-MM-DD, or an empty string to clear it.');
      return null;
    }
    final v = raw.trim();
    _out[key] = v;
    return v;
  }

  /// A 24-hour `HH:MM` time. Absent → null.
  String? timeField(String key, {String? label}) {
    final raw = _args[key];
    if (raw == null) return null;
    if (raw is! String || !_timeRe.hasMatch(raw.trim())) {
      _fail('Use 24-hour HH:MM, e.g. 15:00.');
      return null;
    }
    final v = raw.trim();
    _out[key] = v;
    return v;
  }

  /// An optional list of strings (non-string members are stringified). Absent →
  /// null; over [max] members is an issue.
  List<String>? stringList(String key, {int? max, String? label}) {
    final name = label ?? key;
    final raw = _args[key];
    if (raw == null) return null;
    if (raw is! List) {
      _fail('$name must be a list.');
      return null;
    }
    final out = <String>[];
    for (final e in raw) {
      if (e is String) {
        out.add(e);
      } else if (e != null) {
        out.add(e.toString());
      }
    }
    if (max != null && out.length > max) {
      _fail('$name has too many items (max $max).');
      return null;
    }
    _out[key] = out;
    return out;
  }

  /// Records a cross-field problem (e.g. "nothing to update").
  void reject(String message) => _fail(message);

  /// True while no issues have been recorded — used by `parse` refinements that
  /// only make sense on otherwise-valid input.
  bool get ok => _issues.isEmpty;

  /// Whether the raw args carried this key at all (present, even if it coerced to
  /// a clear/empty value). Lets a `run` tell "leave unchanged" from "set/clear".
  bool has(String key) => _out.containsKey(key);

  /// Folds the build into a [ParseResult]: all issues joined, or the clean map.
  ParseResult result() {
    if (_issues.isNotEmpty) {
      return (error: _issues.join('; '), data: null);
    }
    return (error: null, data: _out);
  }
}
