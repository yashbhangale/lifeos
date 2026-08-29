import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { safeSource } from "@/lib/google/client";
import { grantedApis } from "@/lib/google/oauth";
import { calendarNames } from "@/lib/google/calendar";
import { taskLists } from "@/lib/google/tasks";
import { formatDateShort } from "@/lib/date";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { AIForm, GeneralForm, SourcesForm } from "@/components/settings/forms";
import { DisconnectButton } from "@/components/settings/disconnect-button";
import { ReconnectNotice } from "@/components/reconnect-notice";

export const metadata = { title: "Settings · Personal OS" };
export const dynamic = "force-dynamic";

/** One row of the connection list: what works, and what to do if it doesn't. */
function Connection({ name, on, note }: { name: string; on: boolean; note?: string }) {
  return (
    <li className="flex items-baseline justify-between gap-3">
      <span className="min-w-0">
        {name}
        {!on && note && <span className="block text-muted-foreground">{note}</span>}
      </span>
      <Badge tone={on ? "success" : "outline"} className="shrink-0">
        {on ? "on" : "off"}
      </Badge>
    </li>
  );
}

export default async function SettingsPage() {
  const user = await requireUser();
  const e = env();

  const [account, calendars, lists] = await Promise.all([
    db.account.findUnique({
      where: { userId: user.id },
      // Deliberately narrow: tokens must never reach a client component.
      select: { expiresAt: true, scope: true, updatedAt: true },
    }),
    safeSource("calendars", () => calendarNames(user.id)),
    safeSource("task lists", () => taskLists(user.id)),
  ]);

  const calendarOptions = calendars.ok
    ? Object.entries(calendars.data).map(([id, name]) => ({ id, name }))
    : [];

  // Read straight off the stored grant — no extra round-trips to Google just to
  // draw a status list.
  const granted = grantedApis(account?.scope);

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>

      <ReconnectNotice />

      {/* ── Account ── */}
      <Card>
        <CardHeader>
          <CardTitle>Account</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex items-center gap-3">
            {user.image && (
              // Plain <img>: one avatar from Google, not worth next/image config.
              <img
                src={user.image}
                alt=""
                width={40}
                height={40}
                className="size-10 rounded-full"
              />
            )}
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{user.name ?? user.email}</p>
              <p className="truncate text-xs text-muted-foreground">{user.email}</p>
            </div>
          </div>

          <div className="space-y-1 text-xs text-muted-foreground">
            {account ? (
              <>
                <p>
                  <Badge tone="success">Google connected</Badge>
                </p>
                <p>
                  Access token renews automatically · last refreshed{" "}
                  {formatDateShort(account.updatedAt, user.timezone)}
                </p>
              </>
            ) : (
              <p>
                <Badge tone="warning">Not connected</Badge>
              </p>
            )}
          </div>

          {account && (
            <ul className="space-y-1.5 border-t border-border pt-3 text-xs">
              <Connection name="Calendar" on />
              <Connection name="Tasks" on />
              <Connection
                name="Journal (Docs)"
                on={Boolean(user.settings.journalDocId)}
                note="No document yet — the Journal page can create one."
              />
              {/* One scope covers reading and writing notes, so there's no
                  read-only state to show here. */}
              <Connection
                name="Notes (Drive)"
                on={granted.drive}
                note="Not in this grant — reconnect Google."
              />
              <Connection
                name="Google Fit"
                on={granted.fit}
                note="Not in this grant. Enable the Fitness API, then sign out and in again."
              />
              <Connection
                name="Google Health"
                on={granted.healthApi}
                note="Not in this grant. Enable the Google Health API, then sign out and in again."
              />
            </ul>
          )}

          <DisconnectButton />
        </CardContent>
      </Card>

      {/* ── General ── */}
      <Card>
        <CardHeader>
          <CardTitle>General</CardTitle>
        </CardHeader>
        <CardContent>
          <GeneralForm
            timezone={user.timezone}
            theme={user.settings.theme}
            calendarIds={user.settings.calendarIds}
            taskListId={user.settings.taskListId}
            calendars={calendarOptions}
            lists={lists.ok ? lists.data : []}
          />
        </CardContent>
      </Card>

      {/* ── Data sources ──
          Collapsed on purpose. Signing in creates the journal document and health
          comes from the Fitness and Health APIs, so a normal install never opens
          this. It's here for an existing Doc, or a still-running Apps Script sheet. */}
      <Card>
        <CardHeader>
          <CardTitle>Advanced</CardTitle>
        </CardHeader>
        <CardContent>
          <details>
            <summary className="cursor-pointer list-none text-sm font-medium select-none">
              Point at a specific document or spreadsheet
            </summary>
            <div className="space-y-3 pt-3">
              <p className="text-xs text-muted-foreground">
                Nothing here needs filling in. Your journal document was created at
                sign-in, and health readings come from Google Fit and Google Health
                directly. Use these only to swap in a Doc you already write in, or to
                keep importing a spreadsheet fed by the legacy Apps Script collector.
              </p>
              <SourcesForm
                journalDocId={user.settings.journalDocId ?? ""}
                healthSheetId={user.settings.healthSheetId ?? ""}
                healthSheetRange={user.settings.healthSheetRange}
              />
            </div>
          </details>
        </CardContent>
      </Card>

      {/* ── AI ── */}
      <Card>
        <CardHeader>
          <CardTitle>AI provider</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-xs text-muted-foreground">
            The one thing you supply yourself. A Gemini key from{" "}
            <a
              href="https://aistudio.google.com/apikey"
              target="_blank"
              rel="noreferrer"
              className="underline underline-offset-4"
            >
              aistudio.google.com/apikey
            </a>{" "}
            is enough — leave it empty and the AI features simply stay hidden.
          </p>
          <AIForm
            provider={user.settings.aiProvider ?? ""}
            model={user.settings.aiModel ?? ""}
            baseUrl={user.settings.aiBaseUrl ?? ""}
            // Only whether a key exists crosses to the client — never the key.
            hasKey={Boolean(user.settings.aiApiKey)}
            envDefaults={{
              provider: e.AI_PROVIDER,
              model: e.AI_MODEL,
              hasKey: Boolean(e.AI_API_KEY),
            }}
          />
        </CardContent>
      </Card>

      <p className="text-xs text-muted-foreground">
        Personal OS · data lives in a local SQLite file. Google Calendar, Tasks, Docs,
        Drive and your Fit / Health history remain the source of truth for their own
        data.
      </p>
    </div>
  );
}
