import * as React from "react";

/**
 * A deliberately tiny Markdown subset for assistant replies: paragraphs,
 * bullet and numbered lists, `**bold**`, `*italic*` and `` `code` ``.
 *
 * The model reliably emits these and nothing more elaborate, so a full parser
 * (and its dependency) would be dead weight. Everything is built as React
 * nodes — no `dangerouslySetInnerHTML`, so model output can't inject markup.
 */

const INLINE = /(\*\*[^*\n]+\*\*|\*[^*\n]+\*|`[^`\n]+`)/g;

function inline(text: string): React.ReactNode[] {
  return text.split(INLINE).map((part, i) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={i} className="font-semibold">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code key={i} className="rounded bg-muted px-1 py-0.5 font-mono text-[0.8125rem]">
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
      return <em key={i}>{part.slice(1, -1)}</em>;
    }
    return part;
  });
}

const BULLET = /^\s*[-*•]\s+/;
const NUMBERED = /^\s*\d+[.)]\s+/;

type Block =
  | { kind: "p"; lines: string[] }
  | { kind: "ul" | "ol"; items: string[] };

/** Groups lines into paragraphs and runs of list items. */
function blocks(text: string): Block[] {
  const out: Block[] = [];

  for (const raw of text.split("\n")) {
    const line = raw.trimEnd();

    if (!line.trim()) {
      // A blank line closes whatever was open.
      out.push({ kind: "p", lines: [] });
      continue;
    }

    const kind = BULLET.test(line) ? "ul" : NUMBERED.test(line) ? "ol" : null;

    if (kind) {
      const item = line.replace(kind === "ul" ? BULLET : NUMBERED, "");
      const last = out[out.length - 1];
      if (last && last.kind === kind) last.items.push(item);
      else out.push({ kind, items: [item] });
      continue;
    }

    const last = out[out.length - 1];
    if (last && last.kind === "p" && last.lines.length > 0) last.lines.push(line);
    else out.push({ kind: "p", lines: [line] });
  }

  return out.filter((b) => (b.kind === "p" ? b.lines.length > 0 : b.items.length > 0));
}

export function RichText({ text }: { text: string }) {
  return (
    <div className="space-y-2">
      {blocks(text).map((block, i) => {
        if (block.kind === "p") {
          return (
            <p key={i} className="whitespace-pre-line">
              {block.lines.map((line, j) => (
                <React.Fragment key={j}>
                  {j > 0 && "\n"}
                  {inline(line)}
                </React.Fragment>
              ))}
            </p>
          );
        }

        const List = block.kind === "ul" ? "ul" : "ol";
        return (
          <List
            key={i}
            className={
              block.kind === "ul"
                ? "list-disc space-y-1 pl-5"
                : "list-decimal space-y-1 pl-5"
            }
          >
            {block.items.map((item, j) => (
              <li key={j}>{inline(item)}</li>
            ))}
          </List>
        );
      })}
    </div>
  );
}
