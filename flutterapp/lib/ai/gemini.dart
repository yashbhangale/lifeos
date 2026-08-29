/// Google Gemini via its REST `generateContent` API. PORT of
/// `src/lib/ai/gemini.ts`.
///
/// Gemini's shape differs from OpenAI's in three ways that matter here: the
/// system prompt goes in a dedicated `systemInstruction` field, roles are
/// `user`/`model`, and a tool result is a `functionResponse` part sent back under
/// `role: "user"` — not a distinct "tool" role. The key travels in the
/// `x-goog-api-key` header so it never lands in a URL/log.
library;

import 'dart:convert';

import 'package:http/http.dart' as http;

import 'provider.dart';

const String _defaultBase = 'https://generativelanguage.googleapis.com/v1beta';
const String _defaultModel = 'gemini-3.5-flash';

/// Keys Gemini's schema dialect (a subset of OpenAPI) accepts. JSON-Schema extras
/// like `$schema`, `additionalProperties`, `default` make it reject the whole
/// tool declaration with a 400, so they're dropped recursively. The lowercase
/// JSON-Schema `type` value is kept as-is — Gemini accepts it.
const Set<String> _schemaKeys = {
  'type',
  'format',
  'description',
  'nullable',
  'enum',
  'items',
  'properties',
  'required',
  'minItems',
  'maxItems',
  'anyOf',
};

class GeminiProvider implements AIProvider {
  GeminiProvider(this._config, {http.Client? httpClient})
      : _http = httpClient ?? http.Client(),
        _ownsClient = httpClient == null {
    if (_config.apiKey.isEmpty) {
      throw const AIConfigError('No AI API key is set. Add a Gemini API key in Settings.');
    }
  }

  final AIConfig _config;
  final http.Client _http;
  final bool _ownsClient;

  String get _base {
    final b = _config.baseUrl;
    final chosen = (b != null && b.isNotEmpty) ? b : _defaultBase;
    return chosen.replaceAll(RegExp(r'/+$'), '');
  }

  String get _model {
    final m = _config.model;
    return (m != null && m.isNotEmpty) ? m : _defaultModel;
  }

  @override
  String get name => 'gemini:$_model';

  /// Closes the internally-created client. No-op when a client was injected (the
  /// caller owns that one).
  void close() {
    if (_ownsClient) _http.close();
  }

  // ─── Public API ────────────────────────────────────────────────────────────

  @override
  Future<String> complete(List<ChatMessage> messages) async {
    final json = await _post('generateContent', _buildBody(messages));
    return _textOf(json).trim();
  }

  @override
  Stream<String> stream(List<ChatMessage> messages) async* {
    final req = http.Request(
      'POST',
      Uri.parse('$_base/models/${Uri.encodeComponent(_model)}:streamGenerateContent?alt=sse'),
    );
    req.headers['Content-Type'] = 'application/json';
    req.headers['x-goog-api-key'] = _config.apiKey;
    req.body = jsonEncode(_buildBody(messages));

    final res = await _http.send(req);
    if (res.statusCode < 200 || res.statusCode >= 300) {
      _raise(res.statusCode, await res.stream.bytesToString());
    }

    final lines = res.stream.transform(utf8.decoder).transform(const LineSplitter());
    await for (final payload in sseData(lines)) {
      try {
        final json = jsonDecode(payload);
        if (json is Map<String, dynamic>) {
          final chunk = _textOf(json);
          if (chunk.isNotEmpty) yield chunk;
        }
      } catch (_) {
        // Ignore a malformed frame rather than killing the stream.
      }
    }
  }

  @override
  Future<StepResult> step(List<ChatMessage> messages, List<ToolSpec> tools) async {
    final body = _buildBody(messages);
    if (tools.isNotEmpty) {
      body['tools'] = [
        {'functionDeclarations': [for (final t in tools) _toDeclaration(t)]}
      ];
    }

    final json = await _post('generateContent', body);
    final parts = _partsOf(json);
    var text = '';
    final toolCalls = <ToolCall>[];

    for (var i = 0; i < parts.length; i++) {
      final part = parts[i];
      final t = part['text'];
      if (t is String) text += t;

      final fc = part['functionCall'];
      final fname = (fc is Map) ? fc['name'] : null;
      if (fname is String && fname.isNotEmpty) {
        final args = (fc as Map)['args'];
        toolCalls.add(ToolCall(
          // Gemini supplies no call id; a synthetic one correlates the result we
          // send back in the same order.
          id: '${fname}_$i',
          name: fname,
          args: (args is Map) ? args.cast<String, dynamic>() : <String, dynamic>{},
        ));
      }
    }

    return StepResult(text: text.trim(), toolCalls: toolCalls);
  }

  // ─── Wire ──────────────────────────────────────────────────────────────────

  Map<String, dynamic> _buildBody(List<ChatMessage> messages) {
    final body = <String, dynamic>{
      'contents': _buildContents(messages),
      'generationConfig': {'temperature': 0.4, 'maxOutputTokens': 1200},
    };
    final system = messages
        .whereType<SystemMessage>()
        .map((m) => m.content)
        .join('\n\n');
    if (system.isNotEmpty) {
      body['systemInstruction'] = {
        'parts': [
          {'text': system}
        ]
      };
    }
    return body;
  }

  /// Maps our message union to Gemini `contents`. Consecutive tool results are
  /// merged into one `user` turn with several `functionResponse` parts — how
  /// Gemini expects the answer to a (possibly parallel) call turn.
  List<Map<String, dynamic>> _buildContents(List<ChatMessage> messages) {
    final contents = <Map<String, dynamic>>[];

    for (final m in messages) {
      switch (m) {
        case SystemMessage():
          continue;

        case ToolMessage(:final content, :final name):
          // `response` must be an object, so the summary string is wrapped.
          final part = {
            'functionResponse': {
              'name': name,
              'response': {'result': content}
            }
          };
          final last = contents.isNotEmpty ? contents.last : null;
          final lastParts = last?['parts'] as List<dynamic>?;
          final mergeable = last != null &&
              last['role'] == 'user' &&
              lastParts != null &&
              lastParts.every((p) => p is Map && p.containsKey('functionResponse'));
          if (mergeable) {
            (last['parts'] as List).add(part);
          } else {
            contents.add({
              'role': 'user',
              'parts': [part]
            });
          }

        case AssistantMessage(:final content, :final toolCalls):
          final parts = <Map<String, dynamic>>[];
          if (content.isNotEmpty) parts.add({'text': content});
          for (final c in toolCalls) {
            parts.add({
              'functionCall': {'name': c.name, 'args': c.args}
            });
          }
          // An assistant turn must carry at least one part.
          contents.add({
            'role': 'model',
            'parts': parts.isNotEmpty
                ? parts
                : [
                    {'text': ''}
                  ]
          });

        case UserMessage(:final content):
          contents.add({
            'role': 'user',
            'parts': [
              {'text': content}
            ]
          });
      }
    }

    return contents;
  }

  Map<String, dynamic> _toDeclaration(ToolSpec tool) {
    final parameters = _sanitizeSchema(tool.parameters);
    final props = parameters['properties'];
    // A declaration with an empty `parameters` object is rejected; a no-arg tool
    // simply omits the field.
    final hasParams = props is Map && props.isNotEmpty;
    return {
      'name': tool.name,
      'description': tool.description,
      if (hasParams) 'parameters': parameters,
    };
  }

  Map<String, dynamic> _sanitizeSchema(Object? schema) {
    if (schema is! Map) return <String, dynamic>{};
    final out = <String, dynamic>{};
    schema.forEach((key, value) {
      if (!_schemaKeys.contains(key)) return;
      if (key == 'properties' && value is Map) {
        final props = <String, dynamic>{};
        value.forEach((name, sub) => props[name as String] = _sanitizeSchema(sub));
        out['properties'] = props;
      } else if (key == 'items') {
        out['items'] = _sanitizeSchema(value);
      } else if (key == 'anyOf' && value is List) {
        out['anyOf'] = [for (final s in value) _sanitizeSchema(s)];
      } else {
        out[key as String] = value;
      }
    });
    return out;
  }

  // ─── Response reading ────────────────────────────────────────────────────────

  List<Map<String, dynamic>> _partsOf(Map<String, dynamic> json) {
    final candidates = json['candidates'];
    if (candidates is! List || candidates.isEmpty) return const [];
    final content = (candidates.first as Map)['content'];
    final parts = (content is Map) ? content['parts'] : null;
    if (parts is! List) return const [];
    return [
      for (final p in parts)
        if (p is Map<String, dynamic>) p
    ];
  }

  String _textOf(Map<String, dynamic> json) {
    final buf = StringBuffer();
    for (final p in _partsOf(json)) {
      final t = p['text'];
      if (t is String) buf.write(t);
    }
    return buf.toString();
  }

  // ─── POST + errors ────────────────────────────────────────────────────────────

  Future<Map<String, dynamic>> _post(String endpoint, Map<String, dynamic> body) async {
    final res = await _http.post(
      Uri.parse('$_base/models/${Uri.encodeComponent(_model)}:$endpoint'),
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': _config.apiKey,
      },
      body: jsonEncode(body),
    );
    if (res.statusCode < 200 || res.statusCode >= 300) {
      _raise(res.statusCode, res.body);
    }
    final decoded = jsonDecode(res.body);
    final map = decoded is Map<String, dynamic> ? decoded : <String, dynamic>{};
    final block = (map['promptFeedback'] as Map?)?['blockReason'];
    if (block != null) {
      throw Exception('Gemini blocked the request ($block).');
    }
    return map;
  }

  Never _raise(int status, String detail) {
    if (status == 400 && detail.contains('API key')) {
      throw const AIConfigError('Gemini rejected the API key.');
    }
    if (status == 404) {
      throw AIConfigError(
        'Gemini model "$_model" not found. Check the model name in Settings — e.g. gemini-3.5-flash.',
      );
    }
    final slice = detail.length > 300 ? detail.substring(0, 300) : detail;
    throw Exception('Gemini error $status: $slice');
  }
}
