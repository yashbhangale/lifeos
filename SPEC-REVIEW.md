# Personal OS — Spec Review & Proposed Architecture

Reviewed against live package/API data on 2026-08-23. Nothing has been built yet.

---

## 1. Technically incorrect / risky things in the spec

### A. SQLite + Vercel don't work together (biggest one)

The spec asks for SQLite *and* "easy deployment". Vercel's filesystem is ephemeral and
read-only at runtime — a `file:./dev.db` database is wiped on every deploy and not shared
between serverless invocations. This is not a tuning problem; it cannot work.

Options, in order of how well they fit this spec:

1. **Deploy as a long-running Node process with a persistent disk** — Fly.io (volume),
   Railway, a €4 VPS, or Docker on a home machine/Raspberry Pi. SQLite works perfectly.
   This is what I recommend: single user, tiny load, and you keep your data on your disk.
2. **Turso / libSQL** — still SQLite semantics, works on Vercel. Adds one hosted service.
3. **Postgres** — the spec explicitly rules this out, and it's not needed.

Nothing about the app code changes between these; it's purely a deploy decision. But it
should be decided *now*, because "runs locally, deploy later" quietly means "deploy to
something that isn't Vercel later".

### B. Your OAuth refresh token will die every 7 days in "Testing" mode

Verified against Google's OAuth docs today: an **External** OAuth consent screen with
publishing status **Testing** issues refresh tokens that **expire after 7 days** as soon as
you request anything beyond `openid`/`email`/`profile`. We're requesting Calendar, Tasks,
Docs and Sheets, so this will bite — you'd be re-signing in weekly forever.

Fixes:

- **If you have a Google Workspace account:** set User Type = **Internal**. No verification,
  no 7-day expiry. Cleanest path by far.
- **If it's a personal @gmail.com account:** set publishing status to **In production**.
  The app stays unverified, so you'll see an "Google hasn't verified this app" screen and
  have to click *Advanced → Go to (app) (unsafe)* once. That's fine for a personal app
  (unverified production supports up to 100 users) and refresh tokens then persist.
  Full verification is only needed if you ever share it.

All four scopes we need are **sensitive** (not *restricted*), so this route is available
without a security assessment.

### C. Prisma 7 has real breaking changes; I recommend pinning Prisma 6

Latest Prisma is **7.9.1**. v7 requires: the new `prisma-client` generator with a mandatory
`output` path, `"type": "module"` in package.json, a `prisma.config.ts`, manual `dotenv`
loading, and — for SQLite — the **`@prisma/adapter-better-sqlite3` driver adapter**, which
pulls in `better-sqlite3`, a native module that has to compile on your machine.

For an MVP that prioritises "fast development" and "minimal dependencies", I recommend
**`prisma@6.19.2`** (the current `prev` tag, still supported): `DATABASE_URL` just works,
no adapter, no ESM migration, no native compile step, and every example online matches.
Upgrading to 7 later is a contained, mechanical change.

Flagging the tradeoff honestly: v6's `prisma-client-js` generator is on Prisma's deprecation
path. If you'd rather start on 7 and absorb the setup cost, say so and I'll write those
config files instead.

### D. `next-auth` v5 is still beta — and for one user it's more code, not less

`next-auth@latest` is **4.24.15** (v4, effectively frozen); v5 is still
**5.0.0-beta.32**. Auth.js v5 works, but for this app it would mean: a beta dependency,
`@auth/prisma-adapter`, its required 4-table schema, *and* you still hand-write the Google
token-refresh logic yourself.

For a **single-user** app I recommend **hand-rolling the Google OAuth flow** — roughly 150
lines total:

- `GET /api/auth/google` → build the consent URL (`access_type=offline`, `prompt=consent`)
- `GET /api/auth/google/callback` → exchange code, upsert `User` + `Account`, set a signed
  HTTP-only session cookie (`jose`, one small dep)
- `lib/google/token.ts` → one `getAccessToken()` that refreshes when `expiresAt` is near
- `middleware.ts` → redirect unauthenticated requests to `/signin`

You need that refresh helper regardless. This gives full control over offline access and
incremental scopes, 2 tables instead of 4, no beta dependency, and it's completely
debuggable. Auth.js v5 remains a reasonable alternative if you'd prefer a standard library.

### E. Don't install `googleapis` — it's ~100 MB for 7 endpoints

`googleapis@176.0.0` bundles every Google API ever shipped. We need exactly seven calls:

| Purpose | Endpoint |
|---|---|
| Calendar events | `GET /calendar/v3/calendars/primary/events` |
| Calendar list (names) | `GET /calendar/v3/users/me/calendarList` |
| Task lists | `GET /tasks/v1/users/@me/lists` |
| Tasks | `GET /tasks/v1/lists/{id}/tasks` |
| Complete a task | `PATCH /tasks/v1/lists/{id}/tasks/{id}` |
| Journal doc | `GET /docs/v1/documents/{id}` |
| Health sheet | `GET /sheets/v4/spreadsheets/{id}/values/{range}` |

Plain `fetch` + one auth header helper. Zero Google SDK dependencies, and the code is
easier to read than the SDK wrappers.

### F. Google API gotchas the spec doesn't account for

1. **Recurring calendar events** — without `singleEvents=true&orderBy=startTime`, the API
   returns recurrence *rules*, not today's instances. Your daily standup would silently
   vanish from the dashboard. Also needs `timeMin`/`timeMax` as RFC3339 **with your
   timezone offset**.
2. **Google Tasks due dates are date-only.** The API accepts RFC3339 but discards the time
   component — `due` always comes back as `00:00:00Z`. So render "Due Aug 24", never a
   due *time*, and never `toLocaleString()` it in a timezone behind UTC or it'll show the
   previous day.
3. **Google Docs returns deeply nested JSON**, not text — `body.content[] → paragraph →
   elements[] → textRun.content`. Needs a ~30-line walker, and headings come from
   `paragraphStyle.namedStyleType === "HEADING_1"`. It also returns the *entire* document
   every time, so a multi-year journal is a large payload → must be cached and parsed
   server-side only.
4. **Timezone is the #1 correctness risk in this app.** "Today's events", "today's tasks",
   "today's steps" and "did I journal today" are all timezone-sensitive queries. Server UTC
   ≠ your local day. Every day-boundary calculation goes through one
   `lib/date.ts` helper using the user's stored timezone — not `new Date()` scattered
   around.

### G. Server Components hitting Google on every render will feel slow

A dashboard that makes 4 sequential Google API calls per load is a 2–4 s page. The spec's
"refresh when opening relevant pages" needs a **TTL cache** or the dashboard will be
sluggish and you'll hit rate limits during development hot-reloads. One generic `Cache`
table (key/value/expiresAt) solves this for Google responses *and* the AI insight, without
adding Redis. Calls also run in parallel, with per-source failure isolation — a broken
Sheets integration should degrade that one card, not blank the dashboard.

### H. Gemini model IDs

Current stable Flash models are `gemini-3.5-flash` / `gemini-3.7-flash`;
`gemini-2.0-flash` is **shut down**. Model ID stays in env (`AI_MODEL`) so this never
becomes a code change. `@google/genai@2.18.0` is the current SDK — or skip it and use the
REST endpoint via `fetch`, since the OpenAI-compatible provider is `fetch` anyway.

### I. PWA needs no dependencies

`next-pwa` is unmaintained; Serwist (9.5.12) works but adds build config. For "installable
+ basic offline shell" the spec asks for, Next.js needs only `app/manifest.ts` (built-in
support) and a ~30-line `public/sw.js` that caches the shell. No PWA dependency at all.

### J. The health pipeline needs a trigger decision

`Apps Script → Sheets → Personal OS API → SQLite` skips over *what invokes the import*.
Simplest for an MVP: **pull on demand** — the Health page and dashboard read the sheet
through the TTL cache and upsert into `HealthMetric`. No cron, no webhook, no shared secret.
An Apps Script push endpoint can come later if you want history without opening the app.

### K. Minor

- `GOOGLE_REDIRECT_URI` differs between dev and prod — must be registered in Google Cloud
  Console for both, and it's an exact string match including the path.
- Two `Integration`-model ideas in the spec (§21) overlap with Settings; I've folded them
  into one `Settings` row.
- shadcn/ui now uses Tailwind **v4.3.3** (CSS-first, no `tailwind.config.js`) and the
  `shadcn@4.19.0` CLI. Fine — just don't follow older v3-era tutorials.

---

## 2. Everything in the spec that's correct and stays

Next.js single-process front+back, App Router, Server Actions, SQLite/Prisma, Google as
source of truth for calendar/tasks/journal, local-only Goals, generic health metric shape,
provider-abstracted AI, simple context builder over RAG, Zod validation, manual refresh over
background jobs, and the whole "don't build it yet" list in §24. The Sheets-based health
pipeline in particular is the right instinct — it avoids depending on Google's
health/fitness APIs, which have been unstable.

---

## 3. Proposed architecture

```
Browser (PWA, installable)
        │
        ▼
Next.js 16 App Router  ──  one process, one deployable
        │
        ├── Server Components ─── read path (dashboard, lists)
        ├── Server Actions ────── write path (goals, complete task, settings)
        └── Route Handlers ────── /api/ai (streaming), /api/auth/*, /api/refresh
        │
        ▼
   lib/ (the only place with logic)
        ├── google/   client.ts (fetch+auth), calendar, tasks, docs, sheets
        ├── ai/       provider.ts (interface), gemini.ts, openai-compatible.ts, context.ts
        ├── cache.ts  TTL cache backed by the Cache table
        ├── date.ts   all timezone/day-boundary math
        └── db.ts     Prisma singleton
        │
        ▼
SQLite (goals, health, settings, tokens, AI chats, cache)
```

Three rules that keep it simple: **all Google calls live in `lib/google/`**, **all day math
lives in `lib/date.ts`**, and **no data fetching in Client Components**.

---

## 4. Minimal Prisma schema (8 models)

```prisma
generator client { provider = "prisma-client-js" }
datasource db    { provider = "sqlite"; url = env("DATABASE_URL") }

model User {
  id        String   @id @default(cuid())
  googleSub String   @unique
  email     String   @unique
  name      String?
  image     String?
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  account       Account?
  settings      Settings?
  goals         Goal[]
  healthMetrics HealthMetric[]
  conversations AIConversation[]
}

/// Google OAuth tokens. Server-only, never serialised to the client.
model Account {
  id           String   @id @default(cuid())
  userId       String   @unique
  accessToken  String
  refreshToken String
  expiresAt    DateTime
  scope        String
  updatedAt    DateTime @updatedAt
  user         User     @relation(fields: [userId], references: [id], onDelete: Cascade)
}

model Settings {
  id                String  @id @default(cuid())
  userId            String  @unique
  timezone          String  @default("Asia/Kolkata")
  theme             String  @default("system")
  journalDocId      String?
  healthSheetId     String?
  healthSheetRange  String  @default("Sheet1!A:E")
  calendarIds       String  @default("primary")  // comma-separated
  taskListId        String?                      // null = all lists
  aiProvider        String?                       // overrides env when set
  aiModel           String?
  aiBaseUrl         String?
  aiApiKey          String?                       // server-only
  updatedAt         DateTime @updatedAt
  user              User    @relation(fields: [userId], references: [id], onDelete: Cascade)
}

model Goal {
  id          String    @id @default(cuid())
  userId      String
  title       String
  description String?
  category    String    @default("personal")
  targetDate  DateTime?
  status      String    @default("active")   // active | completed | archived
  progress    Int       @default(0)          // 0..100
  sortOrder   Int       @default(0)
  createdAt   DateTime  @default(now())
  updatedAt   DateTime  @updatedAt
  user        User      @relation(fields: [userId], references: [id], onDelete: Cascade)
  @@index([userId, status])
}

model HealthMetric {
  id         String   @id @default(cuid())
  userId     String
  metric     String   // steps | heart_rate | distance | active_minutes
  value      Float
  unit       String   // count | bpm | km | min
  recordedAt DateTime
  source     String   @default("google_sheets")
  user       User     @relation(fields: [userId], references: [id], onDelete: Cascade)
  @@unique([userId, metric, recordedAt, source])   // idempotent re-import
  @@index([userId, metric, recordedAt])
}

model AIConversation {
  id        String      @id @default(cuid())
  userId    String
  title     String      @default("New chat")
  createdAt DateTime    @default(now())
  updatedAt DateTime    @updatedAt
  user      User        @relation(fields: [userId], references: [id], onDelete: Cascade)
  messages  AIMessage[]
  @@index([userId, updatedAt])
}

model AIMessage {
  id             String         @id @default(cuid())
  conversationId String
  role           String         // user | assistant
  content        String
  createdAt      DateTime       @default(now())
  conversation   AIConversation @relation(fields: [conversationId], references: [id], onDelete: Cascade)
  @@index([conversationId, createdAt])
}

/// Generic TTL cache: Google API responses + the daily AI insight. Avoids Redis.
model Cache {
  key       String   @id
  value     String
  expiresAt DateTime
  @@index([expiresAt])
}
```

No `Session` table — the session is a signed JWT cookie (`jose`), so auth costs zero DB
reads per request. Deviations from spec §21: `Integration` became `Settings`, plus `Cache`.

---

## 5. Folder structure

```
lifeos/
├── prisma/
│   ├── schema.prisma
│   └── migrations/
├── public/
│   ├── sw.js                  # ~30 line offline shell
│   └── icons/                 # 192, 512, maskable
├── src/
│   ├── app/
│   │   ├── layout.tsx  globals.css  manifest.ts
│   │   ├── page.tsx                     # Home dashboard
│   │   ├── signin/page.tsx
│   │   ├── tasks/page.tsx
│   │   ├── goals/page.tsx
│   │   ├── journal/page.tsx
│   │   ├── health/page.tsx
│   │   ├── ai/page.tsx
│   │   ├── settings/page.tsx
│   │   └── api/
│   │       ├── auth/google/route.ts
│   │       ├── auth/google/callback/route.ts
│   │       ├── auth/signout/route.ts
│   │       └── ai/chat/route.ts          # streaming
│   ├── actions/                          # Server Actions (all writes)
│   │   ├── goals.ts  tasks.ts  settings.ts  refresh.ts
│   ├── components/
│   │   ├── ui/                           # shadcn
│   │   ├── nav.tsx
│   │   └── dashboard/                    # one file per card
│   └── lib/
│       ├── db.ts  auth.ts  session.ts  cache.ts  date.ts  env.ts
│       ├── google/  client.ts calendar.ts tasks.ts docs.ts sheets.ts
│       └── ai/      provider.ts gemini.ts openai-compatible.ts context.ts insight.ts
├── .env.example
└── README.md
```

Writes go through `src/actions/`, reads through `src/lib/`. Pages stay thin.

---

## 6. Required Google OAuth scopes

| Scope | Why | Class |
|---|---|---|
| `openid` | identity | basic |
| `.../auth/userinfo.email` | account identity | basic |
| `.../auth/userinfo.profile` | name + avatar | basic |
| `.../auth/calendar.readonly` | today's + upcoming events | sensitive |
| `.../auth/tasks` | **read/write** — needed to complete tasks | sensitive |
| `.../auth/documents.readonly` | journal doc | sensitive |
| `.../auth/spreadsheets.readonly` | health sheet | sensitive |

Notes: `tasks.readonly` is **not** enough — completing a task requires the read/write
`tasks` scope. All four are *sensitive*, not *restricted*, so no third-party security
assessment. Also enable Calendar, Tasks, Docs and Sheets APIs in the Cloud project, or calls
fail with `SERVICE_DISABLED` even with valid scopes.

---

## 7. Environment variables

```bash
# Database
DATABASE_URL="file:./dev.db"

# Google OAuth  (console.cloud.google.com → APIs & Services → Credentials)
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GOOGLE_REDIRECT_URI="http://localhost:3000/api/auth/google/callback"

# Session cookie signing — openssl rand -base64 32
SESSION_SECRET=

# Restrict sign-in to your own account (single-user app)
ALLOWED_EMAIL=

# AI
AI_PROVIDER=gemini              # gemini | openai-compatible
AI_API_KEY=
AI_BASE_URL=                    # only for openai-compatible (AgentRouter/OpenRouter/…)
AI_MODEL=gemini-3.5-flash

# Defaults for Settings (editable later in the UI)
GOOGLE_JOURNAL_DOCUMENT_ID=
GOOGLE_HEALTH_SHEET_ID=
GOOGLE_HEALTH_SHEET_RANGE="Sheet1!A:E"
DEFAULT_TIMEZONE="Asia/Kolkata"
```

Added beyond the spec: `SESSION_SECRET` (cookie signing), `ALLOWED_EMAIL` (so a stray Google
account can't sign into your deployed instance), `DEFAULT_TIMEZONE`. All validated at boot
in `lib/env.ts` with Zod, so a missing var fails loudly at startup instead of mysteriously
at runtime. No `NEXT_PUBLIC_` prefix on any of these — none reach the browser.

---

## 8. Implementation phases

Each phase leaves the app in a working, runnable state.

| Phase | Contents | Spec steps |
|---|---|---|
| **1. Foundation** | Next 16 + TS + Tailwind 4 + shadcn, Prisma 6 + SQLite, `lib/env.ts`, `lib/db.ts`, `lib/date.ts` | 1–2 |
| **2. Auth** | Google OAuth flow, `Account` token storage, refresh helper, signed cookie, middleware, `/signin`, `ALLOWED_EMAIL` gate | 3 |
| **3. Shell** | Layout, bottom nav (mobile) / sidebar (desktop), 7 routes, dark mode | 4 |
| **4. Dashboard (mock)** | All cards laid out against mock data — locks the UI before integrations | 5 |
| **5. Goals** | Full local CRUD via Server Actions + Zod, progress slider, dashboard card goes live | 6 |
| **6. Calendar + Tasks** | `lib/google/{calendar,tasks}.ts`, TTL cache, Tasks page with complete-task write-back, two dashboard cards go live | 7–8 |
| **7. Journal + Health** | Docs text walker + heading parser + search, Sheets import → `HealthMetric` upsert, both pages + cards | 9–10 |
| **8. AI** | Provider interface + Gemini + OpenAI-compatible, context builder, streaming chat page with history, cached daily insight | 11–13 |
| **9. PWA + polish** | `manifest.ts`, icons, `sw.js`, mobile pass, empty/error/loading states, Settings page wired up | 14–15 |
| **10. Deploy** | Dockerfile / Fly config, persistent volume, prod OAuth redirect URI, README | 16 |

Phases 1–4 have no external dependencies, so nothing blocks on Google Cloud setup — which
you can do in parallel during phase 1.

---

## 9. What I need from you before writing code

1. **Deploy target** — VPS/Fly/Docker with a volume (keeps SQLite), or Vercel (needs Turso)?
2. **Prisma 6 or 7?** — my recommendation is 6.19.2 for the MVP.
3. **Hand-rolled OAuth or Auth.js v5 beta?** — my recommendation is hand-rolled.
4. **Google account type** — Workspace (→ Internal, no 7-day problem) or @gmail.com
   (→ publish unverified to production)?
5. **Timezone** and the display name for "Good morning, ___".
6. **AI provider** for first wiring — Gemini or an OpenAI-compatible endpoint?
