/// Resolving which AI provider to talk to, and whether we can talk at all. PORT
/// of `src/lib/ai/index.ts`, adapted for on-device settings.
///
/// The web merged env defaults over per-user settings; here there is no env —
/// configuration is entirely the user's Settings row, and the API key lives in
/// secure storage (never the DB), so [resolveAIConfig] reads it out first and
/// folds it into the [AIConfig].
library;

import 'package:http/http.dart' as http;

import '../data/db/models/settings.dart';
import '../data/secure_store.dart';
import 'gemini.dart';
import 'openai_compatible.dart';
import 'provider.dart';

/// Builds the [AIConfig] from the settings row plus the key read from secure
/// storage. Empty base URL / model collapse to null so the providers apply their
/// own defaults (Gemini) or reject clearly (OpenAI-compatible).
Future<AIConfig> resolveAIConfig(SettingsRow settings, SecureStore secure) async {
  final apiKey = await secure.aiApiKey();
  final provider = settings.aiProvider;
  final baseUrl = settings.aiBaseUrl;
  final model = settings.aiModel;
  return AIConfig(
    provider: provider == 'openai-compatible' ? 'openai-compatible' : 'gemini',
    apiKey: apiKey ?? '',
    baseUrl: (baseUrl != null && baseUrl.isNotEmpty) ? baseUrl : null,
    model: (model != null && model.isNotEmpty) ? model : null,
  );
}

/// True when there's enough config to attempt a call — used to gate the AI UI.
bool isAIConfigured(AIConfig config) {
  if (config.apiKey.isEmpty) return false;
  if (config.provider == 'openai-compatible' &&
      (config.baseUrl == null || config.baseUrl!.isEmpty)) {
    return false;
  }
  return true;
}

/// Constructs the concrete provider. Pass a shared [httpClient] so the caller can
/// own its lifecycle (the providers only close a client they created themselves).
AIProvider getProvider(AIConfig config, {http.Client? httpClient}) {
  switch (config.provider) {
    case 'openai-compatible':
      return OpenAICompatibleProvider(config, httpClient: httpClient);
    case 'gemini':
      return GeminiProvider(config, httpClient: httpClient);
    default:
      throw AIConfigError('Unknown AI provider "${config.provider}".');
  }
}
