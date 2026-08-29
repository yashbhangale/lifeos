import "server-only";
import {
  AIConfigError,
  sseLines,
  type AIConfig,
  type AIProvider,
  type ChatMessage,
  type StepResult,
  type ToolCall,
  type ToolSpec,
} from "@/lib/ai/provider";

const DEFAULT_BASE = "https://generativelanguage.googleapis.com/v1beta";

type GeminiFunctionCall = { name?: string; args?: Record<string, unknown> };
type GeminiPart = {
  text?: string;
  functionCall?: GeminiFunctionCall;
  functionResponse?: { name: string; response: Record<string, unknown> };
};
type GeminiContent = { role: "user" | "model"; parts: GeminiPart[] };
type GeminiCandidate = { content?: { parts?: GeminiPart[] } };
type GeminiResponse = {
  candidates?: GeminiCandidate[];
  promptFeedback?: { blockReason?: string };
  error?: { message?: string };
};

/**
 * Keys Gemini's schema dialect (a subset of OpenAPI) actually accepts. JSON
 * Schema extras like `$schema`, `additionalProperties` and `default` make it
 * reject the whole tool declaration with a 400, so they're dropped recursively.
 */
const SCHEMA_KEYS = new Set([
  "type",
  "format",
  "description",
  "nullable",
  "enum",
  "items",
  "properties",
  "required",
  "minItems",
  "maxItems",
  "anyOf",
]);

function sanitizeSchema(schema: unknown): Record<string, unknown> {
  if (!schema || typeof schema !== "object") return {};
  const out: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(schema as Record<string, unknown>)) {
    if (!SCHEMA_KEYS.has(key)) continue;

    if (key === "properties" && value && typeof value === "object") {
      const props: Record<string, unknown> = {};
      for (const [name, sub] of Object.entries(value as Record<string, unknown>)) {
        props[name] = sanitizeSchema(sub);
      }
      out.properties = props;
    } else if (key === "items") {
      out.items = sanitizeSchema(value);
    } else if (key === "anyOf" && Array.isArray(value)) {
      out.anyOf = value.map(sanitizeSchema);
    } else {
      out[key] = value;
    }
  }

  return out;
}

function toDeclaration(tool: ToolSpec) {
  const parameters = sanitizeSchema(tool.parameters);
  const props = parameters.properties as Record<string, unknown> | undefined;
  // A declaration with an empty `parameters` object is rejected; a no-arg tool
  // simply omits the field.
  const hasParams = props && Object.keys(props).length > 0;

  return {
    name: tool.name,
    description: tool.description,
    ...(hasParams ? { parameters } : {}),
  };
}

/**
 * Gemini's REST API. Its shape differs from OpenAI's in ways that matter here:
 * the system prompt goes in a dedicated `systemInstruction` field, roles are
 * `user`/`model`, and a tool result is a `functionResponse` part sent back under
 * `role: "user"` — not a distinct "tool" role.
 */
export function geminiProvider(config: AIConfig): AIProvider {
  if (!config.apiKey) {
    throw new AIConfigError("AI_API_KEY is not set. Add a Gemini API key in Settings or .env.");
  }

  const base = (config.baseUrl || DEFAULT_BASE).replace(/\/+$/, "");
  const model = config.model || "gemini-3.5-flash";

  function systemInstruction(messages: ChatMessage[]) {
    const system = messages
      .filter((m) => m.role === "system")
      .map((m) => m.content)
      .join("\n\n");
    return system ? { systemInstruction: { parts: [{ text: system }] } } : {};
  }

  /**
   * Maps our message union to Gemini `contents`. Consecutive `tool` results are
   * merged into one `user` turn with several `functionResponse` parts, which is
   * how Gemini expects the answer to a parallel-call turn.
   */
  function buildContents(messages: ChatMessage[]): GeminiContent[] {
    const contents: GeminiContent[] = [];

    for (const m of messages) {
      if (m.role === "system") continue;

      if (m.role === "tool") {
        const part: GeminiPart = {
          // `response` must be an object, so the summary string is wrapped.
          functionResponse: { name: m.name, response: { result: m.content } },
        };
        const last = contents[contents.length - 1];
        if (last && last.role === "user" && last.parts.every((p) => p.functionResponse)) {
          last.parts.push(part);
        } else {
          contents.push({ role: "user", parts: [part] });
        }
        continue;
      }

      if (m.role === "assistant") {
        const parts: GeminiPart[] = [];
        if (m.content) parts.push({ text: m.content });
        for (const c of m.toolCalls ?? []) {
          parts.push({ functionCall: { name: c.name, args: c.args } });
        }
        // An assistant turn must carry at least one part.
        contents.push({ role: "model", parts: parts.length ? parts : [{ text: "" }] });
        continue;
      }

      contents.push({ role: "user", parts: [{ text: m.content }] });
    }

    return contents;
  }

  function buildBody(messages: ChatMessage[]) {
    return {
      ...systemInstruction(messages),
      contents: buildContents(messages),
      generationConfig: { temperature: 0.4, maxOutputTokens: 1200 },
    };
  }

  function textOf(payload: GeminiResponse): string {
    return (payload.candidates?.[0]?.content?.parts ?? [])
      .map((p) => p.text ?? "")
      .join("");
  }

  async function post(endpoint: string, body: unknown) {
    const res = await fetch(`${base}/models/${encodeURIComponent(model)}:${endpoint}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        // Header rather than ?key= so the key never lands in logs or history.
        "x-goog-api-key": config.apiKey,
      },
      body: JSON.stringify(body),
      cache: "no-store",
    });

    if (!res.ok) {
      const detail = await res.text();
      if (res.status === 400 && detail.includes("API key")) {
        throw new AIConfigError("Gemini rejected the API key.");
      }
      if (res.status === 404) {
        throw new AIConfigError(
          `Gemini model "${model}" not found. Check AI_MODEL — e.g. gemini-3.5-flash.`,
        );
      }
      throw new Error(`Gemini error ${res.status}: ${detail.slice(0, 300)}`);
    }

    return res;
  }

  return {
    name: `gemini:${model}`,

    async complete(messages) {
      const res = await post("generateContent", buildBody(messages));
      const payload = (await res.json()) as GeminiResponse;

      if (payload.promptFeedback?.blockReason) {
        throw new Error(`Gemini blocked the request (${payload.promptFeedback.blockReason}).`);
      }

      return textOf(payload).trim();
    },

    async *stream(messages) {
      const res = await post("streamGenerateContent?alt=sse", buildBody(messages));

      for await (const payload of sseLines(res)) {
        try {
          const chunk = textOf(JSON.parse(payload) as GeminiResponse);
          if (chunk) yield chunk;
        } catch {
          // Ignore a malformed frame rather than killing the stream.
        }
      }
    },

    async step(messages, tools) {
      const body = {
        ...buildBody(messages),
        ...(tools.length
          ? { tools: [{ functionDeclarations: tools.map(toDeclaration) }] }
          : {}),
      };

      const res = await post("generateContent", body);
      const payload = (await res.json()) as GeminiResponse;

      if (payload.promptFeedback?.blockReason) {
        throw new Error(`Gemini blocked the request (${payload.promptFeedback.blockReason}).`);
      }

      const parts = payload.candidates?.[0]?.content?.parts ?? [];
      let text = "";
      const toolCalls: ToolCall[] = [];

      parts.forEach((part, i) => {
        if (part.text) text += part.text;
        if (part.functionCall?.name) {
          toolCalls.push({
            // Gemini doesn't supply a call id; a synthetic one is enough to
            // correlate the result we send back in the same order.
            id: `${part.functionCall.name}_${i}`,
            name: part.functionCall.name,
            args: part.functionCall.args ?? {},
          });
        }
      });

      return { text: text.trim(), toolCalls } satisfies StepResult;
    },
  };
}
