/// The provider-agnostic core of the AI layer. PORT of `src/lib/ai/provider.ts`.
///
/// Everything above a concrete provider (the agent loop, the tools, the insight
/// generator) speaks only these types: a [ChatMessage] transcript in, and either
/// a completed string, a token [Stream], or a [StepResult] (text + tool calls)
/// out. Gemini and any OpenAI-compatible endpoint each implement [AIProvider].
///
/// `userId` and any server/session plumbing from the web are gone: a provider is
/// constructed from an [AIConfig] (which already carries the key read out of
/// secure storage) and talks straight to the model endpoint over `http`.
library;

/// A model's request to run one of our tools. `args` is the raw decoded JSON the
/// model supplied — it is validated against the tool's schema before running.
class ToolCall {
  const ToolCall({required this.id, required this.name, required this.args});

  final String id;
  final String name;
  final Map<String, dynamic> args;
}

/// One turn of the conversation. A sealed union so providers exhaustively map
/// each shape onto their own wire format:
///   * [SystemMessage]     — instructions; folded into the provider's system slot
///   * [UserMessage]       — the person
///   * [AssistantMessage]  — the model, optionally with [toolCalls] it wants run
///   * [ToolMessage]       — the result of one tool call, fed back for the next step
sealed class ChatMessage {
  const ChatMessage();
}

class SystemMessage extends ChatMessage {
  const SystemMessage(this.content);
  final String content;
}

class UserMessage extends ChatMessage {
  const UserMessage(this.content);
  final String content;
}

class AssistantMessage extends ChatMessage {
  const AssistantMessage(this.content, {this.toolCalls = const []});
  final String content;
  final List<ToolCall> toolCalls;
}

class ToolMessage extends ChatMessage {
  const ToolMessage({
    required this.content,
    required this.toolCallId,
    required this.name,
  });
  final String content;
  final String toolCallId;
  final String name;
}

/// A tool as advertised to the model: a name, a one-line description, and a
/// JSON-Schema object for its parameters. Providers translate this into their own
/// function-declaration shape (Gemini sanitises the schema first).
class ToolSpec {
  const ToolSpec({
    required this.name,
    required this.description,
    required this.parameters,
  });
  final String name;
  final String description;
  final Map<String, dynamic> parameters;
}

/// One agent step: any text the model emitted, plus any tool calls it wants run
/// before it continues. Both can be present; an empty [toolCalls] ends the loop.
class StepResult {
  const StepResult({required this.text, required this.toolCalls});
  final String text;
  final List<ToolCall> toolCalls;
}

/// Resolved AI settings: which provider, the key (already read from secure
/// storage), and — for OpenAI-compatible — the base URL and model. `baseUrl` is
/// unused by Gemini (it has a fixed default) and `model` falls back per provider.
class AIConfig {
  const AIConfig({
    required this.provider,
    required this.apiKey,
    this.baseUrl,
    this.model,
  });

  /// `"gemini"` or `"openai-compatible"`.
  final String provider;
  final String apiKey;
  final String? baseUrl;
  final String? model;
}

/// A configuration/credential problem the user can fix in Settings — a bad key,
/// a missing base URL, an unknown model. Surfaced to the chat as a plain message
/// rather than a crash, and distinguished from transient network errors.
class AIConfigError implements Exception {
  const AIConfigError(this.message);
  final String message;
  @override
  String toString() => message;
}

/// The provider contract. [complete] is a one-shot text reply (used by the
/// insight generator), [stream] yields text deltas (the chat's streaming reply),
/// and [step] runs one tool-calling turn.
abstract class AIProvider {
  String get name;
  Future<String> complete(List<ChatMessage> messages);
  Stream<String> stream(List<ChatMessage> messages);
  Future<StepResult> step(List<ChatMessage> messages, List<ToolSpec> tools);
}

/// Extracts SSE `data:` payloads from an already line-split byte stream. PORT of
/// `sseLines`. Callers pipe `response.stream.transform(utf8.decoder)
/// .transform(const LineSplitter())` into this and decode each yielded payload as
/// JSON. Blank lines, non-`data:` lines, and the terminal `[DONE]` are dropped.
Stream<String> sseData(Stream<String> lines) async* {
  await for (final line in lines) {
    if (!line.startsWith('data:')) continue;
    final payload = line.substring(5).trim();
    if (payload.isEmpty || payload == '[DONE]') continue;
    yield payload;
  }
}
