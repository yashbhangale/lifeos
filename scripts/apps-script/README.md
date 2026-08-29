# Health collector (Apps Script) — legacy

> **You almost certainly don't need this.** Personal OS now reads health data
> directly from the **Fitness API** and the **Google Health API**: enable both in
> Cloud Console, sign in, and 30 days of history appears on its own. See the
> [Health section of the main README](../../README.md#health).
>
> This script predates that and is kept for one reason — if you already have it
> running and a Sheet full of history, the app still imports it. Nothing here is
> required for a fresh install, and the app never needs a spreadsheet again.

Feeds the Personal OS health page. Writes to the Sheet the dashboard reads —
`Sheet1!A:E`, one row per (day, metric).

To use it, point the app at your sheet in `.env` (both are blank by default):

```
GOOGLE_HEALTH_SHEET_ID=
GOOGLE_HEALTH_SHEET_RANGE="Sheet1!A:E"
```

With `GOOGLE_HEALTH_SHEET_ID` set, an **Import from Sheet** button appears on the
Health page. Sheet rows are stored under their own `source`, so they sit alongside
the Fit and Health API readings instead of fighting with them — and where two
sources report the same day, the dashboard takes the higher value rather than the
sum.

## Why it exists

When this was written, every server-readable route to Android health data looked
closed:

- **Google Fit REST API** — documented as retired, with existing access scheduled
  to end 30 June 2026.
- **Health Connect** — on-device only. No cloud side, no REST surface. This part is
  still true: data that stays in Health Connect cannot be read by any server. What
  makes the app work is that the Fit app syncs to Google's servers, and *that* is
  what the Fitness API returns.
- **Google Health API** (`health.googleapis.com/v4`) — read as Fitbit-and-Pixel-only
  from its device-compatibility list.

In practice the two APIs do answer for an ordinary Android phone, which is why the
app now calls them directly and this script is no longer the recommended path. The
useful call, if you're curious: `POST
/v4/users/me/dataTypes/{type}/dataPoints:dailyRollUp`.

The script's own remaining uses:

1. **An HTTP endpoint** anything can POST to — a phone automation app that reads
   Health Connect directly, a laptop cron, `curl`. Still the only route for a metric
   Google itself never sees.
2. **Manual entry** from the menu in the Sheet. On a phone, the *Log a reading* form
   on the app's Health page is better — it writes straight to SQLite.
3. `pullGoogleFit()`, a legacy in-script Fit pull. The app's own sync supersedes it.

## Install

1. Open your health Sheet → **Extensions → Apps Script**.
2. Paste [`Code.gs`](Code.gs) over the default `Code.gs`.
3. **Project Settings** → tick *Show "appsscript.json" manifest file*, then paste
   [`appsscript.json`](appsscript.json). Set `timeZone` to match
   `DEFAULT_TIMEZONE` in your `.env`.
4. Run `setupSheet` once. Approve the permission prompt (it's your own script, so
   the "unverified" warning is expected — *Advanced* → *Go to …*).
5. Reload the Sheet. A **Personal OS** menu appears.

`setupSheet` logs the sheet's timezone. **It must match `DEFAULT_TIMEZONE`**, or
readings will land on the wrong day near midnight. Change it under
**File → Settings → Time zone** in the Sheet if they differ.

## See it working immediately

**Personal OS → Add 14 days of sample data**, then press **Import from Sheet** on
the app's Health page. Charts appear right away.

Every seeded row is tagged `seed` in column E, so **Personal OS → Delete sample
data** removes exactly those and nothing else.

## Manual logging

**Personal OS → Log today’s metrics…**

```
steps=8421, heart_rate=68, sleep=7.2, weight=71.8
```

Re-running it for the same day overwrites rather than duplicating.

Note this menu **doesn't appear in the Sheets Android app** — custom menus are
desktop-only. On a phone, use the *Log a reading* form on the app's Health page
instead; it writes straight to SQLite and skips the Sheet entirely.

## The HTTP endpoint

### 1. Set a shared secret

**Project Settings → Script Properties → Add script property**

| Property | Value |
| --- | --- |
| `WEBHOOK_TOKEN` | a long random string |

The script **refuses all writes** until this exists — a deployed web app with no
token check is an open write endpoint on your spreadsheet.

```bash
openssl rand -hex 24
```

### 2. Deploy

**Deploy → New deployment → Web app**

- Execute as: **Me**
- Who has access: **Anyone**

"Anyone" is unavoidable for an unauthenticated client; the token is what actually
guards it. Copy the `/exec` URL.

### 3. Post to it

```bash
curl -sL -X POST 'https://script.google.com/macros/s/AKfy…/exec' \
  -H 'Content-Type: application/json' \
  -d '{"token":"YOUR_TOKEN","steps":8421,"heart_rate":68,"sleep":7.2}'
```

`-L` matters: Apps Script redirects `/exec` to a `googleusercontent.com` host.

Three payload shapes, all equivalent:

```json
{"token":"…","steps":8421,"heart_rate":68}
{"token":"…","date":"2026-08-22","metrics":{"steps":9013}}
{"token":"…","readings":[{"metric":"steps","value":8421,"date":"2026-08-23"}]}
```

GET works too, for automations that can only fire a URL:

```
https://script.google.com/macros/s/AKfy…/exec?token=YOUR_TOKEN&steps=8421&heart_rate=68
```

Response:

```json
{"ok":true,"written":3,"skipped":[]}
```

`skipped` lists anything rejected — an unrecognised metric name or a
non-numeric value. Nothing is written silently.

**The token cannot go in a header.** Apps Script web apps don't expose custom
request headers to `doPost(e)`, so it has to travel in the body or query string.

## Metrics the dashboard understands

| Metric | Unit | Aggregated per day as |
| --- | --- | --- |
| `steps` | count | max |
| `distance` | km | max |
| `active_minutes` | min | max |
| `calories` | kcal | max |
| `heart_rate` | bpm | mean |
| `sleep` | h | mean |
| `weight` | kg | mean |

Aliases are accepted (`hr`, `bpm`, `stepcount`, `activeMinutes`, `sleepHours`, …).
Anything else comes back in `skipped` rather than becoming a row the app ignores.

For cumulative metrics send the **day's running total**, not an increment — the
app takes the maximum per day, so re-posting a growing step count all day works
correctly.

## Google Fit from inside the script

Superseded — the app reads the Fitness API itself now, with a proper OAuth grant
and a 30-day backfill. If you still want the in-script version, add these to
`oauthScopes` in `appsscript.json`, re-authorise, then run `pullGoogleFit`:

```json
"https://www.googleapis.com/auth/fitness.activity.read",
"https://www.googleapis.com/auth/fitness.heart_rate.read",
"https://www.googleapis.com/auth/fitness.location.read"
```

`installDailyTrigger()` schedules it for ~23:00 daily via `dailyJob()`, which
swallows failures so a dead API doesn't mail you every night.

## Timestamps

Column A holds local **noon** of the day a reading belongs to:

```
2026-08-23T12:00:00+05:30
```

Not the moment of the reading, and deliberately not midnight. A fixed time-of-day
makes writes idempotent — the app upserts on the exact instant, so re-posting a
day updates one row instead of adding another — and noon sits 12 hours from either
day boundary, so nothing drifts onto the wrong day.

Column A is formatted as plain text so Sheets can't reinterpret those strings as
its own date serials, which carry no timezone and would shift every reading.

## Housekeeping

`pruneOldRows(400)` drops rows older than N days. The app only imports the last
120 days anyway, so the sheet is the only thing that grows.
