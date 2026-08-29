import "server-only";
import { revalidatePath } from "next/cache";
import type { z } from "zod";
import type { ToolSpec } from "@/lib/ai/provider";
import type { CurrentUser } from "@/lib/auth";

/**
 * A tool the chat agent can call.
 *
 * `spec.parameters` is hand-written JSON Schema (sent to the model, kept in a
 * form every provider accepts); `schema` is the matching Zod schema used to
 * validate the model's arguments before `run`. Two representations of the same
 * shape, on purpose — the model needs one, our type safety needs the other.
 *
 * `run` returns a short human sentence: it goes back to the model as the tool
 * result *and* is shown to the user as the action chip's label, so it should
 * read like a confirmation ("Added ‘Dentist’ on Tue 2 Sep, 15:00").
 */
export type Tool = {
  spec: ToolSpec;
  schema: z.ZodType;
  /** Deletes/cancellations. The agent only runs these after in-chat confirmation. */
  destructive?: boolean;
  run: (user: CurrentUser, args: Record<string, unknown>) => Promise<string>;
};

/**
 * Ties a Zod schema to a `run` whose `args` are the schema's validated output,
 * so each tool body gets fully-typed arguments with no per-tool casting.
 */
export function defineTool<S extends z.ZodType>(tool: {
  spec: ToolSpec;
  schema: S;
  destructive?: boolean;
  run: (user: CurrentUser, args: z.output<S>) => Promise<string>;
}): Tool {
  return tool as Tool;
}

/**
 * Best-effort cache revalidation after a write.
 *
 * The agent runs inside a streaming Route Handler, not a Server Action, so a
 * `revalidatePath` here is advisory — it refreshes the relevant page on the
 * user's next navigation. Wrapped because a revalidation failure must never
 * turn a successful write into a failed-looking tool call.
 */
export function revalidate(...paths: string[]): void {
  for (const path of paths) {
    try {
      revalidatePath(path);
    } catch {
      // Not fatal — the write already succeeded at Google/Prisma.
    }
  }
}
