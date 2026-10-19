/// Any OpenAI-compatible `/chat/completions` endpoint: AgentRouter, OpenRouter,
/// Together, Groq, a local Ollama, etc. PORT of `src/lib/ai/openai-compatible.ts`.
/// Only the base URL changes; the wire shape is OpenAI's.
library;

import 'dart:convert';

import 'package:http/http.dart' as http;

import 'provider.dart';

class OpenAICompatibleProvider implements AIProvider {
  OpenAICompatibleProvider(this._config, {http.Client? httpClient})
      : _http = httpClient ?? http.Client(),
        _ownsClient = httpClient == null {
    if (_config.apiKey.isEmpty) {
      throw const AIConfigError('No AI API key is set.');
    }
    final b = _config.baseUrl;
    if (b == null || b.isEmpty) {
      throw const AIConfigError(
        'A base URL is required for an OpenAI-compatible provider '
        '(e.g. https://openrouter.ai/api/v1).',
      );
    }
    final m = _config.model;
    if (m == null || m.isEmpty) {
      throw const AIConfigError('A model is required. Set the AI model in Settings.');
    }
  }

  final AIConfig _config;
  final http.Client _http;
  final bool _ownsClient;

  String get _model => _config.model!;
  String get _baseUrl => _config.baseUrl!;
  String get _url => '${_baseUrl.replaceAll(RegExp(r'/+$'), '')}/chat/completions';

  @override
  String get name => 'openai-compatible:$_model';

  void close() {
    if (_ownsClient) _http.close();
  }

  // ─── Public API ────────────────────────────────────────────────────────────

  @override
  Future<String> complete(List<ChatMessage> messages) async {
    final json = await _post(_body(messages, stream: false));
    final content = _firstMessage(json)?['content'];
    return (content is String ? content : '').trim();
  }

  @override
  Stream<String> stream(List<ChatMessage> messages) async* {
    final req = http.Request('POST', Uri.parse(_url));
    req.headers['Content-Type'] = 'application/json';
    req.headers['Authorization'] = 'Bearer ${_config.apiKey}';
    req.body = jsonEncode(_body(messages, stream: true));

    final res = await _http.send(req);
    if (res.statusCode < 200 || res.statusCode >= 300) {
      _raise(res.statusCode, await res.stream.bytesToString());
    }

    final lines = res.stream.transform(utf8.decoder).transform(const LineSplitter());
    await for (final payload in sseData(lines)) {
      try {
        final json = jsonDecode(payload);
        if (json is Map<String, dynamic>) {
          final choices = json['choices'];
          if (choices is List && choices.isNotEmpty) {
            final delta = (choices.first as Map)['delta'];
            final chunk = (delta is Map) ? delta['content'] : null;
            if (chunk is String && chunk.isNotEmpty) yield chunk;
          }
        }
      } catch (_) {
        // Skip malformed frames.
      }
    }
  }

  @override
  Future<StepResult> step(List<ChatMessage> messages, List<ToolSpec> tools) async {
    final json = await _post(_body(messages, stream: false, tools: tools));
    final message = _firstMessage(json);

    final toolCalls = <ToolCall>[];
    final raw = message?['tool_calls'];
    if (raw is List) {
      for (final r in raw) {
        if (r is! Map) continue;
        final fn = r['function'];
        final fname = (fn is Map) ? fn['name'] : null;
        if (fname is! String || fname.isEmpty) continue;

        var args = <String, dynamic>{};
        final argStr = (fn as Map)['arguments'];
        if (argStr is String && argStr.isNotEmpty) {
          try {
            final parsed = jsonDecode(argStr);
            // A malformed argument blob becomes empty args; the tool's schema then
            // reports the real problem back to the model.
            if (parsed is Map<String, dynamic>) args = parsed;
          } catch (_) {}
        }

        final rawId = r['id'];
        final id = (rawId is String && rawId.isNotEmpty) ? rawId : fname;
        toolCalls.add(ToolCall(id: id, name: fname, args: args));
      }
    }

    final content = message?['content'];
    return StepResult(text: (content is String ? content : '').trim(), toolCalls: toolCalls);
  }

  // ─── Wire ──────────────────────────────────────────────────────────────────

  /// Our message union → the wire shape `/chat/completions` expects.
  List<Map<String, dynamic>> _toWireMessages(List<ChatMessage> messages) {
    final out = <Map<String, dynamic>>[];
    for (final m in messages) {
      switch (m) {
        case AssistantMessage(:final content, :final toolCalls):
          if (toolCalls.isNotEmpty) {
            out.add({
              'role': 'assistant',
              'content': content.isNotEmpty ? content : null,
              'tool_calls': [
                for (final c in toolCalls)
                  {
                    'id': c.id,
                    'type': 'function',
                    'function': {'name': c.name, 'arguments': jsonEncode(c.args)},
                  }
              ],
            });
          } else {
            out.add({'role': 'assistant', 'content': content});
          }
        case ToolMessage(:final content, :final toolCallId, :final name):
          out.add({
            'role': 'tool',
            'tool_call_id': toolCallId,
            'name': name,
            'content': content,
          });
        case SystemMessage(:final content):
          out.add({'role': 'system', 'content': content});
        case UserMessage(:final content):
          out.add({'role': 'user', 'content': content});
      }
    }
    return out;
  }

  Map<String, dynamic> _body(
    List<ChatMessage> messages, {
    required bool stream,
    List<ToolSpec>? tools,
  }) {
    final body = <String, dynamic>{
      'model': _model,
      'temperature': 0.4,
      'max_tokens': 1200,
      'messages': _toWireMessages(messages),
      'stream': stream,
    };
    if (tools != null && tools.isNotEmpty) {
      body['tools'] = [
        for (final t in tools)
          {
            'type': 'function',
            'function': {
              'name': t.name,
              'description': t.description,
              'parameters': t.parameters,
            },
          }
      ];
      body['tool_choice'] = 'auto';
    }
    return body;
  }

  Map<String, dynamic>? _firstMessage(Map<String, dynamic> json) {
    final choices = json['choices'];
    if (choices is! List || choices.isEmpty) return null;
    final msg = (choices.first as Map)['message'];
    return msg is Map<String, dynamic> ? msg : null;
  }

  // ─── POST + errors ────────────────────────────────────────────────────────────

  Future<Map<String, dynamic>> _post(Map<String, dynamic> body) async {
    final res = await _http.post(
      Uri.parse(_url),
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ${_config.apiKey}',
      },
      body: jsonEncode(body),
    );
    if (res.statusCode < 200 || res.statusCode >= 300) {
      _raise(res.statusCode, res.body);
    }
    final decoded = jsonDecode(res.body);
    return decoded is Map<String, dynamic> ? decoded : <String, dynamic>{};
  }

  Never _raise(int status, String detail) {
    if (status == 401 || status == 403) {
      throw const AIConfigError('The AI provider rejected your API key.');
    }
    if (status == 404) {
      throw AIConfigError(
        'Model "$_model" not found at $_baseUrl. Check the model name and base URL in Settings.',
      );
    }
    final slice = detail.length > 300 ? detail.substring(0, 300) : detail;
    throw Exception('AI provider error $status: $slice');
  }
}
