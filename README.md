# Personal OS

A single-user dashboard that answers one question: **what is happening in my life
today?** Calendar, tasks, goals, journal, notes, health data and an AI assistant
that can actually see all of it.

Next.js (frontend *and* backend), SQLite, Google APIs. No separate backend
service, no Redis, no vector database, no queue.

```
Home      today's calendar, tasks, goals, health, journal, notes, AI insight
Calendar  Google Calendar: day view with date navigation, 7-day agenda, full CRUD
Tasks     Google Tasks: create, edit, complete, reopen, delete
Goals     local CRUD with progress tracking
Journal   one Google Doc: read, search, add entries, append to existing ones
Notes     Google Drive: one Doc per note — read, search, create, edit and delete
Health    Google Fit + Google Health, synced automatically, 30 days of stats
AI        chat grounded in all of the above
Settings  connection, AI provider, timezone, theme
```

Google stays the source of truth throughout — every edit writes straight through
to Calendar, Tasks, Docs or Drive. Nothing is mirrored locally.

**One key to paste in.** `AI_API_KEY`, and only if you want the AI features.
Everything else Google-side — the journal document, the notes folder, your task
lists, calendars, 30 days of health history — is set up on your first sign-in.

> **Upgrading an existing install?** Google never adds scopes to a refresh token
> that already exists, so health, editing and notes need a fresh grant. Sign out and
> back in once — or click **Reconnect Google** on the banner you'll see. Everything
> you already had keeps working until you do.

---

## 1. Prerequisites

- Node.js 22 or newer
- A Google account (a personal `@gmail.com` is fine)
- Optionally, an AI API key — Gemini, or anything OpenAI-compatible

## 2. Google Cloud setup

This is the fiddliest part. Twenty minutes, once.

### 2.1 Create a project

1. Go to [console.cloud.google.com](https://console.cloud.google.com).
2. Create a new project — call it `personal-os`.

### 2.2 Enable the APIs

**APIs & Services → Library**, then enable each of:

| API | Powers |
| --- | --- |
| Google Calendar API | Calendar |
| Google Tasks API | Tasks |
| Google Docs API | Journal — including creating the document for you |
| Google Drive API | Notes — one Doc per note, in a folder Drive keeps for you |
| Fitness API | Health |
| Google Health API | Health (a second source, merged with Fit) |

Enabling an API only *permits* this app to call it. It doesn't create any data,
move anything into your account, or change what Google collects.

Skipping one costs you exactly that one feature: the card says "this Google API
isn't enabled" and the rest of the dashboard carries on.

One thing worth knowing about the health pair:

- **Fitness API and Google Health API are two different products** and they
  overlap. Enable both. Whichever one your phone actually feeds, the app reads it,
  and where both report the same day it takes the higher number rather than adding
  them together.

**Not on the list: the Google Keep API.** Notes used to be backed by Keep and no
longer are. Keep's API is Workspace-only — Google offers just two ways in,
domain-wide delegation and admin-approved OAuth, and both need a Workspace domain
with an administrator. On a personal `@gmail.com` the `.../auth/keep` scope is
never rendered on the consent screen, so the whole sign-in fails with
`Error 400: invalid_scope`; enabling the API changes nothing. Notes are Google Docs
in a Drive folder instead, which also makes them editable from the Docs app on your
phone.

Google Sheets API is optional — enable it only if you're keeping the legacy Apps
Script health collector running (see [Health](#health)).

### 2.3 Configure the OAuth consent screen

**APIs & Services → OAuth consent screen**

- User type: **External**
- App name: `Personal OS`
- Support email + developer email: your own address
- Scopes: you can leave this blank; the app requests them at runtime.

Sign-in asks for calendar, tasks, docs, drive, fitness and health at once — one
consent screen and then you're done. Google is all-or-nothing about this: if your
project can't grant even one of the scopes in a request it rejects the *whole*
request with `Error 400: invalid_scope`. If that happens, the sign-in page has a
**Sign in with core permissions only** link underneath the main button. Use it to
get in, enable the missing API, then sign out and in again normally.

**The Drive scope is `drive.file`, deliberately.** It grants access to the files
this app creates and nothing else — it can't read the rest of your Drive, and
because it's a *non-sensitive* scope it needs no verification review. The trade-off
is the flip side of the same rule: a Doc you create by hand inside the notes folder
is invisible to the app. Editing one the app made works fine, including from the
Docs app on your phone.

### 2.4 Publish the app — do not skip this

While the consent screen is in **Testing**, Google expires your refresh token
after **7 days** for any scope beyond basic profile info. You'd have to reconnect
every week.

**OAuth consent screen → Publish app → Confirm.**

You do *not* need Google's verification review. The app stays "unverified", which
means:

- A one-time "Google hasn't verified this app" screen → *Advanced* → *Go to
  Personal OS (unsafe)*.
- A cap of 100 users, which is 99 more than you need.
- **Refresh tokens that don't expire.**

All the scopes this app uses are *sensitive* or *non-sensitive*, never
*restricted*, so an unverified production app is allowed to use them.

### 2.5 Create OAuth credentials

**APIs & Services → Credentials → Create credentials → OAuth client ID**

- Application type: **Web application**
- Authorised redirect URIs — add both:
  - `http://localhost:3000/api/auth/google/callback`
  - `https://your-domain.example/api/auth/google/callback` (once you deploy)

The path must match exactly. Copy the client ID and secret.

## 3. Run it locally

```bash
npm install
```

```bash
cp .env.example .env
```

Fill in `.env`:

| Variable | What it is |
| --- | --- |
| `DATABASE_URL` | `file:./dev.db` for local development |
| `GOOGLE_CLIENT_ID` | from step 2.5 |
| `GOOGLE_CLIENT_SECRET` | from step 2.5 |
| `GOOGLE_REDIRECT_URI` | must match a registered URI exactly |
| `SESSION_SECRET` | `openssl rand -base64 32` |
| `ALLOWED_EMAIL` | your Google address — locks sign-in to just you |
| `AI_API_KEY` | the one key you paste by hand — [aistudio.google.com/apikey](https://aistudio.google.com/apikey). Leave it blank and the AI features simply stay hidden. |
| `DEFAULT_TIMEZONE` | IANA name, e.g. `Asia/Kolkata` — every "today" depends on it |

Defaults that are already correct: `AI_PROVIDER=gemini` and
`AI_MODEL=gemini-3.5-flash`. Change them (and set `AI_BASE_URL`) only if you're
pointing the app at an OpenAI-compatible endpoint instead — see [AI](#ai).

There are three more variables in `.env.example` —
`GOOGLE_JOURNAL_DOCUMENT_ID`, `GOOGLE_HEALTH_SHEET_ID`,
`GOOGLE_HEALTH_SHEET_RANGE`. **Leave all three blank.** They're overrides for two
specific situations, both covered below.

Generate a session secret:

```bash
openssl rand -base64 32
```

Create the database:

```bash
npx prisma migrate deploy
```

Start it:

```bash
npm run dev
```

Open <http://localhost:3000>, sign in with Google, accept the unverified-app
warning.

## 4. Your data

Nothing here needs configuring. Signing in is the setup step: the callback creates
your journal document and your notes folder, picks up your task lists and calendars,
and kicks off the first health sync. This section explains what each one does and
where its data actually lives.

### Calendar and Tasks

Work immediately after sign-in — nothing to configure, no IDs to find. Calendar
defaults to your primary calendar and Tasks shows every list you have. **Settings →
General** narrows either one if you'd rather see less.

The Calendar card on Home has its own date switcher and inline add/edit/delete;
**Open** takes you to the full day view plus a 7-day agenda. Tasks supports
create, edit, due dates, notes, completing, reopening and deleting.

Two things are deliberately left to Google's own apps:

- **Creating task lists**, and **moving a task between lists** — the Tasks API has
  no move operation, so it would mean copy-then-delete and a duplicate left behind
  if the delete failed.
- **Moving an event between calendars** — same reasoning.

Editing one occurrence of a repeating event changes only that occurrence; the rest
of the series is untouched.

### Journal (Google Docs)

One document holds every entry, and signing in creates it for you — **Personal OS
— Journal**, in your Drive. If that ever fails (an API not enabled, a network
blip), the Journal page shows a **Create my journal document** button that does the
same thing in one click.

Already keep a journal in a Doc of your own? Paste its ID into **Settings → Data
sources → Journal document**, or set `GOOGLE_JOURNAL_DOCUMENT_ID`. That's the only
reason to touch either.

Each entry must start with a **Heading 1 or Heading 2** containing its date:

```
23 August 2026          ← Heading 1
Woke up late. Shipped the auth flow...

22 August 2026          ← Heading 1
Ran 5k...
```

The parser accepts `2026-08-23`, `23 August 2026`, `23/08/2026` and
`August 23, 2026`. It splits on whichever heading level you actually use, so
being consistent matters more than which level you pick.

Personal OS **only ever inserts** into the Doc — it adds a new entry, or appends
to one that already exists, and matches the heading level your document already
uses. It never rewrites or deletes anything, so it cannot flatten your formatting
or lose text. That also means there's no in-app editing or deleting of what's
already written: use the **Open in Google Docs** link for that. Appending is how
you add to today once it's started.

### Notes (Google Drive)

Every note is a **Google Doc** in a folder called **Personal OS — Notes**, created
in your Drive at sign-in. The **Notes** page lists them newest-first with search,
checked/unchecked counts and an **Open in Docs** link on each one. **New note**
writes a text note or a checklist straight to Drive. Home shows the four most
recent, and the AI sees a digest of the twelve most recent — so "what was I
supposed to pick up?" can answer from a checklist.

Because notes are ordinary Docs, they're editable in the **Google Docs app on your
phone**, and the edit comes back here. Press **Refresh** to skip the five-minute
cache.

Editing here is a **true in-place update**: the same file, the same id, the same
**Open in Docs** link. Deleting moves the note to **Drive's bin**, where it stays
recoverable for 30 days.

Two limitations worth knowing:

- **A note you create by hand won't appear.** The app holds the `drive.file` scope,
  which sees only files it created itself. Drop a Doc into the notes folder from
  Drive or the Docs app and the Notes page won't list it — though the app's own
  notes remain fully editable from those apps. The alternative was Google's
  *restricted* full-Drive scope, which means a verification review and an
  "unverified app" warning screen; reading your entire Drive to store a shopping
  list isn't a fair trade.
- **Search happens in this app, not at Google.** The page filters the notes it has
  already fetched (the most recent few hundred) across title, body and checklist
  items. It is not a full-text search of your Drive.

Editing a checklist uses one textarea rather than per-item checkboxes — `[x]` ticks
a line, indenting nests it one level. Notes are stored as plain text, so that format
round-trips through Docs unchanged.

### Health

No spreadsheet, no phone automation, no typing. Sign in and the app pulls **30 days
of history** straight from Google, then keeps it current in the background.

It reads from two APIs at once and merges them:

- **Fitness API** (`fitness.googleapis.com`) — what the Google Fit app and most
  Android phones write to.
- **Google Health API** (`health.googleapis.com/v4`) — the newer surface, which is
  where Fitbit and Pixel Watch data lands.

Seven metrics: steps, distance, active minutes, calories, heart rate, sleep and
weight. Whichever API has each one, you get it; if only one of them has anything,
that's fine too. Days where both report the same metric take the **higher** value
rather than the sum, because they're two views of the same walk, not two walks.

The **Health** page then gives you, per metric:

- a 30-day bar chart with a date axis, where a day with no reading draws as a thin
  muted line rather than a zero — a missing day and a lazy day are different facts
- 30-day total (where a total means anything), daily average, best and worst day
- a 7-day-vs-previous-7-day trend
- a week-by-week breakdown
- which source each number came from

Averages are computed over the days that **have** data, and the card tells you how
many that was. Nothing is zero-filled behind your back.

**Timing.** The first sync runs during your first page load after sign-in and then
at most once every three hours; **Sync now** on the Health page forces it. Google's
own APIs are the constraint on how far back you can go: most metrics allow 90 days,
but heart rate, active minutes and calories are capped at 14 days on the Health
API, so those charts may be shorter than 30 days at first and fill in as time
passes.

**If the page is empty**, in order of likelihood:

1. The Fitness API and Google Health API aren't enabled in Cloud Console (step 2.2).
2. Your grant predates them. Google never adds scopes to an existing refresh token
   — sign out and back in once.
3. Your phone genuinely isn't syncing to Google. Open the Google Fit app; if it's
   empty there, there is nothing for any API to return. Health Connect on its own
   is **on-device only** — it has no cloud side, so data that never leaves Health
   Connect can't be read by any server, this one included.

**Typing a reading in** is still there, folded away under *Log a reading* on the
Health page, for a weigh-in your scale doesn't report. Hand-typed values are stored
under their own source, so no sync can ever overwrite them.

**The Apps Script → Sheet collector** in
[scripts/apps-script/](scripts/apps-script/README.md) still works and is still
imported if you set `GOOGLE_HEALTH_SHEET_ID`. It's legacy — the APIs above made it
unnecessary. Set up a fresh install without it.

### AI

The one thing you configure by hand. Put a Gemini key in `AI_API_KEY` — free from
[aistudio.google.com/apikey](https://aistudio.google.com/apikey) — or fill in
**Settings → AI provider**. Settings overrides the environment, which is handy for
trying a different model without a restart. With no key, the AI page and the daily
insight quietly disappear and everything else works.

Gemini is the default and needs nothing but the key. The other rows are there if you
already have an endpoint you'd rather use:

| Provider | `AI_PROVIDER` | `AI_BASE_URL` |
| --- | --- | --- |
| Google Gemini | `gemini` | — |
| OpenRouter | `openai-compatible` | `https://openrouter.ai/api/v1` |
| AgentRouter | `openai-compatible` | your endpoint |
| Ollama (local) | `openai-compatible` | `http://localhost:11434/v1` |

Keys are stored server-side and never sent to the browser. The AI sees a
plain-text rendering of today's calendar, tasks, goals, health metrics, recent
journal entries and your latest notes — no embeddings, no retrieval, no vector
store. At personal scale the whole picture fits in the prompt.

## 5. Install as an app on Android

Open the deployed site in Chrome → menu → **Add to Home screen**. It launches
standalone, without browser chrome.

Requires HTTPS, so this only works on a real deployment, not `localhost` over the
network. Offline support is deliberately minimal: a dashboard of stale live data
is worse than an honest "you're offline" page, so only build assets and that page
are cached.

Optional icon polish: see [public/icons/README.md](public/icons/README.md).

## 6. Deploy

SQLite needs a **persistent filesystem**. That rules out Vercel, Netlify and
anything else with an ephemeral or read-only disk. Use a VPS, Fly.io, Railway, or
any Docker host with a volume.

Whatever you pick, remember to:

1. Add `https://your-domain/api/auth/google/callback` to the authorised redirect
   URIs in Google Cloud Console.
2. Set `GOOGLE_REDIRECT_URI` to that same URL.

### Docker / VPS

```bash
docker compose up -d --build
```

The compose file mounts a named volume at `/data` and points `DATABASE_URL` at
it. Migrations run automatically on boot.

### Fly.io

```bash
fly launch --no-deploy --copy-config
```

```bash
fly volumes create personal_os_data --size 1
```

```bash
fly secrets set GOOGLE_CLIENT_ID=... GOOGLE_CLIENT_SECRET=... SESSION_SECRET=... GOOGLE_REDIRECT_URI=https://your-app.fly.dev/api/auth/google/callback ALLOWED_EMAIL=you@gmail.com
```

```bash
fly deploy
```

Keep it to **one machine**. SQLite allows a single writer, and `fly.toml` is set
up accordingly.

### Backups

Copy the file. That's the entire backup story:

```bash
sqlite3 /data/personal-os.db ".backup /data/backup-$(date +%F).db"
```

Only goals, health history, AI chats and settings live there — calendar, tasks
and the journal are already safe in your Google account.

## 7. How it's built

```
src/
  app/
    (app)/            authenticated pages: home, calendar, tasks, goals, journal, notes, health, ai, settings
    api/
      auth/google/    OAuth start + callback (the callback provisions your Google resources)
      auth/signout/
      ai/chat/        streaming chat (a route handler, since Server Actions can't stream)
    signin/           unauthenticated
    offline/          service-worker fallback
    manifest.ts       PWA manifest
  actions/            Server Actions: calendar, tasks, journal, goals, health, notes, settings, ai
  components/
    ui/               hand-written primitives (no Radix)
  lib/
    date.ts           every timezone calculation in the app
    env.ts            Zod-validated environment
    cache.ts          TTL cache in SQLite (instead of Redis)
    session.ts        signed JWT cookie
    provision.ts      first-sign-in setup: creates the journal doc and the notes folder
    health.ts         30-day windows, averages, trends, week blocks
    google/           oauth, client, calendar, tasks, docs, drive notes, sheets, fit
    ai/               provider abstraction, context builder, daily insight
prisma/
  schema.prisma       8 models
  migrations/
```

A few decisions worth knowing about:

- **Google is the source of truth** for calendar, tasks, journal and notes. Writes go
  straight through to Google and then drop the local cache; nothing is mirrored.
  SQLite holds only what Google can't: goals, health history, settings, AI chats,
  OAuth tokens and the cache.
- **A note is a Google Doc, uploaded as plain text.** Create and update are each a
  single `multipart/related` request to Drive: JSON metadata in one part, the note
  body in the other, with `mimeType: application/vnd.google-apps.document` so Google
  converts it. That makes an edit a genuine in-place update — same file, same id —
  and the body reads back through `files/{id}/export?mimeType=text/plain`. Uploading
  as `text/markdown` would be tidier-looking and wrong: its converter turns `[x]`
  lines into real Doc checkboxes, which a plain-text export can't round-trip. A
  note's kind (text or checklist) lives in Drive `appProperties`, private to this
  OAuth client, so a paragraph that happens to start with `[ ]` is never misread.
- **Setup happens in the OAuth callback**, not in `.env`. Creating a Doc needs only
  the `documents` scope — no Drive access — so the journal document is created at
  sign-in and the id is stored against your user row. Anything that fails there is
  retryable from the page that needs it.
- **Health sync is gated by a cache row used as a timer.** Rendering the Health page
  or the dashboard triggers a sync at most once every three hours, and it can't
  throw: a dead grant or a Google outage must not turn a page into an error page.
  Per-metric failures are isolated with `Promise.allSettled`, since a metric your
  account has no source for 400s, and losing the other six over it would be absurd.
- **Health readings are keyed by local noon** (`userId + metric + recordedAt +
  source`), which makes every sync idempotent: re-reading the same day corrects it
  instead of duplicating it, and each source keeps its own row so a sync can never
  overwrite a number you typed.
- **Journal writes are insert-only.** Adding an entry or appending to one is a
  `batchUpdate` with `insertText` and an explicit paragraph style — never
  `deleteContentRange`. A write can't reach text you already had, and each write
  re-reads the document to recompute indices rather than trusting one that came
  from a rendered page.
- **Every timezone calculation goes through `lib/date.ts`.** "Today" is the
  app's central concept and the server clock is UTC, so scattering `new Date()`
  around would quietly break the entire dashboard. Calendar writes send a naive
  local time plus an explicit IANA `timeZone`, so no offset arithmetic lives
  outside that file.
- **Plain `fetch` against the Google REST endpoints** rather than the `googleapis`
  package, which is ~100 MB for what amounts to a dozen URLs.
- **The dashboard never blocks on AI.** The insight is read from cache during
  render and only generated when you press the button.
- **One broken integration degrades one card.** Every source is wrapped so a
  Docs outage doesn't blank your calendar, and a Drive 403 is rendered as a message
  rather than thrown as an error.

Useful commands:

```bash
npm run typecheck
```

```bash
npm run db:studio
```

## 8. Troubleshooting

**`Error 400: invalid_scope`** — one of the scopes in that request isn't grantable
by your Cloud project, and Google rejects the whole request rather than the one
scope. The message names it: *"Some requested scopes cannot be shown: […]"*.

- **At sign-in** — almost always the Fitness or Google Health API isn't enabled
  (step 2.2). Use **Sign in with core permissions only** on the sign-in page to get
  in, fix it, then sign out and in again.
- **On `.../auth/keep`** — you're running an older build. Keep is no longer used,
  because its API can't be granted to a personal Google account at all; see step
  2.2. Notes live in Drive now.

**"Google refresh token is no longer valid" every week** — the consent screen is
still in Testing mode. See step 2.4.

**`redirect_uri_mismatch`** — `GOOGLE_REDIRECT_URI` and the URI registered in
Cloud Console must match character for character, including the path and the
absence of a trailing slash.

**"New Google permissions needed"** — click **Reconnect Google**, or sign out and
back in. Google won't add scopes to an existing refresh token, so a grant issued
before health, notes or write support shipped keeps working for what it covers and
fails on everything newer.

**"This Google API isn't enabled"** — step 2.2, you missed one.

**Health page is empty** — see [Health](#health); the three causes in order are a
disabled API, a grant older than the health scopes, and a phone that isn't actually
syncing to Google.

**Notes says it needs permission for Google Drive** — your grant predates the Drive
scope. Click **Reconnect Google**; nothing else is affected in the meantime.

**Notes says your folder hasn't been created yet** — the page has a **Create my
notes folder** button. If it errors, the Google Drive API isn't enabled (step 2.2).

**A note you made in the Docs app isn't showing** — expected, not a bug. The
`drive.file` scope only sees files this app created; see
[Notes](#notes-google-drive).

**No journal document** — the Journal page has a **Create my journal document**
button. If it errors, the Google Docs API isn't enabled.

**A card says "not found"** — check the Doc or Sheet ID in Settings, and that the
signed-in Google account can actually open it.

**Recurring calendar events missing** — shouldn't happen; the app requests
`singleEvents=true`. If a single event is missing, check it's on one of the
calendars selected in Settings.

**Times are off by hours** — set `DEFAULT_TIMEZONE`, or fix it in **Settings →
General**.

**Data looks stale** — press the refresh icon in the top right. Responses are
cached for 2–15 minutes depending on the source; health syncs on its own three-hour
schedule, and **Sync now** on the Health page overrides it.
