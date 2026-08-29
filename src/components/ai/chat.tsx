"use client";

import * as React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowDown, Check, Copy, CornerDownLeft, Plus, Send, Slash, Sparkles, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ActionChip, type Action } from "@/components/ai/action-chip";
import { RichText } from "@/components/ai/rich-text";
import { SlashMenu } from "@/components/ai/slash-menu";
import { AREA, matchCommands, STARTERS, type Command } from "@/components/ai/commands";
import { cn } from "@/lib/utils";

export type Message = { role: "user" | "assistant"; content: string; actions?: Action[] };

/** Mirrors the server's `AgentEvent` in `src/lib/ai/agent.ts`. */
type AgentEvent =
  | { type: "tool_call"; id: string; name: string; label: string }
  | { type: "tool_result"; id: string; name: string; ok: boolean; summary: string }
  | { type: "text"; text: string }
  | { type: "error"; message: string }
  | { type: "done" };

const MAX_CHARS = 4000;
/** Matches a bare slash query — a command must be the whole message so far. */
const SLASH = /^\/([\w-]*)$/;
/** How close to the floor still counts as "following along". */
const STICK_PX = 80;
const LIST_ID = "ai-slash-commands";

export function Chat({
  initialMessages,
  conversationId,
}: {
  initialMessages: Message[];
  conversationId: string | null;
}) {
  const [messages, setMessages] = useState<Message[]>(initialMessages);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [atBottom, setAtBottom] = useState(true);
  const [menuIndex, setMenuIndex] = useState(0);
  const [menuDismissed, setMenuDismissed] = useState(false);
  const [copied, setCopied] = useState<number | null>(null);

  const convoId = useRef(conversationId);
  const abortRef = useRef<AbortController | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  /** Whether to keep pinning to the bottom as content streams in. */
  const stick = useRef(true);
  const didInit = useRef(false);
  const lastSent = useRef<string | null>(null);

  const slashQuery = SLASH.exec(input)?.[1];
  const commands = slashQuery === undefined ? [] : matchCommands(slashQuery);
  const menuOpen = slashQuery !== undefined && !menuDismissed && !streaming && commands.length > 0;
  // Clamped, because narrowing the query can shrink the list under the cursor.
  const activeIndex = commands.length > 0 ? Math.min(menuIndex, commands.length - 1) : 0;

  // ── Scrolling ──
  // The transcript is the only scroller on the page, so it owns "am I at the
  // bottom" and we only auto-follow when the reader already was. Otherwise
  // streaming text would yank them out of the history they're reading.
  const scrollToBottom = useCallback((behavior: ScrollBehavior = "auto") => {
    const el = scroller.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior });
  }, []);

  /**
   * Lands on the newest message before the first paint. A ref callback rather
   * than a layout effect, which React warns about when this renders on the
   * server — refs only ever run on the client, and fire after children are
   * attached, so `scrollHeight` is already final.
   */
  const attachScroller = useCallback((el: HTMLDivElement | null) => {
    scroller.current = el;
    if (el && !didInit.current) {
      didInit.current = true;
      el.scrollTop = el.scrollHeight;
    }
  }, []);

  useEffect(() => {
    if (stick.current) scrollToBottom();
  }, [messages, streaming, scrollToBottom]);

  function onScroll() {
    const el = scroller.current;
    if (!el) return;
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < STICK_PX;
    stick.current = near;
    setAtBottom(near);
  }

  // Auto-grow the composer up to a ceiling, then let it scroll internally.
  useEffect(() => {
    const el = textarea.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [input]);

  // "/" anywhere on the page jumps into the composer with the palette open.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return;
      if (el?.isContentEditable) return;
      e.preventDefault();
      setInput("/");
      setMenuDismissed(false);
      textarea.current?.focus();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    setMenuIndex(0);
  }, [slashQuery]);

  // ── Streaming ──
  /** Applies one streamed event to the trailing (assistant) message. */
  function apply(event: AgentEvent) {
    if (event.type === "error") {
      setError(event.message);
      return;
    }
    if (event.type === "done") return;

    setMessages((prev) => {
      const next = [...prev];
      const last = next[next.length - 1];
      if (!last || last.role !== "assistant") return prev;

      if (event.type === "text") {
        const content = last.content ? `${last.content}\n\n${event.text}` : event.text;
        next[next.length - 1] = { ...last, content };
      } else if (event.type === "tool_call") {
        const actions = [...(last.actions ?? []), { id: event.id, name: event.name, label: event.label }];
        next[next.length - 1] = { ...last, actions };
      } else if (event.type === "tool_result") {
        const actions = (last.actions ?? []).map((a) =>
          a.id === event.id ? { ...a, ok: event.ok, summary: event.summary } : a,
        );
        next[next.length - 1] = { ...last, actions };
      }
      return next;
    });
  }

  async function send(text: string) {
    const question = text.trim();
    if (!question || streaming) return;

    setInput("");
    setError(null);
    setMenuDismissed(false);
    lastSent.current = question;
    setMessages((prev) => [...prev, { role: "user", content: question }, { role: "assistant", content: "" }]);
    setStreaming(true);
    // A fresh send always snaps to the bottom — you want to see your own message.
    stick.current = true;

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = await fetch("/api/ai/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: question, conversationId: convoId.current }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const detail = await res.text();
        throw new Error(detail || `Request failed (${res.status})`);
      }

      convoId.current = res.headers.get("X-Conversation-Id") ?? convoId.current;

      // Parse the NDJSON body line by line, holding back the trailing partial
      // line until more bytes arrive.
      const reader = res.body?.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (reader) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let nl: number;
        while ((nl = buffer.indexOf("\n")) !== -1) {
          const line = buffer.slice(0, nl).trim();
          buffer = buffer.slice(nl + 1);
          if (!line) continue;
          try {
            apply(JSON.parse(line) as AgentEvent);
          } catch {
            // Skip a malformed line rather than aborting the whole stream.
          }
        }
      }

      const tail = buffer.trim();
      if (tail) {
        try {
          apply(JSON.parse(tail) as AgentEvent);
        } catch {
          // Ignore trailing garbage.
        }
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        // Stopped on purpose — keep whatever arrived.
      } else {
        setError(err instanceof Error ? err.message : "Something went wrong.");
      }
    } finally {
      // Drop a placeholder that never received text or actions, so the
      // transcript doesn't show a blank reply.
      setMessages((prev) => {
        const last = prev[prev.length - 1];
        if (last?.role === "assistant" && !last.content && !last.actions?.length) {
          return prev.slice(0, -1);
        }
        return prev;
      });
      setStreaming(false);
      abortRef.current = null;
    }
  }

  function pick(cmd: Command) {
    setMenuDismissed(true);
    // Read-only lookups are complete sentences — fire them straight away.
    // Anything that writes waits for you to finish typing.
    if (cmd.ready) {
      void send(cmd.template);
      return;
    }
    setInput(cmd.template);
    textarea.current?.focus();
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (menuOpen) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setMenuIndex((activeIndex + 1) % commands.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setMenuIndex((activeIndex - 1 + commands.length) % commands.length);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        pick(commands[activeIndex]);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setMenuDismissed(true);
        return;
      }
    }

    if (e.key === "Escape" && streaming) {
      e.preventDefault();
      abortRef.current?.abort();
      return;
    }

    // Enter sends, Shift+Enter makes a new line.
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void send(input);
    }
  }

  async function copy(text: string, index: number) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(index);
      window.setTimeout(() => setCopied((c) => (c === index ? null : c)), 1500);
    } catch {
      // Clipboard denied (insecure context or permission) — nothing to do.
    }
  }

  const over = input.length > MAX_CHARS;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* ── Transcript ── */}
      <div className="relative min-h-0 flex-1">
        <div
          ref={attachScroller}
          onScroll={onScroll}
          role="log"
          aria-live="polite"
          aria-busy={streaming}
          aria-label="Conversation"
          className="h-full space-y-4 overflow-y-auto overscroll-contain pr-1 pb-2"
        >
          {messages.length === 0 ? (
            <EmptyState onPick={pick} />
          ) : (
            messages.map((m, i) => {
              if (m.role === "user") {
                return (
                  <div key={i} className="flex justify-end">
                    <div className="max-w-[85%] rounded-2xl rounded-br-md bg-primary px-3.5 py-2 text-sm leading-relaxed whitespace-pre-line text-primary-foreground">
                      {m.content}
                    </div>
                  </div>
                );
              }

              const busy = streaming && i === messages.length - 1;
              const waiting = busy && !m.content && !m.actions?.length;

              return (
                <div key={i} className="group/msg max-w-[92%] space-y-1.5">
                  {m.actions?.map((a) => (
                    <ActionChip key={a.id} action={a} />
                  ))}

                  {waiting && <Thinking />}

                  {m.content && (
                    <div className="text-sm leading-relaxed">
                      <RichText text={m.content} />

                      {!busy && (
                        <button
                          type="button"
                          onClick={() => copy(m.content, i)}
                          aria-label="Copy reply"
                          className="mt-1 inline-flex items-center gap-1 rounded px-1 py-0.5 text-xs text-muted-foreground opacity-0 transition-opacity hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none group-hover/msg:opacity-100"
                        >
                          {copied === i ? <Check className="size-3" /> : <Copy className="size-3" />}
                          {copied === i ? "Copied" : "Copy"}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}

          {error && (
            <div className="flex flex-wrap items-center gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
              <span className="min-w-0 flex-1">{error}</span>
              {lastSent.current && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const retry = lastSent.current;
                    setError(null);
                    if (retry) void send(retry);
                  }}
                >
                  Retry
                </Button>
              )}
            </div>
          )}
        </div>

        {/* Jump back down — only when they've scrolled away from the live edge. */}
        {!atBottom && messages.length > 0 && (
          <Button
            size="icon"
            variant="outline"
            aria-label="Scroll to latest"
            onClick={() => {
              stick.current = true;
              setAtBottom(true);
              scrollToBottom("smooth");
            }}
            className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full shadow-md"
          >
            <ArrowDown />
          </Button>
        )}
      </div>

      {/* ── Composer ── */}
      <div className="relative shrink-0 pt-2">
        {menuOpen && (
          <SlashMenu
            commands={commands}
            activeIndex={activeIndex}
            onSelect={pick}
            onHover={setMenuIndex}
            listId={LIST_ID}
          />
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void send(input);
          }}
          className={cn(
            "rounded-xl border border-input bg-background transition-colors",
            "focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/40",
            over && "border-destructive focus-within:border-destructive",
          )}
        >
          <textarea
            ref={textarea}
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              setMenuDismissed(false);
            }}
            onKeyDown={onKeyDown}
            rows={1}
            placeholder="Ask about your day, or tell me what to do…"
            aria-label="Message"
            role="combobox"
            aria-expanded={menuOpen}
            aria-controls={menuOpen ? LIST_ID : undefined}
            aria-activedescendant={menuOpen ? `${LIST_ID}-${activeIndex}` : undefined}
            className="block max-h-[200px] w-full resize-none bg-transparent px-3.5 pt-2.5 pb-1 text-sm leading-relaxed placeholder:text-muted-foreground focus:outline-none"
          />

          <div className="flex items-center justify-between gap-2 px-2 pb-2">
            <div className="flex min-w-0 items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  setInput("/");
                  setMenuDismissed(false);
                  textarea.current?.focus();
                }}
                className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <Slash className="size-3" />
                Commands
              </button>

              <span className="hidden items-center gap-1 text-xs text-muted-foreground sm:inline-flex">
                <CornerDownLeft className="size-3" />
                to send
              </span>
            </div>

            <div className="flex items-center gap-2">
              {input.length > MAX_CHARS - 400 && (
                <span className={cn("tnum text-xs", over ? "text-destructive" : "text-muted-foreground")}>
                  {input.length}/{MAX_CHARS}
                </span>
              )}

              {messages.length > 0 && !streaming && (
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label="Start a new chat"
                  onClick={() => {
                    // The next send carries no conversationId, so the server
                    // opens a fresh thread. Nothing is deleted.
                    convoId.current = null;
                    setMessages([]);
                    setError(null);
                    setInput("");
                    textarea.current?.focus();
                  }}
                >
                  <Plus />
                  New
                </Button>
              )}

              {streaming ? (
                <Button size="sm" variant="outline" onClick={() => abortRef.current?.abort()}>
                  <Square />
                  Stop
                </Button>
              ) : (
                <Button size="sm" type="submit" disabled={!input.trim() || over}>
                  <Send />
                  Send
                </Button>
              )}
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

/** Three-dot placeholder for the gap before the first token or tool call. */
function Thinking() {
  return (
    <div className="flex items-center gap-1.5 py-1" aria-label="Thinking">
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className="size-1.5 animate-pulse rounded-full bg-muted-foreground"
          style={{ animationDelay: `${i * 180}ms` }}
        />
      ))}
    </div>
  );
}

/** First-run surface: says what it can do, and gives one starter per area. */
function EmptyState({ onPick }: { onPick: (cmd: Command) => void }) {
  return (
    <div className="flex h-full flex-col justify-center gap-5 py-6">
      <div className="space-y-1.5">
        <Sparkles className="size-5 text-muted-foreground" />
        <h2 className="font-display text-lg font-semibold tracking-tight">
          Ask about your day — or just tell me what to do.
        </h2>
        <p className="text-sm text-muted-foreground">
          I can add calendar events, capture notes, add and complete tasks, write your journal,
          track goals and log health readings. Type <kbd className="rounded bg-muted px-1 font-mono text-xs">/</kbd>{" "}
          for shortcuts.
        </p>
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        {STARTERS.map((cmd) => {
          const area = AREA[cmd.area];
          const Icon = area.icon;
          return (
            <button
              key={cmd.name}
              type="button"
              onClick={() => onPick(cmd)}
              className="flex items-center gap-2.5 rounded-lg border border-border bg-card px-3 py-2.5 text-left text-sm transition-colors hover:bg-accent"
            >
              <Icon className={cn("size-4 shrink-0", area.text)} />
              <span className="min-w-0 flex-1 truncate">{cmd.label}</span>
              <code className="shrink-0 font-mono text-xs text-muted-foreground">/{cmd.name}</code>
            </button>
          );
        })}
      </div>
    </div>
  );
}
