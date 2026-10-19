/// Google Docs journal reader/writer. PORT of `src/lib/google/docs.ts`.
///
/// `userId` is dropped (the [GoogleClient] owns the token). Everything else is a
/// faithful port, because the write path is genuinely dangerous:
///
///   * **Every write is a pure insert.** `insertText` + `updateParagraphStyle` /
///     `updateTextStyle` only — never `deleteContentRange`. Nothing existing is
///     replaced or removed, so the app can't flatten formatting or lose text.
///   * **Indices are re-read every write.** Doc indices shift on every edit
///     (including edits made in Google Docs itself), so positions are recomputed
///     from a fresh fetch and the target entry is matched by heading text.
///   * **Doc indices are UTF-16 code units** — the same unit Dart's `String.length`
///     counts, so arithmetic against our own strings needs no conversion.
///
/// A new day's heading string must equal `journalHeadingDate(tz)` so that
/// `parseHeadingDate` round-trips it back to the same date on the next read.
library;

import '../core/constants.dart';
import 'client.dart';

/// One walked line of the document, carrying its indices so a write can name a
/// position (`batchUpdate` takes indices, not text anchors).
class Line {
  const Line({
    required this.text,
    required this.headingLevel,
    required this.startIndex,
    required this.endIndex,
    required this.inTable,
  });

  final String text;
  final int headingLevel;
  final int startIndex;
  final int endIndex;

  /// True for paragraphs inside a table cell — never a valid insertion anchor.
  final bool inTable;
}

class JournalEntry {
  const JournalEntry({
    required this.heading,
    required this.date,
    required this.body,
    required this.headingStartIndex,
    required this.bodyEndIndex,
    required this.docOrder,
  });

  final String heading;

  /// Parsed date if the heading looks like one, else null.
  final String? date;
  final String body;

  /// Where the heading paragraph starts — the insert point for a newer entry.
  final int headingStartIndex;

  /// Just past this entry's last paragraph — the insert point for an append.
  final int bodyEndIndex;

  /// Position in *document* order, unaffected by how [Journal.entries] is sorted.
  final int docOrder;
}

class Journal {
  const Journal({
    required this.title,
    required this.entries,
    required this.preamble,
    required this.plainText,
    required this.splitLevel,
    required this.endIndex,
    required this.newestFirst,
    required this.endsBlank,
  });

  final String title;
  final List<JournalEntry> entries;
  final String preamble;
  final String plainText;

  /// Heading level this doc uses per entry (1 or 2), or 0 if it has no headings.
  final int splitLevel;

  /// The document body's end index. Not itself a writable position.
  final int endIndex;

  /// True when the document stores newest entries at the top.
  final bool newestFirst;

  /// True when the final paragraph is blank, which changes how we append.
  final bool endsBlank;
}

class JournalSearchResult {
  const JournalSearchResult({required this.entry, required this.snippet});
  final JournalEntry entry;
  final String snippet;
}

/// Thrown when a targeted entry can't be found any more (renamed in Docs).
class JournalWriteException implements Exception {
  const JournalWriteException(this.message);
  final String message;
  @override
  String toString() => message;
}

const String _docFields = 'title,body(content(startIndex,endIndex'
    ',paragraph(elements(textRun(content)),paragraphStyle(namedStyleType))'
    ',table(tableRows(tableCells(content)))))';

class DocsApi {
  DocsApi(this._client);
  final GoogleClient _client;

  Future<Journal> fetchJournal(String documentId) async {
    final doc = await _client.getJson(
      Uri.parse('$kDocsApiBase/documents/${Uri.encodeComponent(documentId)}')
          .replace(queryParameters: {'fields': _docFields}),
    ) as Map<String, dynamic>;

    final lines = <Line>[];
    final body = doc['body'] as Map<String, dynamic>?;
    _walk(body?['content'] as List<dynamic>? ?? const [], lines, false);

    return parseJournal((doc['title'] as String?) ?? 'Journal', lines);
  }

  /// Creates an empty document with a title, returning its id. Used by
  /// provisioning to make the journal doc — needs only the `documents` scope.
  Future<String> createDocument(String title) async {
    final doc = await _client.postJson(
      Uri.parse('$kDocsApiBase/documents'),
      body: {'title': title},
    ) as Map<String, dynamic>;
    final id = doc['documentId'] as String?;
    if (id == null) throw const JournalWriteException('Docs API returned no documentId.');
    return id;
  }

  Future<void> _batchUpdate(String documentId, List<Object?> requests) async {
    if (requests.isEmpty) return;
    await _client.postJson(
      Uri.parse('$kDocsApiBase/documents/${Uri.encodeComponent(documentId)}:batchUpdate'),
      body: {'requests': requests},
    );
  }

  /// Adds a whole new entry, at whichever end of the document matches its
  /// existing ordering.
  Future<void> appendJournalEntry(String documentId, String heading, String body) async {
    final journal = await fetchJournal(documentId);

    final paragraphs = <_NewParagraph>[
      _NewParagraph(heading, _Style.heading),
      ..._bodyParagraphs(body),
    ];

    // Newest-first docs get the entry above the current top one; everything else
    // is appended — also the fallback when the order is unreadable.
    JournalEntry? top;
    for (final e in journal.entries) {
      if (e.docOrder == 0) {
        top = e;
        break;
      }
    }
    final at = journal.newestFirst && top != null ? top.headingStartIndex : journal.endIndex - 1;

    await _batchUpdate(documentId, _buildRequests(journal, _planInsert(journal, at, paragraphs)));
  }

  /// Adds text to the end of an existing entry, found by exact heading match.
  Future<void> appendToJournalEntry(String documentId, String heading, String text) async {
    final journal = await fetchJournal(documentId);

    final wanted = heading.trim();
    final matches = journal.entries.where((e) => e.heading == wanted).toList()
      ..sort((a, b) => a.docOrder - b.docOrder);

    if (matches.isEmpty) {
      throw JournalWriteException(
        'No entry titled “$wanted” in this document any more — it may have been '
        'renamed in Google Docs. Reload and try again.',
      );
    }

    await _batchUpdate(
      documentId,
      _buildRequests(journal, _planInsert(journal, matches.first.bodyEndIndex, _bodyParagraphs(text))),
    );
  }
}

// ─── Walking the Docs structure into lines ────────────────────────────────────

int _headingLevelOf(String? style) {
  if (style == null) return 0;
  final match = RegExp(r'^HEADING_([1-6])$').firstMatch(style);
  return match != null ? int.parse(match[1]!) : 0;
}

String _paragraphText(Map<String, dynamic> paragraph) {
  final elements = paragraph['elements'] as List<dynamic>? ?? const [];
  final buf = StringBuffer();
  for (final el in elements) {
    final textRun = (el as Map<String, dynamic>)['textRun'] as Map<String, dynamic>?;
    final content = textRun?['content'] as String?;
    if (content != null) buf.write(content);
  }
  // Vertical tabs come from soft line breaks.
  return buf.toString().replaceAll('\v', ' ').trimRight();
}

void _walk(List<dynamic> elements, List<Line> out, bool inTable) {
  for (final element in elements) {
    final e = element as Map<String, dynamic>;
    final startIndex = (e['startIndex'] as num?)?.toInt() ?? 0;
    final endIndex = (e['endIndex'] as num?)?.toInt() ?? startIndex;

    final paragraph = e['paragraph'] as Map<String, dynamic>?;
    if (paragraph != null) {
      final style = paragraph['paragraphStyle'] as Map<String, dynamic>?;
      out.add(Line(
        text: _paragraphText(paragraph),
        headingLevel: _headingLevelOf(style?['namedStyleType'] as String?),
        startIndex: startIndex,
        endIndex: endIndex,
        inTable: inTable,
      ));
    }

    // A table gets a line so its outer indices stay visible to the append logic,
    // then its cells are walked as nested content.
    final table = e['table'] as Map<String, dynamic>?;
    if (table != null) {
      out.add(Line(text: '', headingLevel: 0, startIndex: startIndex, endIndex: endIndex, inTable: inTable));
      final rows = table['tableRows'] as List<dynamic>? ?? const [];
      for (final row in rows) {
        final cells = (row as Map<String, dynamic>)['tableCells'] as List<dynamic>? ?? const [];
        for (final cell in cells) {
          _walk((cell as Map<String, dynamic>)['content'] as List<dynamic>? ?? const [], out, true);
        }
      }
    }
  }
}

/// Very deliberately simple date detection — recognises the shapes people write
/// journal headings in; anything unrecognised still becomes an entry, undated.
String? _parseHeadingDate(String heading) {
  final s = heading.trim();

  // 2026-08-23  /  2026/08/23
  final iso = RegExp(r'(\d{4})[-/](\d{1,2})[-/](\d{1,2})').firstMatch(s);
  if (iso != null) {
    final y = iso[1]!, m = iso[2]!, d = iso[3]!;
    return '$y-${m.padLeft(2, '0')}-${d.padLeft(2, '0')}';
  }

  // 23/08/2026  /  23-08-2026. Day-first by default (en-GB), but a value above
  // 12 in either slot settles it unambiguously.
  final numeric = RegExp(r'\b(\d{1,2})[-/](\d{1,2})[-/](\d{4})\b').firstMatch(s);
  if (numeric != null) {
    final a = numeric[1]!, b = numeric[2]!, y = numeric[3]!;
    final first = int.parse(a);
    final second = int.parse(b);
    final String day, month;
    if (first > 12) {
      day = a;
      month = b;
    } else if (second > 12) {
      day = b;
      month = a;
    } else {
      day = a;
      month = b;
    }
    final mo = int.parse(month), da = int.parse(day);
    if (mo >= 1 && mo <= 12 && da >= 1 && da <= 31) {
      return '$y-${month.padLeft(2, '0')}-${day.padLeft(2, '0')}';
    }
    return null;
  }

  // 23 August 2026  /  August 23, 2026
  const months =
      'january|february|march|april|may|june|july|august|september|october|november|december';
  final dayFirst =
      RegExp('\\b(\\d{1,2})\\s+($months)\\w*\\s+(\\d{4})', caseSensitive: false).firstMatch(s);
  final monthFirst =
      RegExp('\\b($months)\\w*\\s+(\\d{1,2}),?\\s+(\\d{4})', caseSensitive: false).firstMatch(s);

  final String? mDay, mMonth, mYear;
  if (dayFirst != null) {
    mDay = dayFirst[1];
    mMonth = dayFirst[2];
    mYear = dayFirst[3];
  } else if (monthFirst != null) {
    mDay = monthFirst[2];
    mMonth = monthFirst[1];
    mYear = monthFirst[3];
  } else {
    return null;
  }

  final index = months.split('|').indexWhere((m) => m.startsWith(mMonth!.toLowerCase()));
  if (index < 0) return null;

  return '$mYear-${(index + 1).toString().padLeft(2, '0')}-${mDay!.padLeft(2, '0')}';
}

/// Splits the document on its highest-level headings actually in use.
Journal parseJournal(String title, List<Line> lines) {
  final usedLevels = [
    for (final l in lines)
      if (l.headingLevel > 0 && !l.inTable) l.headingLevel
  ];
  final splitLevel = usedLevels.isNotEmpty ? usedLevels.reduce((a, b) => a < b ? a : b) : 0;

  var endIndex = 1;
  for (final l in lines) {
    if (l.endIndex > endIndex) endIndex = l.endIndex;
  }

  Line? lastLine;
  for (final l in lines) {
    if (!l.inTable) lastLine = l;
  }
  final endsBlank = lastLine == null || lastLine.text.trim().isEmpty;

  final entries = <JournalEntry>[];
  final preamble = <String>[];
  Line? currentHeading;
  var currentBody = <Line>[];
  var hasCurrent = false;

  void flush() {
    if (!hasCurrent) return;
    // Anchor on the widest end index among this entry's own paragraphs, ignoring
    // table interiors (their indices sit inside the table's range).
    var bodyEndIndex = currentHeading!.endIndex;
    for (final l in currentBody) {
      if (!l.inTable && l.endIndex > bodyEndIndex) bodyEndIndex = l.endIndex;
    }
    entries.add(JournalEntry(
      heading: currentHeading.text.trim(),
      date: _parseHeadingDate(currentHeading.text),
      body: currentBody.map((l) => l.text).join('\n').trim(),
      headingStartIndex: currentHeading.startIndex,
      bodyEndIndex: bodyEndIndex,
      docOrder: entries.length,
    ));
  }

  for (final line in lines) {
    final isSplit = splitLevel > 0 &&
        !line.inTable &&
        line.headingLevel == splitLevel &&
        line.text.trim().isNotEmpty;

    if (isSplit) {
      flush();
      currentHeading = line;
      currentBody = [];
      hasCurrent = true;
      continue;
    }

    if (hasCurrent) {
      currentBody.add(line);
    } else if (line.text.trim().isNotEmpty) {
      preamble.add(line.text);
    }
  }
  flush();

  final plainText =
      lines.map((l) => l.text).join('\n').replaceAll(RegExp(r'\n{3,}'), '\n\n').trim();

  // Comparing only the first and last dated entry (in doc order) is deliberate:
  // cheap, deterministic, and a non-monotonic journal has no "correct" answer.
  final datedInDocOrder = [
    for (final e in entries)
      if (e.date != null) e
  ];
  final newestFirst = datedInDocOrder.length >= 2 &&
      datedInDocOrder.first.date!.compareTo(datedInDocOrder.last.date!) > 0;

  final datedCount = entries.where((e) => e.date != null).length;
  if (datedCount >= entries.length / 2) {
    entries.sort((a, b) => (b.date ?? '').compareTo(a.date ?? ''));
  } else {
    final reversed = entries.reversed.toList();
    entries
      ..clear()
      ..addAll(reversed);
  }

  return Journal(
    title: title,
    entries: entries,
    preamble: preamble.join('\n').trim(),
    plainText: plainText,
    splitLevel: splitLevel,
    endIndex: endIndex,
    newestFirst: newestFirst,
    endsBlank: endsBlank,
  );
}

/// Case-insensitive substring search across entries, with a short snippet.
List<JournalSearchResult> searchJournal(Journal journal, String query, {int limit = 20}) {
  final q = query.trim().toLowerCase();
  if (q.isEmpty) return [];

  final results = <JournalSearchResult>[];
  for (final entry in journal.entries) {
    final haystack = '${entry.heading}\n${entry.body}';
    final at = haystack.toLowerCase().indexOf(q);
    if (at < 0) continue;

    final from = at - 60 < 0 ? 0 : at - 60;
    final rawUpper = at + q.length + 120;
    final upper = rawUpper > haystack.length ? haystack.length : rawUpper;
    final body = haystack.substring(from, upper).replaceAll(RegExp(r'\s+'), ' ').trim();
    final snippet = '${from > 0 ? '…' : ''}$body…';

    results.add(JournalSearchResult(entry: entry, snippet: snippet));
    if (results.length >= limit) break;
  }
  return results;
}

/// True when the document already has an entry under this heading.
bool hasEntry(Journal journal, String heading) {
  final wanted = heading.trim();
  return journal.entries.any((e) => e.heading == wanted);
}

// ─── Insert planning ──────────────────────────────────────────────────────────

enum _Style { heading, body }

class _NewParagraph {
  const _NewParagraph(this.text, this.style);
  final String text;
  final _Style style;
}

class _StyleRange {
  const _StyleRange(this.start, this.end, this.style);
  final int start;
  final int end;
  final _Style style;
}

class _PlannedInsert {
  const _PlannedInsert(this.index, this.text, this.styles);
  final int index;
  final String text;
  final List<_StyleRange> styles;
}

/// Works out the exact `insertText` payload and the ranges to restyle after.
///
/// The document's final newline always exists and is not a writable position, so
/// appending means inserting *before* it and supplying a leading newline to close
/// off the previous paragraph — unless that last paragraph is already blank.
_PlannedInsert _planInsert(Journal journal, int at, List<_NewParagraph> paragraphs) {
  // Index 0 is the document itself, not a body position. Computed manually rather
  // than via clamp() so an empty doc (endIndex-1 < 1) doesn't assert.
  final upper = journal.endIndex - 1;
  final high = at < upper ? at : upper;
  final index = high < 1 ? 1 : high;
  final atEnd = index >= journal.endIndex - 1;

  final lead = atEnd && !journal.endsBlank ? '\n' : '';
  // Mid-document inserts need a trailing newline; at the end the document's own
  // final newline does that job.
  final trail = atEnd ? '' : '\n';

  final text = lead + paragraphs.map((p) => p.text).join('\n') + trail;

  final styles = <_StyleRange>[];
  var cursor = index + lead.length;
  for (final paragraph in paragraphs) {
    // +1 for the paragraph-terminating newline.
    final length = paragraph.text.length + 1;
    styles.add(_StyleRange(cursor, cursor + length, paragraph.style));
    cursor += length;
  }

  return _PlannedInsert(index, text, styles);
}

List<Object?> _buildRequests(Journal journal, _PlannedInsert plan) {
  final headingStyle = journal.splitLevel == 2 ? 'HEADING_2' : 'HEADING_1';

  final requests = <Object?>[
    {
      'insertText': {
        'location': {'index': plan.index},
        'text': plan.text,
      }
    },
  ];

  for (final range in plan.styles) {
    final namedStyleType = range.style == _Style.heading ? headingStyle : 'NORMAL_TEXT';

    requests.add({
      'updateParagraphStyle': {
        'range': {'startIndex': range.start, 'endIndex': range.end},
        'paragraphStyle': {'namedStyleType': namedStyleType},
        'fields': 'namedStyleType',
      }
    });

    // Inserted runs also inherit character formatting from the insertion point;
    // clearing these four means appending under a bold line doesn't produce bold
    // body text. Font and colour are left alone so the doc's theme still applies.
    if (range.style == _Style.body) {
      requests.add({
        'updateTextStyle': {
          'range': {'startIndex': range.start, 'endIndex': range.end},
          'textStyle': <String, Object?>{},
          'fields': 'bold,italic,underline,strikethrough',
        }
      });
    }
  }

  return requests;
}

/// Splits a text field's contents into Doc paragraphs, dropping blank runs.
List<_NewParagraph> _bodyParagraphs(String body) {
  final lines = body.replaceAll('\r\n', '\n').split('\n').map((t) => t.trimRight()).toList();
  final out = <_NewParagraph>[];
  for (var i = 0; i < lines.length; i++) {
    final text = lines[i];
    if (text != '' || (i > 0 && lines[i - 1] != '')) {
      out.add(_NewParagraph(text, _Style.body));
    }
  }
  return out;
}
