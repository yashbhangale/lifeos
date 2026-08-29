import "server-only";
import { googleFetch } from "@/lib/google/client";

const BASE = "https://tasks.googleapis.com/tasks/v1";

export type TaskList = { id: string; title: string };

export type Task = {
  id: string;
  listId: string;
  listTitle: string;
  title: string;
  notes: string | null;
  /**
   * RFC3339, but Google Tasks stores a **date only** — the time component is
   * always `00:00:00.000Z` and must never be timezone-converted for display.
   * Use `taskDueLabel()` from `lib/date`.
   */
  due: string | null;
  completed: boolean;
  position: string;
  /** Parent task id for a subtask, else null. Hierarchy is read-only here. */
  parent: string | null;
};

type RawTask = {
  id: string;
  title?: string;
  notes?: string;
  due?: string;
  status?: string;
  deleted?: boolean;
  hidden?: boolean;
  position?: string;
  parent?: string;
};

export async function taskLists(userId: string): Promise<TaskList[]> {
  const res = await googleFetch<{ items?: { id: string; title?: string }[] }>(
    userId,
    `${BASE}/users/@me/lists?maxResults=50`,
  );
  return (res.items ?? []).map((l) => ({ id: l.id, title: l.title ?? "Tasks" }));
}

function normalise(raw: RawTask, list: TaskList, completed: boolean): Task {
  return {
    id: raw.id,
    listId: list.id,
    listTitle: list.title,
    title: raw.title?.trim() || "(untitled)",
    notes: raw.notes?.trim() || null,
    due: raw.due ?? null,
    completed,
    position: raw.position ?? "",
    parent: raw.parent ?? null,
  };
}

async function fetchList(
  userId: string,
  list: TaskList,
  { completed }: { completed: boolean },
): Promise<Task[]> {
  const params = new URLSearchParams({
    showCompleted: String(completed),
    // Ticking a task also marks it hidden, so completed tasks are unreachable
    // without showHidden — the two flags have to move together.
    showHidden: String(completed),
    showDeleted: "false",
    maxResults: "100",
  });

  const res = await googleFetch<{ items?: RawTask[] }>(
    userId,
    `${BASE}/lists/${encodeURIComponent(list.id)}/tasks?${params}`,
  );

  return (res.items ?? [])
    .filter((t) => !t.deleted && (t.status === "completed") === completed)
    .map((t) => normalise(t, list, completed));
}

/** Runs `read` against the chosen lists, tolerating one list failing. */
async function acrossLists(
  userId: string,
  listId: string | null,
  read: (list: TaskList) => Promise<Task[]>,
): Promise<Task[]> {
  const all = await taskLists(userId);
  const wanted = listId ? all.filter((l) => l.id === listId) : all;
  const perList = await Promise.all(wanted.map((list) => read(list).catch(() => [] as Task[])));
  return perList.flat();
}

/**
 * Incomplete tasks. `listId` null means every list.
 * Sorted: due-dated first (soonest first), then undated by list position.
 */
export async function incompleteTasks(userId: string, listId: string | null): Promise<Task[]> {
  const tasks = await acrossLists(userId, listId, (list) =>
    fetchList(userId, list, { completed: false }),
  );

  return tasks.sort((a, b) => {
    if (a.due && b.due) return a.due.localeCompare(b.due);
    if (a.due) return -1;
    if (b.due) return 1;
    return a.position.localeCompare(b.position);
  });
}

/** Recently completed tasks, so a mis-tick can be undone from the app. */
export async function completedTasks(
  userId: string,
  listId: string | null,
  limit = 25,
): Promise<Task[]> {
  const tasks = await acrossLists(userId, listId, (list) =>
    fetchList(userId, list, { completed: true }),
  );
  return tasks.sort((a, b) => b.position.localeCompare(a.position)).slice(0, limit);
}

export type NestedTask = { task: Task; children: Task[] };

/**
 * Groups subtasks under their parent for display, preserving the incoming order
 * of the top-level tasks. A subtask whose parent isn't in the list (because it's
 * already completed) is promoted to top level rather than being dropped.
 */
export function nestTasks(tasks: Task[]): NestedTask[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const children = new Map<string, Task[]>();

  for (const task of tasks) {
    if (!task.parent || !byId.has(task.parent)) continue;
    const siblings = children.get(task.parent) ?? [];
    siblings.push(task);
    children.set(task.parent, siblings);
  }

  return tasks
    .filter((t) => !t.parent || !byId.has(t.parent))
    .map((task) => ({
      task,
      children: (children.get(task.id) ?? []).sort((a, b) =>
        a.position.localeCompare(b.position),
      ),
    }));
}

/**
 * Google Tasks discards the time part of `due` and always reports back
 * `00:00:00.000Z`, so we send midnight UTC for the date the user picked and
 * never convert it. Converting would land the task a day early west of UTC.
 */
function dueValue(date: string): string | null {
  return date ? `${date}T00:00:00.000Z` : null;
}

export type TaskInput = {
  title: string;
  notes: string;
  /** `YYYY-MM-DD` from `<input type="date">`, or "" for no due date. */
  due: string;
};

export async function createTask(
  userId: string,
  listId: string,
  input: TaskInput,
): Promise<void> {
  await googleFetch(userId, `${BASE}/lists/${encodeURIComponent(listId)}/tasks`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      title: input.title,
      notes: input.notes || null,
      due: dueValue(input.due),
    }),
  });
}

export async function updateTask(
  userId: string,
  listId: string,
  taskId: string,
  input: TaskInput,
): Promise<void> {
  await googleFetch(
    userId,
    `${BASE}/lists/${encodeURIComponent(listId)}/tasks/${encodeURIComponent(taskId)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      // Explicit nulls are what clear a field; omitting the key leaves it alone.
      body: JSON.stringify({
        title: input.title,
        notes: input.notes || null,
        due: dueValue(input.due),
      }),
    },
  );
}

export async function deleteTask(
  userId: string,
  listId: string,
  taskId: string,
): Promise<void> {
  await googleFetch(
    userId,
    `${BASE}/lists/${encodeURIComponent(listId)}/tasks/${encodeURIComponent(taskId)}`,
    { method: "DELETE" },
  );
}

/** Marks a task complete in Google Tasks — Google stays the source of truth. */
export async function completeTask(
  userId: string,
  listId: string,
  taskId: string,
): Promise<void> {
  await googleFetch(
    userId,
    `${BASE}/lists/${encodeURIComponent(listId)}/tasks/${encodeURIComponent(taskId)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "completed" }),
    },
  );
}

/** Re-opens a task, for undoing an accidental tick. */
export async function uncompleteTask(
  userId: string,
  listId: string,
  taskId: string,
): Promise<void> {
  await googleFetch(
    userId,
    `${BASE}/lists/${encodeURIComponent(listId)}/tasks/${encodeURIComponent(taskId)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      // `completed` must be cleared alongside `status`, or Google keeps the date.
      // `hidden` too, otherwise the reopened task stays out of the default view.
      body: JSON.stringify({ status: "needsAction", completed: null, hidden: false }),
    },
  );
}
