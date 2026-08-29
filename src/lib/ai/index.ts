import "server-only";
import { env } from "@/lib/env";
import { geminiProvider } from "@/lib/ai/gemini";
import { openAICompatibleProvider } from "@/lib/ai/openai-compatible";
import { AIConfigError, type AIConfig, type AIProvider } from "@/lib/ai/provider";
import type { CurrentUser } from "@/lib/auth";

/** Settings override env where set; env is the default. */
export function resolveAIConfig(user: CurrentUser): AIConfig {
  const e = env();
  const s = user.settings;

  const provider = (s.aiProvider || e.AI_PROVIDER) as AIConfig["provider"];

  return {
    provider: provider === "openai-compatible" ? "openai-compatible" : "gemini",
    apiKey: s.aiApiKey || e.AI_API_KEY,
    baseUrl: s.aiBaseUrl || e.AI_BASE_URL,
    model: s.aiModel || e.AI_MODEL,
  };
}

export function getProvider(user: CurrentUser): AIProvider {
  const config = resolveAIConfig(user);

  switch (config.provider) {
    case "gemini":
      return geminiProvider(config);
    case "openai-compatible":
      return openAICompatibleProvider(config);
    default:
      throw new AIConfigError(`Unknown AI provider "${config.provider}".`);
  }
}

/** True when there's enough config to attempt a call — used to hide AI UI. */
export function isAIConfigured(user: CurrentUser): boolean {
  const config = resolveAIConfig(user);
  if (!config.apiKey) return false;
  if (config.provider === "openai-compatible" && !config.baseUrl) return false;
  return true;
}
