import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { isAIConfigured, resolveAIConfig } from "@/lib/ai";
import { Chat } from "@/components/ai/chat";
import { Badge, EmptyState } from "@/components/ui/badge";

export const metadata = { title: "AI · Personal OS" };
export const dynamic = "force-dynamic";

export default async function AIPage() {
  const user = await requireUser();

  if (!isAIConfigured(user)) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-semibold tracking-tight">AI</h1>
        <EmptyState>
          No AI provider configured.{" "}
          <Link href="/settings" className="underline underline-offset-4">
            Add a provider and API key in Settings
          </Link>
          , or set <code className="text-xs">AI_API_KEY</code> in your environment.
        </EmptyState>
      </div>
    );
  }

  // Resume the most recent conversation so follow-ups survive a page reload.
  const conversation = await db.aIConversation.findFirst({
    where: { userId: user.id },
    orderBy: { updatedAt: "desc" },
    // Newest first so `take` keeps the recent turns; reversed for display.
    include: { messages: { orderBy: { createdAt: "desc" }, take: 40 } },
  });

  const history = [...(conversation?.messages ?? [])].reverse();
  const config = resolveAIConfig(user);

  return (
    // `data-page="ai"` opts this route into the fixed-height chat frame in
    // globals.css — the transcript scrolls, the page itself doesn't.
    <div data-page="ai" className="flex min-h-0 flex-1 flex-col gap-3">
      <header className="flex shrink-0 items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">AI</h1>
        {/* Model name only — never the key or endpoint credentials. */}
        <Badge tone="outline" className="font-mono">
          {config.model}
        </Badge>
      </header>

      <Chat
        conversationId={conversation?.id ?? null}
        initialMessages={history.map((m) => ({
          role: m.role === "assistant" ? ("assistant" as const) : ("user" as const),
          content: m.content,
        }))}
      />
    </div>
  );
}
