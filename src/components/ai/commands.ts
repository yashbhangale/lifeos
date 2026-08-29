import {
  Activity,
  BookOpen,
  Calendar,
  ListTodo,
  StickyNote,
  Target,
  type LucideIcon,
} from "lucide-react";

/**
 * The slash-command catalog — one entry per capability the agent has.
 *
 * A command inserts a *prompt template*, it doesn't call a tool directly. That
 * keeps one execution path (the model still chooses the tool), so "tomorrow
 * 1–2pm" is still parsed by the model and deletes still route through its
 * confirm-first rule. The commands exist for discoverability and typing speed.
 */

export type Area = "calendar" | "tasks" | "notes" | "journal" | "goals" | "health";

export const AREA: Record<Area, { label: string; icon: LucideIcon; text: string; dot: string }> = {
  calendar: { label: "Calendar", icon: Calendar, text: "text-area-calendar", dot: "bg-area-calendar" },
  tasks: { label: "Tasks", icon: ListTodo, text: "text-area-tasks", dot: "bg-area-tasks" },
  notes: { label: "Notes", icon: StickyNote, text: "text-area-notes", dot: "bg-area-notes" },
  journal: { label: "Journal", icon: BookOpen, text: "text-area-journal", dot: "bg-area-journal" },
  goals: { label: "Goals", icon: Target, text: "text-area-goals", dot: "bg-area-goals" },
  health: { label: "Health", icon: Activity, text: "text-area-health", dot: "bg-area-health" },
};

export type Command = {
  /** What you type after the slash. */
  name: string;
  area: Area;
  label: string;
  /** Shown greyed beside the label — says what to type next. */
  hint: string;
  /** Text dropped into the composer when picked. */
  template: string;
  /**
   * True when `template` is already a complete request, so picking the command
   * sends it immediately. Only ever set on read-only lookups — a command that
   * writes or deletes always waits for you to finish the sentence and hit Enter.
   */
  ready?: boolean;
  /** Extra search terms, so "/meeting" finds "event". */
  keywords?: string[];
};

export const COMMANDS: Command[] = [
  // ── Calendar ──
  {
    name: "event",
    area: "calendar",
    label: "Add an event",
    hint: "title, day and time",
    template: "Add an event: ",
    keywords: ["meeting", "create", "schedule", "appointment", "new"],
  },
  {
    name: "agenda",
    area: "calendar",
    label: "This week's calendar",
    hint: "send now",
    template: "What's on my calendar this week?",
    ready: true,
    keywords: ["week", "list", "upcoming", "schedule"],
  },
  {
    name: "today",
    area: "calendar",
    label: "Today's calendar",
    hint: "send now",
    template: "What's on my calendar today?",
    ready: true,
    keywords: ["now", "day"],
  },
  {
    name: "reschedule",
    area: "calendar",
    label: "Move an event",
    hint: "which event, and when to",
    template: "Reschedule ",
    keywords: ["move", "change", "update", "edit"],
  },
  {
    name: "cancel-event",
    area: "calendar",
    label: "Cancel an event",
    hint: "asks you to confirm",
    template: "Cancel ",
    keywords: ["delete", "remove", "drop"],
  },

  // ── Tasks ──
  {
    name: "task",
    area: "tasks",
    label: "Add a task",
    hint: "what needs doing",
    template: "Add a task: ",
    keywords: ["todo", "create", "new", "remind"],
  },
  {
    name: "tasks",
    area: "tasks",
    label: "List open tasks",
    hint: "send now",
    template: "What tasks do I have open?",
    ready: true,
    keywords: ["todo", "outstanding", "list"],
  },
  {
    name: "done",
    area: "tasks",
    label: "Complete a task",
    hint: "which task",
    template: "Mark this task done: ",
    keywords: ["complete", "finish", "check"],
  },
  {
    name: "reopen",
    area: "tasks",
    label: "Re-open a task",
    hint: "which task",
    template: "Re-open the task ",
    keywords: ["undo", "uncheck", "restore"],
  },
  {
    name: "delete-task",
    area: "tasks",
    label: "Delete a task",
    hint: "asks you to confirm",
    template: "Delete the task ",
    keywords: ["remove"],
  },

  // ── Notes ──
  {
    name: "note",
    area: "notes",
    label: "Make a note",
    hint: "title and contents",
    template: "Make a note: ",
    keywords: ["create", "new", "jot", "write", "list"],
  },
  {
    name: "notes",
    area: "notes",
    label: "List my notes",
    hint: "send now",
    template: "List my notes.",
    ready: true,
    keywords: ["all"],
  },
  {
    name: "find-note",
    area: "notes",
    label: "Search notes",
    hint: "what to look for",
    template: "Find notes about ",
    keywords: ["search", "lookup", "where"],
  },
  {
    name: "edit-note",
    area: "notes",
    label: "Update a note",
    hint: "which note, and the change",
    template: "Update the note ",
    keywords: ["change", "append", "rename"],
  },
  {
    name: "delete-note",
    area: "notes",
    label: "Delete a note",
    hint: "to trash — asks first",
    template: "Delete the note ",
    keywords: ["remove", "trash"],
  },

  // ── Journal ──
  {
    name: "journal",
    area: "journal",
    label: "Write today's journal",
    hint: "how the day went",
    template: "Write today's journal: ",
    keywords: ["diary", "entry", "today", "reflect"],
  },
  {
    name: "journal-add",
    area: "journal",
    label: "Add to today's entry",
    hint: "what to append",
    template: "Add to today's journal: ",
    keywords: ["append", "more", "continue"],
  },

  // ── Goals ──
  {
    name: "goal",
    area: "goals",
    label: "Add a goal",
    hint: "what you're aiming at",
    template: "Add a goal: ",
    keywords: ["create", "new", "objective", "target"],
  },
  {
    name: "goals",
    area: "goals",
    label: "How are my goals going?",
    hint: "send now",
    template: "How are my goals going?",
    ready: true,
    keywords: ["list", "progress", "review"],
  },
  {
    name: "progress",
    area: "goals",
    label: "Update goal progress",
    hint: "which goal, and the percent",
    template: "Set progress on ",
    keywords: ["percent", "advance", "update"],
  },
  {
    name: "edit-goal",
    area: "goals",
    label: "Change a goal",
    hint: "which goal, and the change",
    template: "Update the goal ",
    keywords: ["rename", "retarget", "change"],
  },
  {
    name: "goal-done",
    area: "goals",
    label: "Complete a goal",
    hint: "which goal",
    template: "Complete the goal ",
    keywords: ["finish", "achieved"],
  },
  {
    name: "delete-goal",
    area: "goals",
    label: "Delete a goal",
    hint: "asks you to confirm",
    template: "Delete the goal ",
    keywords: ["remove", "drop"],
  },

  // ── Health ──
  {
    name: "log",
    area: "health",
    label: "Log a health reading",
    hint: "metric and value",
    template: "Log ",
    keywords: ["health", "weight", "steps", "sleep", "record", "track"],
  },
];

/** Normalises for matching, so "find-note" and "findnote" both hit. */
function flatten(value: string): string {
  return value.toLowerCase().replace(/[\s-]/g, "");
}

/**
 * Filters the catalog for a query (the text after the slash), ranked so exact
 * and prefix matches on the command name beat keyword and label hits.
 */
export function matchCommands(query: string): Command[] {
  const q = flatten(query);
  if (!q) return COMMANDS;

  const ranked: { cmd: Command; score: number }[] = [];

  for (const cmd of COMMANDS) {
    const name = flatten(cmd.name);
    let score: number | null = null;

    if (name === q) score = 0;
    else if (name.startsWith(q)) score = 1;
    else if ((cmd.keywords ?? []).some((k) => flatten(k).startsWith(q))) score = 2;
    else if (flatten(cmd.label).includes(q)) score = 3;
    else if (name.includes(q)) score = 4;

    if (score !== null) ranked.push({ cmd, score });
  }

  // Stable within a score band, so the catalog's own grouping survives.
  return ranked.sort((a, b) => a.score - b.score).map((r) => r.cmd);
}

/** The starter prompts on the empty state — one obvious win per area. */
export const STARTERS: Command[] = ["event", "task", "note", "journal", "goals", "log"]
  .map((name) => COMMANDS.find((c) => c.name === name))
  .filter((c): c is Command => Boolean(c));
