import "server-only";
import type { ToolSpec } from "@/lib/ai/provider";
import type { Tool } from "@/lib/ai/tools/registry";
import { calendarTools } from "@/lib/ai/tools/calendar";
import { taskTools } from "@/lib/ai/tools/tasks";
import { noteTools } from "@/lib/ai/tools/notes";
import { journalTools } from "@/lib/ai/tools/journal";
import { goalTools } from "@/lib/ai/tools/goals";
import { healthTools } from "@/lib/ai/tools/health";

/**
 * Every tool the chat agent can call, across all features. Order is the order
 * they're offered to the model — reads before writes within each group, which
 * nudges it to look things up before mutating them.
 */
export const TOOLS: Tool[] = [
  ...calendarTools,
  ...taskTools,
  ...noteTools,
  ...journalTools,
  ...goalTools,
  ...healthTools,
];

const BY_NAME = new Map(TOOLS.map((tool) => [tool.spec.name, tool]));

/** The specs sent to the provider on every `step()`. */
export function toolSpecs(): ToolSpec[] {
  return TOOLS.map((tool) => tool.spec);
}

/** Looks up a tool by the name the model called. */
export function findTool(name: string): Tool | undefined {
  return BY_NAME.get(name);
}
