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

type RawToolCall = {
  id?: string;
  function?: { name?: string; arguments?: string };
};
type ChatCompletion = {
  choices?: {
    message?: { content?: string | null; tool_calls?: RawToolCall[] };
    delta?: { content?: string };
  }[];
  error?: { message?: string };
};

/** Our message union → the wire shape `/chat/completions` expects. */
function toWireMessages(messages: ChatMessage[]): unknown[] {
  return messages.map((m) => {
    if (m.role === "assistant" && m.toolCalls?.length) {
      return {
        role: "assistant",
        content: m.content || null,
        tool_calls: m.toolCalls.map((c) => ({
          id: c.id,
          type: "function",
          function: { name: c.name, arguments: JSON.stringify(c.args) },
        })),
      };
    }
    if (m.role === "tool") {
      return { role: "tool", tool_call_id: m.toolCallId, name: m.name, content: m.content };
    }
    return { role: m.role, content: m.content };
  });
}

/**
 * Any OpenAI-compatible `/chat/completions` endpoint: AgentRouter, OpenRouter,
 * Together, Groq, a local Ollama, etc. Only the base URL changes.
 */
export function openAICompatibleProvider(config: AIConfig): AIProvider {
  if (!config.apiKey) {
    throw new AIConfigError("AI_API_KEY is not set.");
  }
  if (!config.baseUrl) {
    throw new AIConfigError(
      "AI_BASE_URL is required for an OpenAI-compatible provider " +
        "(e.g. https://openrouter.ai/api/v1).",
    );
  }
  if (!config.model) {
    throw new AIConfigError("AI_MODEL is not set.");
  }

  const url = `${config.baseUrl.replace(/\/+$/, "")}/chat/completions`;

  async function call(body: Record<string, unknown>) {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({ model: config.model, temperature: 0.4, max_tokens: 1200, ...body }),
      cache: "no-store",
    });

    if (!res.ok) {
      const detail = await res.text();
      if (res.status === 401 || res.status === 403) {
        throw new AIConfigError("The AI provider rejected your API key.");
      }
      if (res.status === 404) {
        throw new AIConfigError(
          `Model "${config.model}" not found at ${config.baseUrl}. Check AI_MODEL and AI_BASE_URL.`,
        );
      }
      throw new Error(`AI provider error ${res.status}: ${detail.slice(0, 300)}`);
    }

    return res;
  }

  return {
    name: `openai-compatible:${config.model}`,

    async complete(messages) {
      const res = await call({ messages: toWireMessages(messages), stream: false });
      const payload = (await res.json()) as ChatCompletion;
      return (payload.choices?.[0]?.message?.content ?? "").trim();
    },

    async *stream(messages) {
      const res = await call({ messages: toWireMessages(messages), stream: true });

      for await (const payload of sseLines(res)) {
        try {
          const chunk = (JSON.parse(payload) as ChatCompletion).choices?.[0]?.delta?.content;
          if (chunk) yield chunk;
        } catch {
          // Skip malformed frames.
        }
      }
    },

    async step(messages, tools) {
      const res = await call({
        messages: toWireMessages(messages),
        stream: false,
        ...(tools.length
          ? {
              tools: tools.map((t) => ({
                type: "function",
                function: {
                  name: t.name,
                  description: t.description,
                  parameters: t.parameters,
                },
              })),
              tool_choice: "auto",
            }
          : {}),
      });

      const message = ((await res.json()) as ChatCompletion).choices?.[0]?.message;
      const toolCalls: ToolCall[] = [];

      for (const raw of message?.tool_calls ?? []) {
        if (!raw.function?.name) continue;
        let args: Record<string, unknown> = {};
        try {
          args = raw.function.arguments ? JSON.parse(raw.function.arguments) : {};
        } catch {
          // A malformed argument blob becomes empty args; the tool's zod schema
          // then reports the real problem back to the model.
        }
        toolCalls.push({ id: raw.id ?? raw.function.name, name: raw.function.name, args });
      }

      return { text: (message?.content ?? "").trim(), toolCalls } satisfies StepResult;
    },
  };
}
