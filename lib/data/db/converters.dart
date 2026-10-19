/// DateTime is stored as INTEGER epoch-millis (UTC) throughout the SQLite schema,
/// because `jsonEncode`/sqflite won't round-trip a `DateTime` on their own and a
/// numeric instant sorts and compares correctly.
library;

int? dateToMillis(DateTime? d) => d?.toUtc().millisecondsSinceEpoch;

DateTime? millisToDate(Object? v) =>
    v == null ? null : DateTime.fromMillisecondsSinceEpoch(v as int, isUtc: true);

/// Non-null variant for `NOT NULL` columns.
DateTime millisToDateReq(Object? v) =>
    DateTime.fromMillisecondsSinceEpoch(v as int, isUtc: true);
