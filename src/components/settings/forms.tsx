"use client";

import { useActionState } from "react";
import { saveGeneral, saveSources, saveAI, clearAIKey, type ActionResult } from "@/actions/settings";
import { Button } from "@/components/ui/button";
import { FieldRow, Input, Label, Select } from "@/components/ui/input";

/** Shared submit row: button plus the action's error/confirmation line. */
function SubmitRow({ state, pending }: { state: ActionResult; pending: boolean }) {
  return (
    <div className="flex items-center gap-3 pt-1">
      <Button type="submit" disabled={pending}>
        {pending ? "Saving…" : "Save"}
      </Button>
      {state.error && <p className="text-sm text-destructive">{state.error}</p>}
      {state.ok && state.message && (
        <p className="text-sm text-success">{state.message}</p>
      )}
    </div>
  );
}

const COMMON_TIMEZONES = [
  "Asia/Kolkata",
  "UTC",
  "Europe/London",
  "Europe/Berlin",
  "America/New_York",
  "America/Los_Angeles",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Australia/Sydney",
];

export function GeneralForm({
  timezone,
  theme,
  calendarIds,
  taskListId,
  calendars,
  lists,
}: {
  timezone: string;
  theme: string;
  calendarIds: string;
  taskListId: string | null;
  calendars: { id: string; name: string }[];
  lists: { id: string; title: string }[];
}) {
  const [state, formAction, pending] = useActionState<ActionResult, FormData>(saveGeneral, {});

  // Keep the stored value selectable even if it isn't in the shortlist.
  const zones = COMMON_TIMEZONES.includes(timezone)
    ? COMMON_TIMEZONES
    : [timezone, ...COMMON_TIMEZONES];

  return (
    <form action={formAction} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <FieldRow>
          <Label htmlFor="timezone">Timezone</Label>
          <Select id="timezone" name="timezone" defaultValue={timezone}>
            {zones.map((z) => (
              <option key={z} value={z}>
                {z}
              </option>
            ))}
          </Select>
        </FieldRow>

        <FieldRow>
          <Label htmlFor="theme">Theme</Label>
          <Select id="theme" name="theme" defaultValue={theme}>
            <option value="system">System</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </Select>
        </FieldRow>
      </div>

      <FieldRow>
        <Label htmlFor="calendarIds">Calendars</Label>
        {calendars.length > 0 ? (
          <Select id="calendarIds" name="calendarIds" defaultValue={calendarIds}>
            {calendars.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        ) : (
          <>
            {/* Fallback when the calendar list couldn't be fetched. Only here does
                the comma-separated form make sense — a select picks one. */}
            <Input
              id="calendarIds"
              name="calendarIds"
              defaultValue={calendarIds}
              placeholder="primary"
            />
            <p className="text-xs text-muted-foreground">
              Comma-separate several IDs to merge calendars.
            </p>
          </>
        )}
      </FieldRow>

      <FieldRow>
        <Label htmlFor="taskListId">Task list</Label>
        <Select id="taskListId" name="taskListId" defaultValue={taskListId ?? ""}>
          <option value="">All lists</option>
          {lists.map((l) => (
            <option key={l.id} value={l.id}>
              {l.title}
            </option>
          ))}
        </Select>
      </FieldRow>

      <SubmitRow state={state} pending={pending} />
    </form>
  );
}

export function SourcesForm({
  journalDocId,
  healthSheetId,
  healthSheetRange,
}: {
  journalDocId: string;
  healthSheetId: string;
  healthSheetRange: string;
}) {
  const [state, formAction, pending] = useActionState<ActionResult, FormData>(saveSources, {});

  return (
    <form action={formAction} className="space-y-3">
      <FieldRow>
        <Label htmlFor="journalDocId">Journal document</Label>
        <Input
          id="journalDocId"
          name="journalDocId"
          defaultValue={journalDocId}
          placeholder="Doc ID or paste the full URL"
        />
        <p className="text-xs text-muted-foreground">
          Already filled in by sign-in. Replace it to use a document you already write
          in — each entry should start with a Heading 1 or 2 containing its date.
        </p>
      </FieldRow>

      <FieldRow>
        <Label htmlFor="healthSheetId">Health spreadsheet (legacy)</Label>
        <Input
          id="healthSheetId"
          name="healthSheetId"
          defaultValue={healthSheetId}
          placeholder="Leave blank — Fit and Health sync on their own"
        />
        <p className="text-xs text-muted-foreground">
          Only for the Apps Script collector. Setting it adds an “Import from Sheet”
          button to the Health page.
        </p>
      </FieldRow>

      <FieldRow>
        <Label htmlFor="healthSheetRange">Sheet range</Label>
        <Input
          id="healthSheetRange"
          name="healthSheetRange"
          defaultValue={healthSheetRange}
          placeholder="Sheet1!A:E"
          className="font-mono text-xs"
        />
        <p className="text-xs text-muted-foreground">
          Works with either <code>timestamp | metric | value | unit</code> rows or a wide
          layout with one column per metric.
        </p>
      </FieldRow>

      <SubmitRow state={state} pending={pending} />
    </form>
  );
}

export function AIForm({
  provider,
  model,
  baseUrl,
  hasKey,
  envDefaults,
}: {
  provider: string;
  model: string;
  baseUrl: string;
  hasKey: boolean;
  envDefaults: { provider: string; model: string; hasKey: boolean };
}) {
  const [state, formAction, pending] = useActionState<ActionResult, FormData>(saveAI, {});
  const [clearState, clearAction, clearing] = useActionState<ActionResult, FormData>(
    async () => clearAIKey(),
    {},
  );

  return (
    <div className="space-y-3">
      <form action={formAction} className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <FieldRow>
            <Label htmlFor="aiProvider">Provider</Label>
            <Select id="aiProvider" name="aiProvider" defaultValue={provider}>
              <option value="">Use environment ({envDefaults.provider})</option>
              <option value="gemini">Google Gemini</option>
              <option value="openai-compatible">OpenAI-compatible</option>
            </Select>
          </FieldRow>

          <FieldRow>
            <Label htmlFor="aiModel">Model</Label>
            <Input
              id="aiModel"
              name="aiModel"
              defaultValue={model}
              placeholder={envDefaults.model}
            />
          </FieldRow>
        </div>

        <FieldRow>
          <Label htmlFor="aiBaseUrl">Base URL</Label>
          <Input
            id="aiBaseUrl"
            name="aiBaseUrl"
            defaultValue={baseUrl}
            placeholder="https://agentrouter.org/v1"
            className="font-mono text-xs"
          />
          <p className="text-xs text-muted-foreground">
            Only needed for OpenAI-compatible endpoints (AgentRouter, OpenRouter, a local
            server…).
          </p>
        </FieldRow>

        <FieldRow>
          <Label htmlFor="aiApiKey">API key</Label>
          <Input
            id="aiApiKey"
            name="aiApiKey"
            type="password"
            autoComplete="off"
            placeholder={
              hasKey
                ? "•••••••• stored — leave blank to keep"
                : envDefaults.hasKey
                  ? "Using the key from the environment"
                  : "Paste a key"
            }
            className="font-mono text-xs"
          />
          <p className="text-xs text-muted-foreground">
            Stored server-side and never sent to the browser.
          </p>
        </FieldRow>

        <SubmitRow state={state} pending={pending} />
      </form>

      {hasKey && (
        <form action={clearAction}>
          <Button type="submit" size="sm" variant="ghost" disabled={clearing} className="-ml-3">
            {clearing ? "Removing…" : "Remove stored key"}
          </Button>
          {clearState.message && (
            <span className="ml-2 text-sm text-muted-foreground">{clearState.message}</span>
          )}
        </form>
      )}
    </div>
  );
}
