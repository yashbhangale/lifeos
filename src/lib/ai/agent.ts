import "server-only";
import { getProvider } from "@/lib/ai";
import { AIConfigError, type ChatMessage, type ToolCall } from "@/lib/ai/provider";
import { findTool, toolSpecs } from "@/lib/ai/tools";
import { GoogleAuthError } from "@/lib/google/oauth";
import type { CurrentUser } from "@/lib/auth";

/**
 * The chat agent: a server-side tool-calling loop.
 *
 * Each round asks the provider for one non-streaming `step()`. If the model
 * asked for tools, we run them, feed the summaries back, and loop; when it
 * replies with text and no tools, that's the answer. Everything the loop does
 * is surfaced as an `AgentEvent` so the route can stream it to the client as
 * NDJSON — pending chips, resolved chips, text, and errors.
 */

export type AgentEvent =
  /** The model wants to run a tool; show a pending chip. */
  | { type: "tool_call"; id: string; name: string; label: string }
  /** That tool finished (or failed); resolve the chip. */
  | { type: "tool_result"; id: string; name: string; ok: boolean; summary: string }
  /** A chunk of the assistant's reply. */
  | { type: "text"; text: string }
  /** The whole turn failed before an answer — provider or unexpected error. */
  | { type: "error"; message: string }
  /** Terminal event, always last. */
  | { type: "done" };

/** Enough rounds for look-up-then-act chains; a hard stop against loops. */
const MAX_STEPS = 6;

/** Turns a tool name into a "…" pending label, e.g. create_calendar_event → "Adding calendar event…". */
const VERBS: Record<string, string> = {
  list: "Reading",
  search: "Searching",
  create: "Adding",
  add: "Adding",
  append: "Updating",
  update: "Updating",
  set: "Updating",
  complete: "Completing",
  reopen: "Reopening",
  log: "Logging",
  delete: "Deleting",
};

function pendingLabel(name: string): string {
  const [verb, ...rest] = name.split("_");
  const action = VERBS[verb] ?? "Working on";
  const object = rest.filter((w) => w !== "to").join(" ") || "it";
  return `${action} ${object}…`;
}

function describe(err: unknown): string {
  if (err instanceof AIConfigError) return err.message;
  if (err instanceof GoogleAuthError) return err.message;
  if (err instanceof Error) return err.message;
  return "Something went wrong.";
}

type ToolOutcome = { ok: boolean; summary: string };

/** Validates one tool call's args and runs it, never throwing. */
async function runToolCall(user: CurrentUser, call: ToolCall): Promise<ToolOutcome> {
  const tool = findTool(call.name);
  if (!tool) {
    return { ok: false, summary: `Unknown tool "${call.name}".` };
  }

  const parsed = tool.schema.safeParse(call.args);
  if (!parsed.success) {
    const detail = parsed.error.issues.map((i) => i.message).join("; ") || "invalid arguments";
    // Fed back to the model, which can correct the call and try again.
    return { ok: false, summary: `Couldn't run ${call.name}: ${detail}.` };
  }

  try {
    const summary = await tool.run(user, parsed.data as Record<string, unknown>);
    return { ok: true, summary };
  } catch (err) {
    return { ok: false, summary: describe(err) };
  }
}

export async function* runAgent(
  user: CurrentUser,
  messages: ChatMessage[],
): AsyncGenerator<AgentEvent> {
  let provider;
  try {
    provider = getProvider(user);
  } catch (err) {
    yield { type: "error", message: describe(err) };
    yield { type: "done" };
    return;
  }

  const specs = toolSpecs();
  const convo: ChatMessage[] = [...messages];
  let emittedText = false;
  let ranTool = false;

  for (let step = 0; step < MAX_STEPS; step++) {
    let result;
    try {
      result = await provider.step(convo, specs);
    } catch (err) {
      yield { type: "error", message: describe(err) };
      yield { type: "done" };
      return;
    }

    if (result.text) {
      emittedText = true;
      yield { type: "text", text: result.text };
    }

    // No tool calls → the model has answered; we're done.
    if (result.toolCalls.length === 0) {
      if (!emittedText) {
        yield {
          type: "text",
          text: ranTool
            ? "Done — anything else?"
            : "I'm not sure how to help with that. Could you rephrase?",
        };
      }
      yield { type: "done" };
      return;
    }

    // Round-trip the assistant turn so the next step sees its own calls.
    convo.push({ role: "assistant", content: result.text, toolCalls: result.toolCalls });

    for (const call of result.toolCalls) {
      ranTool = true;
      yield { type: "tool_call", id: call.id, name: call.name, label: pendingLabel(call.name) };

      const outcome = await runToolCall(user, call);
      yield { type: "tool_result", id: call.id, name: call.name, ...outcome };

      convo.push({ role: "tool", content: outcome.summary, toolCallId: call.id, name: call.name });
    }
  }

  // Ran out of steps without a final text answer.
  if (!emittedText) {
    yield { type: "text", text: "I've taken the actions above. Let me know if there's more." };
  }
  yield { type: "done" };
}
