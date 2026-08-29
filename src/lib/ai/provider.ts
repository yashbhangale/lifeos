import "server-only";

/**
 * Two concrete providers behind one interface. Config comes from env, with
 * optional per-user overrides in Settings. Credentials never leave the server.
 */

/** One function call the model asked for. `id` correlates the result back. */
export type ToolCall = { id: string; name: string; args: Record<string, unknown> };

/**
 * A turn in the conversation.
 *
 * Every variant keeps a `content: string`, so the read-only `complete`/`stream`
 * paths (which only ever see system/user/assistant text) compile unchanged. The
 * `assistant` and `tool` variants carry the extra fields the agent loop needs to
 * round-trip a function call and its result.
 */
export type ChatMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; toolCalls?: ToolCall[] }
  | { role: "tool"; content: string; toolCallId: string; name: string };

/** A tool the model may call, described as JSON Schema for its parameters. */
export type ToolSpec = {
  name: string;
  description: string;
  /** JSON Schema object: `{ type: "object", properties: {...}, required: [...] }`. */
  parameters: Record<string, unknown>;
};

/** One agent round: the model either asked for tools, produced text, or both. */
export type StepResult = { text: string; toolCalls: ToolCall[] };

export type AIConfig = {
  provider: "gemini" | "openai-compatible";
  apiKey: string;
  baseUrl: string;
  model: string;
};

export interface AIProvider {
  readonly name: string;
  /** Single-shot completion — used for the daily insight. */
  complete(messages: ChatMessage[]): Promise<string>;
  /** Token stream — used for text-only replies. */
  stream(messages: ChatMessage[]): AsyncIterable<string>;
  /**
   * One non-streaming round of the tool-calling loop. Returns the model's text
   * and/or the tool calls it wants run. The caller executes the tools, appends
   * their results as `tool` messages, and calls `step` again until `toolCalls`
   * comes back empty.
   */
  step(messages: ChatMessage[], tools: ToolSpec[]): Promise<StepResult>;
}

export class AIConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AIConfigError";
  }
}

/** Reads an SSE body and yields each `data:` payload, ignoring keep-alives. */
export async function* sseLines(res: Response): AsyncGenerator<string> {
  if (!res.body) return;

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });

      // Events are separated by a blank line; keep the trailing partial.
      const chunks = buffer.split("\n");
      buffer = chunks.pop() ?? "";

      for (const line of chunks) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        const payload = trimmed.slice(5).trim();
        if (payload && payload !== "[DONE]") yield payload;
      }
    }
  } finally {
    reader.releaseLock();
  }
}
