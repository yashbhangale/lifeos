import { currentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { getProvider } from "@/lib/ai";
import { runAgent, type AgentEvent } from "@/lib/ai/agent";
import { AGENT_SYSTEM_PROMPT, buildChatContext } from "@/lib/ai/context";
import { AIConfigError, type ChatMessage } from "@/lib/ai/provider";

/** Keep the last N turns of history — enough for follow-ups, bounded in size. */
const HISTORY_TURNS = 12;
const MAX_MESSAGE_CHARS = 4000;

/**
 * Runs one chat turn as a tool-calling agent and streams the result as NDJSON —
 * one JSON `AgentEvent` per line. The client renders tool calls as live action
 * chips and the text events as the reply.
 *
 * A Route Handler rather than a Server Action, because Server Actions can't
 * stream a response body incrementally.
 */
export async function POST(req: Request) {
  const user = await currentUser();
  if (!user) return new Response("Unauthorized", { status: 401 });

  let body: { message?: unknown; conversationId?: unknown };
  try {
    body = await req.json();
  } catch {
    return new Response("Invalid JSON", { status: 400 });
  }

  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (!message) return new Response("Message is required", { status: 400 });
  if (message.length > MAX_MESSAGE_CHARS) {
    return new Response("Message is too long", { status: 400 });
  }

  const conversationId =
    typeof body.conversationId === "string" && body.conversationId ? body.conversationId : null;

  // Pre-flight the provider so a misconfiguration is a clean 400, not a streamed
  // error the client has to unpack. The agent re-resolves it internally too.
  try {
    getProvider(user);
  } catch (err) {
    const detail = err instanceof AIConfigError ? err.message : "AI provider isn't configured.";
    return new Response(detail, { status: 400 });
  }

  // ── Conversation record ──
  const conversation = conversationId
    ? await db.aIConversation.findFirst({
        where: { id: conversationId, userId: user.id },
        include: {
          // Newest first so `take` keeps the *recent* turns; reversed below.
          messages: { orderBy: { createdAt: "desc" }, take: HISTORY_TURNS * 2 },
        },
      })
    : null;

  const convo =
    conversation ??
    (await db.aIConversation.create({
      data: { userId: user.id, title: message.slice(0, 80) },
      include: { messages: true },
    }));

  const history = [...convo.messages].reverse();

  await db.aIMessage.create({
    data: { conversationId: convo.id, role: "user", content: message },
  });

  // ── Prompt ──
  const context = await buildChatContext(user);

  const messages: ChatMessage[] = [
    { role: "system", content: `${AGENT_SYSTEM_PROMPT}\n\n# DATA\n\n${context}` },
    // Persisted history is user/assistant text only. Typed per-branch so each
    // literal lands on a concrete member of the ChatMessage union.
    ...history.map((m): ChatMessage =>
      m.role === "assistant"
        ? { role: "assistant", content: m.content }
        : { role: "user", content: m.content },
    ),
    { role: "user", content: message },
  ];

  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const answerParts: string[] = [];
      let closed = false;

      /** Serialise one event as an NDJSON line, tolerating a disconnected client. */
      const send = (event: AgentEvent) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        } catch {
          // Client went away — stop writing, but let the loop finish so any
          // in-flight tool completes and the reply is still persisted.
          closed = true;
        }
      };

      try {
        for await (const event of runAgent(user, messages)) {
          if (event.type === "text") answerParts.push(event.text);
          send(event);
        }
      } catch (err) {
        const detail = err instanceof Error ? err.message : "The AI request failed.";
        send({ type: "error", message: detail });
      }

      const answer = answerParts.join("\n\n").trim();
      if (answer) {
        await db.aIMessage.create({
          data: { conversationId: convo.id, role: "assistant", content: answer },
        });
        await db.aIConversation.update({
          where: { id: convo.id },
          data: { updatedAt: new Date() },
        });
      }

      if (!closed) controller.close();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "X-Conversation-Id": convo.id,
    },
  });
}
